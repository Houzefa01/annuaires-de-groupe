'use strict';
// Fichiers préparés pour un live : l'animateur les dépose à l'avance, les ouvre au tableau d'un appui, et choisit lesquels le groupe peut télécharger.
// PDF, Word, PowerPoint, texte… deviennent des images de pages dans un service à part, sans réseau (conversion/convertir.sh) ; ici, on ne fait que déposer et reprendre.
const fs = require('node:fs'), path = require('node:path');
const MO = 1048576, LOURD = 25, PAR_LIVE = 150 * MO, NOMBRE = 20, PAGES = 80, ATTENTE = 300000;
const ZIP = [0x50, 0x4b], OLE = [0xd0, 0xcf, 0x11, 0xe0], SORTES = { pdf: [0x25, 0x50, 0x44, 0x46], docx: ZIP, odt: ZIP, pptx: ZIP, odp: ZIP, xlsx: ZIP, ods: ZIP, doc: OLE, ppt: OLE, xls: OLE, rtf: [0x7b, 0x5c, 0x72, 0x74] };
const TEXTES = /^(txt|md|markdown|csv|log|json|js|ts|py|c|h|cpp|java|php|sh|sql|css|xml|ya?ml|ini|conf|tex|r|go|rs)$/;
const sur = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Markdown courant → balises choisies ici ; tout le reste du texte est neutralisé, aucune balise du fichier ne passe. */
function enligne(t) { return sur(t).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/!?\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g, (_, n, u) => (n && n !== u ? `${n} (${u})` : u)).replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_, a, b) => `<b>${a || b}</b>`).replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>'); }
function markdown(texte) {
  const l = texte.split('\n'), s = []; let liste = null, para = []; const clore = () => { if (para.length) { s.push(`<p>${para.map(enligne).join(' ')}</p>`); para = []; } if (liste) { s.push(`</${liste}>`); liste = null; } };
  for (let i = 0; i < l.length; i++) {
    const x = l[i]; let m;
    if (/^\s*(```|~~~)/.test(x)) { clore(); const c = []; while (++i < l.length && !/^\s*(```|~~~)/.test(l[i])) c.push(l[i]); s.push(`<pre>${sur(c.join('\n'))}</pre>`); }
    else if ((m = /^(#{1,6})\s+(.*?)\s*#*$/.exec(x))) { clore(); const n = Math.min(3, m[1].length); s.push(`<h${n}>${enligne(m[2])}</h${n}>`); }
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(x)) { clore(); s.push('<hr>'); }
    else if ((m = /^\s*(?:([-*+])|\d{1,4}[.)])\s+(.*)$/.exec(x))) { const g = m[1] ? 'ul' : 'ol'; if (liste !== g || para.length) { clore(); s.push(`<${g}>`); liste = g; } s.push(`<li>${g === 'ol' ? '&nbsp;' : ''}${enligne(m[2])}</li>`); }
    else if ((m = /^\s*>\s?(.*)$/.exec(x))) { clore(); s.push(`<blockquote>${enligne(m[1])}</blockquote>`); }
    else if (!x.trim()) clore(); else if (/^\s*\|.*\|\s*$/.test(x)) { clore(); s.push(`<pre>${sur(x)}</pre>`); } else { if (liste) clore(); para.push(x.trim()); }
  }
  clore(); return s.join('\n');
}
/** Page large, lisible au tableau et sur un téléphone. */
const enPage = (corps, code) => `<!doctype html><html><head><meta charset="utf-8"><style>@page{size:29.7cm 16.7cm;margin:1.3cm 1.8cm}body{font-family:"Carlito","Liberation Sans",sans-serif;font-size:${code ? 13 : 17}pt;line-height:130%;color:#2a241f}h1{font-size:30pt}h2{font-size:24pt}h3{font-size:20pt}pre,code{font-family:"Liberation Mono",monospace;font-size:13pt}pre{margin:0}li{margin-bottom:4pt}</style></head><body>${corps}</body></html>`;
function enTexte(b) { b = b.subarray(0, 300000); let t; try { t = new TextDecoder('utf-8', { fatal: true }).decode(b.length === 300000 ? b.subarray(0, 299990) : b); } catch { t = b.toString('latin1'); } return t.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').replace(/[\0-\x08\x0b-\x1f]/g, ''); }
/** Dimensions d'un JPEG, lues dans son en-tête. */
function mesurer(b) { if (b[0] !== 0xff || b[1] !== 0xd8) return null; for (let i = 2; i + 9 < b.length;) { if (b[i] !== 0xff) return null; const m = b[i + 1]; if (m >= 0xc0 && m <= 0xc3) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; i += 2 + b.readUInt16BE(i + 2); } return null; }
/** Une page debout se montre en deux moitiés, pour rester lisible sur un tableau couché. [page, moitié ou null] */
const feuilles = (pages) => pages.flatMap(([l, h], k) => (h > l * 1.15 ? [[k, 0], [k, 1]] : [[k, null]]));

module.exports = function documents({ db, DOSSIER, essai, Refus, recueillir, servirPiece, place, actif, change, retirer }) {
  db.exec(`CREATE TABLE IF NOT EXISTS documents (id TEXT PRIMARY KEY, live INTEGER NOT NULL REFERENCES lives(id) ON DELETE CASCADE, nom TEXT NOT NULL, taille INTEGER NOT NULL, type TEXT NOT NULL, etat TEXT NOT NULL, partage INTEGER NOT NULL DEFAULT 0,
      pages TEXT NOT NULL DEFAULT '[]', vues TEXT NOT NULL DEFAULT '[]', cree INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS documents_live ON documents (live)`);
  const SPOULE = process.env.CONVERSION || '', dossierDe = (live) => path.join(DOSSIER, `${Number(live)}.docs`), parLive = db.prepare('SELECT * FROM documents WHERE live=? ORDER BY cree, id'), parId = db.prepare('SELECT * FROM documents WHERE id=? AND live=?'), peutConvertir = () => { try { return !!SPOULE && fs.existsSync(path.join(SPOULE, 'attente')); } catch { return false; } };
  const decrire = (d) => ({ id: d.id, nom: d.nom, taille: d.taille, etat: d.etat, partage: !!d.partage, ...(d.etat === 'pret' ? { pages: JSON.parse(d.pages).length } : {}) });
  /** L'animateur voit tout ; les autres, seulement ce qui est partagé, et seulement une fois le live commencé. */
  const liste = (x, sien) => { if (!sien && !['direct', 'fini'].includes(x.etat)) return []; return parLive.all(x.id).filter((d) => sien || d.partage).map(decrire); };

  // ---- conversion : on dépose, on reprend
  let tic = null; const suivre = () => { tic ||= setInterval(relever, essai ? 120 : 700); tic.unref?.(); };
  function confier(d, live, ext) {
    const origine = path.join(dossierDe(live), d.id), depot = path.join(SPOULE, 'depot', d.id); let sorte = ext;
    if (TEXTES.test(ext)) { const t = enTexte(fs.readFileSync(origine)); fs.writeFileSync(depot, /^(md|markdown)$/.test(ext) ? enPage(markdown(t)) : enPage(ext === 'txt' ? t.split(/\n{2,}/).map((p) => `<p>${sur(p).replace(/\n/g, '<br>')}</p>`).join('') : `<pre>${sur(t)}</pre>`, ext !== 'txt')); sorte = 'html'; }
    else fs.copyFileSync(origine, depot);
    fs.chmodSync(depot, 0o640); fs.renameSync(depot, path.join(SPOULE, 'attente', `${d.id}.${sorte}`)); suivre();
  }
  function relever() {
    const l = db.prepare("SELECT d.*, l.groupe FROM documents d JOIN lives l ON l.id=d.live WHERE d.etat='attente'").all(); if (!l.length) { clearInterval(tic); tic = null; return; }
    for (const d of l) {
      const f = path.join(SPOULE, 'fait', d.id); let etat = null, pages = [];
      try {
        if (fs.existsSync(path.join(f, 'fini')) && fs.lstatSync(f).isDirectory()) {
          const n = Math.min(PAGES, Number(fs.readFileSync(path.join(f, 'fini'), 'utf8')) || 0); for (let k = 1; k <= n; k++) { const g = path.join(f, `${k}.jpg`); if (!fs.lstatSync(g).isFile()) break; const b = fs.readFileSync(g), m = b.length < 4 * MO && mesurer(b); if (!m) break; fs.writeFileSync(path.join(dossierDe(d.live), `${d.id}.${k}`), b, { mode: 0o600 }); pages.push([...m, b.length]); }
          etat = pages.length ? 'pret' : 'echec'; fs.rmSync(f, { recursive: true, force: true });
        } else if (Date.now() - d.cree > ATTENTE) { etat = 'echec'; for (const n of fs.readdirSync(path.join(SPOULE, 'attente'))) if (n.startsWith(d.id)) fs.rmSync(path.join(SPOULE, 'attente', n), { force: true }); }
      } catch (e) { process.stderr.write(`[documents] ${e.message}\n`); etat = 'echec'; }
      if (etat) { db.prepare('UPDATE documents SET etat=?, pages=? WHERE id=?').run(etat, JSON.stringify(pages), d.id); change(d.groupe); }
    }
  }
  if (peutConvertir() && db.prepare("SELECT 1 FROM documents WHERE etat='attente'").get()) suivre();

  async function ajouter(req, url, x, q) {
    if (!actif) throw new Refus(503, 'Les fichiers reviennent dès que le site principal est de retour.'); if (!['demande', 'prevu', 'direct'].includes(x.etat)) throw new Refus(409, 'Ce live est terminé.');
    const y = await recueillir(req, url, `d${q.fiche.id}`, { d: dossierDe(x.id), genres: ['image', 'fichier'], lourd: LOURD, programmes: true, serie: true, avant: (taille) => {
      const l = parLive.all(x.id); if (l.length >= NOMBRE) throw new Refus(422, `Un live garde ${NOMBRE} fichiers au plus. Effacez-en un pour ajouter celui-ci.`); if (l.reduce((t, d) => t + d.taille, 0) + taille > PAR_LIVE || place() < (essai ? 50 : 15360) * MO) throw new Refus(507, 'Les fichiers de ce live prennent déjà 150 Mo. Effacez-en un pour ajouter celui-ci.');
    } });
    const ext = (/\.(\w{1,8})$/.exec(y.nom)?.[1] || '').toLowerCase(), tete = Buffer.alloc(8), f = fs.openSync(y.chemin, 'r'); try { fs.readSync(f, tete, 0, 8, 0); } finally { fs.closeSync(f); }
    const image = y.genre === 'image' && y.l && y.h, ouvrable = !image && y.genre === 'fichier' && (TEXTES.test(ext) || !!SORTES[ext]?.every((o, i) => tete[i] === o)) && peutConvertir();
    const d = { id: y.id, live: x.id }; try { db.prepare('INSERT INTO documents (id,live,nom,taille,type,etat,pages,cree) VALUES (?,?,?,?,?,?,?,?)').run(y.id, x.id, y.nom, y.taille, y.type, image ? 'pret' : ouvrable ? 'attente' : 'fichier', image ? JSON.stringify([[y.l, y.h, y.taille]]) : '[]', Date.now()); } catch (e) { fs.rmSync(y.chemin, { force: true }); if (/FOREIGN KEY/.test(e.message)) throw new Refus(404, 'Ce live n’existe plus.'); throw e; }
    if (ouvrable) try { confier(d, x.id, ext); } catch (e) { process.stderr.write(`[documents] dépôt : ${e.message}\n`); db.prepare("UPDATE documents SET etat='echec' WHERE id=?").run(y.id); }
  }
  /** Ce que le tableau montre : la feuille demandée, notée comme vue pour que le groupe puisse la charger, maintenant et en rediffusion. */
  function ouvrir(live, id, p) {
    const d = typeof id === 'string' && parId.get(id, live); if (!d || d.etat !== 'pret') return null; const pages = JSON.parse(d.pages), l = feuilles(pages), i = Math.max(0, Math.min(l.length - 1, Number.isInteger(p) ? p : 0)), [k, m] = l[i], vues = JSON.parse(d.vues);
    if (!vues.includes(k)) db.prepare('UPDATE documents SET vues=? WHERE id=?').run(JSON.stringify([...vues, k]), id); return { d: id, p: i, n: l.length, t: pages.length, k: k + 1, m, l: pages[k][0], h: pages[k][1] };
  }
  /** /documents, /documents/<id>, /documents/<id>/<page> */
  async function route({ m, chemin, x, sien, q, corps, req, res, url }) {
    const [, , id, page] = chemin.split('/'), interdit = () => new Refus(403, 'Seule la personne qui fait ce live gère ses fichiers.');
    if (m === 'POST' && !id) { if (!sien) throw interdit(); return ajouter(req, url, x, q); }
    const d = id && parId.get(id, x.id); if (!d) throw new Refus(404, 'Ce fichier a été effacé.'); const commence = ['direct', 'fini'].includes(x.etat);
    if (m === 'GET') {
      const k = Number(page) - 1; if (!sien && !(commence && (d.partage || (page && JSON.parse(d.vues).includes(k))))) throw new Refus(403, 'Ce fichier n’est pas partagé.'); if (!page) return servirPiece(req, res, { id, nom: d.nom, taille: d.taille, mini: 0, genre: 'fichier', type: 'application/octet-stream' }, path.join(dossierDe(x.id), id), false, url);
      const y = JSON.parse(d.pages)[k], une = !d.type.startsWith('image/'), c = path.join(dossierDe(x.id), une ? `${id}.${k + 1}` : id); if (!y || !fs.existsSync(c)) throw new Refus(404, 'Cette page n’existe pas.'); return servirPiece(req, res, { id: `${k}${id}`, nom: 'page.jpg', taille: y[2], mini: 0, genre: 'image', type: une ? 'image/jpeg' : d.type }, c, false, url);
    }
    if (!sien) throw interdit(); if (page) throw new Refus(404, 'Introuvable.');
    if (m === 'PUT') { if (typeof corps.partage !== 'boolean') throw new Refus(422, 'Demande refusée.'); db.prepare('UPDATE documents SET partage=? WHERE id=?').run(corps.partage ? 1 : 0, id); return; }
    if (m === 'DELETE') { retirer(x.id, id); db.prepare('DELETE FROM documents WHERE id=?').run(id); if (fs.existsSync(dossierDe(x.id))) for (const f of fs.readdirSync(dossierDe(x.id))) if (f.split('.')[0] === id) fs.rmSync(path.join(dossierDe(x.id), f), { force: true }); return; }
    throw new Refus(405, 'Demande refusée.');
  }
  return { liste, route, ouvrir, dossierDe, oublier: (live) => db.prepare('DELETE FROM documents WHERE live=?').run(live), fermer: () => clearInterval(tic) };
};
Object.assign(module.exports, { markdown, feuilles, mesurer });
