'use strict';
// Lives d'un groupe : programmation, direct (image et son), rediffusion pendant 24 heures. Sans dépendance.
// Le direct passe par une liaison WebSocket : l'appareil de l'animateur compresse, le serveur recopie sans rien recalculer, chaque spectateur décode.
//   - deux qualités d'image, fabriquées seulement si quelqu'un les regarde ; chacun reçoit celle que sa connexion supporte, sinon le son seul
//   - deux personnes au plus à l'image et au son : l'animateur (place 0) et un membre qui a levé la main (place 1)
//   - une place montre la caméra ou l'écran, jamais les deux ; le tableau n'envoie que ses traits
//   - le film est la suite des mêmes paquets, écrits tels quels ; il est effacé 24 heures après la fin
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), zlib = require('node:zlib');
const enGzip = require('node:util').promisify(zlib.gzip), GUIDE = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11', HEURE = 3600000, MO = 1048576;
const SON = 1, IMAGE = 2, TEXTE = 3;                             // genre d'un paquet ; en-tête de 6 octets : genre, drapeaux (place, couche, image clé), instant en ms

// ---- WebSocket (RFC 6455), le strict nécessaire ------------------------------------------------
/** Prépare une trame une seule fois : la même mémoire part chez tous les spectateurs. */
function trame(op, corps) {
  const n = corps.length, t = Buffer.allocUnsafe(n < 126 ? 2 : n < 65536 ? 4 : 10); t[0] = 0x80 | op;
  if (n < 126) t[1] = n; else if (n < 65536) { t[1] = 126; t.writeUInt16BE(n, 2); } else { t[1] = 127; t.writeBigUInt64BE(BigInt(n), 2); }
  return Buffer.concat([t, corps]);
}
const enTrame = (o) => trame(1, Buffer.from(JSON.stringify(o)));
class Liaison {
  constructor(prise, { texte, binaire, fin }, max = 300000) {
    Object.assign(this, { prise, fini: false, vivant: true }); let reste = Buffer.alloc(0), morceaux = [], sorte = 0, taille = 0;
    prise.setNoDelay(true); prise.setTimeout(0); prise.on('error', () => {}); prise.on('end', () => prise.destroy()); prise.on('close', () => { if (this.clos) return; this.clos = this.fini = true; fin(); });
    this.lire = (d) => {
      reste = reste.length ? Buffer.concat([reste, d]) : d;
      while (!this.fini && reste.length >= 2) {
        const op = reste[0] & 15, dernier = !!(reste[0] & 128), n0 = reste[1] & 127; let n = n0, i = 2;
        if ((reste[0] & 0x70) || !(reste[1] & 128)) return this.fermer(1002);                                      // un navigateur masque toujours ce qu'il envoie
        if (n0 === 126) { if (reste.length < 4) return; n = reste.readUInt16BE(2); i = 4; } else if (n0 === 127) { if (reste.length < 10) return; const g = reste.readBigUInt64BE(2); if (g > BigInt(max)) return this.fermer(1009); n = Number(g); i = 10; }
        if (n > max || (op >= 8 && (n > 125 || !dernier))) return this.fermer(1009); if (reste.length < i + 4 + n) return;
        const c = Buffer.allocUnsafe(n), a = reste[i], b = reste[i + 1], e = reste[i + 2], f = reste[i + 3], o = i + 4; let k = 0;
        for (; k + 3 < n; k += 4) { c[k] = reste[o + k] ^ a; c[k + 1] = reste[o + k + 1] ^ b; c[k + 2] = reste[o + k + 2] ^ e; c[k + 3] = reste[o + k + 3] ^ f; } const m = [a, b, e, f]; for (; k < n; k++) c[k] = reste[o + k] ^ m[k & 3];
        reste = reste.subarray(o + n); this.vivant = true;
        if (op === 8) return this.fermer(1000); if (op === 9) { this.brut(trame(10, c)); continue; } if (op === 10) continue;
        if (op === 0 ? !sorte : sorte || op > 2) return this.fermer(1002);
        if (op) sorte = op; morceaux.push(c); taille += n; if (taille > max) return this.fermer(1009);
        if (dernier) { const tout = morceaux.length === 1 ? c : Buffer.concat(morceaux), s = sorte; morceaux = []; taille = sorte = 0; if (s === 1) texte(tout.toString('utf8')); else binaire(tout); }
      }
    };
    prise.on('data', this.lire);
  }
  brut(t) { if (!this.fini) this.prise.write(t); }
  dire(o) { this.brut(enTrame(o)); }
  fermer(code = 1000) { if (this.fini) return; const c = Buffer.alloc(2); c.writeUInt16BE(code); this.brut(trame(8, c)); this.fini = true; this.prise.end(); setTimeout(() => this.prise.destroy(), 2000).unref(); }
}

const documents = require('./documents');
module.exports = function lives({ db, dossier, essai, Refus, limiteur, nettoyerTexte, diffuser, envoyerFichier, recueillir, servirPiece, voir, adresse, memeOrigine }) {
  const DOSSIER = path.join(dossier, 'lives'), GARDE = 24 * HEURE, DUREE = 4 * HEURE, POIDS = 1500 * MO, PAUSE = essai ? Number(process.env.LIVE_PAUSE || 2500) : 180000, REPONSE = essai ? Number(process.env.LIVE_REPONSE || 900) : 45000, FILME = process.env.NOEUD !== 'b';     // le serveur de secours transmet mais n'enregistre pas
  const DEBIT = Number(process.env.LIVE_DEBIT || (FILME ? 12e6 : 8e6)) / 8, COUT = [4000, 13000, 54000], AU_PLUS = 300;                                            // octets par seconde : son, image légère, image nette
  fs.mkdirSync(DOSSIER, { recursive: true, mode: 0o700 });
  db.exec(`CREATE TABLE IF NOT EXISTS lives (id INTEGER PRIMARY KEY AUTOINCREMENT, groupe INTEGER NOT NULL REFERENCES groupes(id) ON DELETE CASCADE, fiche INTEGER NOT NULL REFERENCES fiches(id) ON DELETE CASCADE,
      titre TEXT NOT NULL, etat TEXT NOT NULL CHECK (etat IN ('demande','refuse','prevu','direct','fini')), prevu INTEGER, cree INTEGER NOT NULL, debut INTEGER, fin INTEGER, taille INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS lives_groupe ON lives (groupe, id); CREATE INDEX IF NOT EXISTS lives_fiche ON lives (fiche)`);
  // vues : une par personne, en direct ou en rediffusion ; l'animateur ne se compte pas
  db.exec('CREATE TABLE IF NOT EXISTS vus_lives (live INTEGER NOT NULL REFERENCES lives(id) ON DELETE CASCADE, fiche INTEGER NOT NULL REFERENCES fiches(id) ON DELETE CASCADE, quand INTEGER NOT NULL, PRIMARY KEY (live, fiche)) WITHOUT ROWID; CREATE INDEX IF NOT EXISTS vus_lives_fiche ON vus_lives (fiche)');
  const vues = db.prepare('SELECT COUNT(*) n FROM vus_lives WHERE live=?'), ontVu = db.prepare('SELECT fiche FROM vus_lives WHERE live=? ORDER BY quand, fiche'), noterVue = db.prepare('INSERT OR IGNORE INTO vus_lives (live,fiche,quand) VALUES (?,?,?)'), combienVu = (id, la = 0) => Math.max(vues.get(id).n, la);
  const LIRE = 'SELECT l.*, f.nom, f.prenom FROM lives l JOIN fiches f ON f.id=l.fiche WHERE', un = db.prepare(`${LIRE} l.id=? AND l.groupe=?`), demandes = limiteur(12, HEURE), mots = limiteur(8, 10000), entrees = limiteur(60, 60000);
  const film = (id) => path.join(DOSSIER, `${Number(id)}.film`), plan = (id) => path.join(DOSSIER, `${Number(id)}.plan`), pieces = (id) => path.join(DOSSIER, `${Number(id)}.pieces`), docs = documents({ db, DOSSIER, essai, Refus, recueillir, servirPiece, place: () => place(), actif: FILME, change: (g) => changer(g), retirer: (live, id) => { const s = salles.get(live); if (s?.tableau.f?.d === id) poserFond(s, null); } }), LEGER = 5, changer = (groupe) => diffuser({ id: groupe }, 'lives', {}), gerant = (q) => !!(q.admin || q.nomme);

  // ---- programme ------------------------------------------------------------------------------
  const enLive = (x, q) => ({ id: x.id, documents: docs.liste(x, !!q?.fiche && x.fiche === q.fiche.id), fiche: x.fiche, qui: `${x.prenom} ${x.nom}`, titre: x.titre, etat: x.etat, prevu: x.prevu, debut: x.debut, fin: x.fin, ...(x.etat === 'fini' ? { film: x.taille > 0 && fs.existsSync(film(x.id)), taille: x.taille, efface: x.fin + GARDE, vues: combienVu(x.id) } : {}) });
  /** Une demande en attente n'est vue que des gestionnaires et de son auteur. */
  function liste(g, q) { return db.prepare(`${LIRE} l.groupe=? ORDER BY COALESCE(l.debut,l.prevu,l.cree), l.id`).all(g.id).filter((x) => !['demande', 'refuse'].includes(x.etat) || (x.etat === 'demande' && gerant(q)) || x.fiche === q.fiche?.id).map((x) => enLive(x, q)); }
  function lireDate(v) {
    if (v === null || v === undefined) return null; const n = Number(v);
    if (!Number.isSafeInteger(n) || n < Date.now() - 10 * 60000) throw new Refus(422, 'Vérifiez les champs indiqués.', { erreurs: { quand: 'Cette date est déjà passée.' } });
    if (n > Date.now() + 90 * 24 * HEURE) throw new Refus(422, 'Vérifiez les champs indiqués.', { erreurs: { quand: 'Choisissez une date dans les trois mois.' } }); return n;
  }
  async function route({ m, a, g, q, corps, req, res, json, site, url }) {
    const r = /^\/lives(?:\/(\d{1,12})(\/(?:accord|refus|debut|fin|film|plan|vues|documents(?:\/[0-9a-f]{32}(?:\/\d{1,3})?)?|pieces(?:\/[0-9a-f]{32}(?:\/mini)?)?))?)?$/.exec(a); if (!r) throw new Refus(404, 'Introuvable.');
    const rendre = (statut = 200) => json({ lives: liste(g, q) }, statut);
    if (!r[1]) {
      if (m === 'GET') return rendre(); if (m !== 'POST') throw new Refus(405, 'Demande refusée.');
      if (!q.fiche) throw new Refus(403, 'Ajoutez votre fiche d’abord : votre nom s’affiche pendant le live.');
      const titre = nettoyerTexte(corps.titre).replace(/\n+/g, ' '); if (!titre) throw new Refus(422, 'Vérifiez les champs indiqués.', { erreurs: { titre: 'Écrivez un titre.' } }); if (titre.length > 80) throw new Refus(422, 'Vérifiez les champs indiqués.', { erreurs: { titre: 'Ce titre est trop long : 80 caractères au plus.' } });
      const prevu = lireDate(corps.quand), n = (e, plus = '') => db.prepare(`SELECT COUNT(*) n FROM lives WHERE groupe=? AND etat IN (${e})${plus}`).get(g.id).n;
      if (demandes.bloque(q.fiche.id) || n("'prevu','demande'") >= 30 || n("'prevu','demande'", ` AND fiche=${Number(q.fiche.id)}`) >= 8) throw new Refus(429, 'Trop de lives en attente. Annulez-en un, ou réessayez plus tard.'); demandes.noter(q.fiche.id);
      db.prepare('INSERT INTO lives (groupe,fiche,titre,etat,prevu,cree) VALUES (?,?,?,?,?,?)').run(g.id, q.fiche.id, titre, gerant(q) ? 'prevu' : 'demande', prevu, Date.now()); changer(g.id); return rendre(201);
    }
    const x = un.get(Number(r[1]), g.id), sien = !!x && x.fiche === q.fiche?.id; if (!x || (['demande', 'refuse'].includes(x.etat) && !gerant(q) && !sien)) throw new Refus(404, 'Ce live n’existe plus.');
    const poser = (sql, ...v) => { db.prepare(`UPDATE lives SET ${sql} WHERE id=?`).run(...v, x.id); changer(g.id); return rendre(); };
    if (r[2]?.startsWith('/pieces')) {
      if (m === 'GET') { const [, , id, mini] = r[2].split('/'); let y; try { y = JSON.parse(fs.readFileSync(path.join(pieces(x.id), `${id}.json`), 'utf8')); } catch { throw new Refus(404, 'Ce fichier a été effacé.'); } return servirPiece(req, res, y, path.join(pieces(x.id), id), !!mini, url); }
      if (m === 'POST' && r[2] === '/pieces') return json(await joindre(req, url, x, q), 201);
    }
    if (r[2]?.startsWith('/documents')) { const y = await docs.route({ m, chemin: r[2], x, sien, q, corps, req, res, url }); if (m === 'GET') return y; changer(g.id); return rendre(m === 'POST' ? 201 : 200); }
    if (m === 'GET' && r[2] === '/vues') return json({ la: [], vus: ontVu.all(x.id).map((y) => y.fiche) });
    if (m === 'GET' && (r[2] === '/film' || r[2] === '/plan')) return montrer(req, res, x, r[2], q);
    if (m === 'POST' && (r[2] === '/accord' || r[2] === '/refus')) {
      if (!q.admin) throw new Refus(403, 'Cette action est réservée.'); if (x.etat !== 'demande') return rendre();
      return poser('etat=?, fin=?', r[2] === '/accord' ? 'prevu' : 'refuse', r[2] === '/accord' ? null : Date.now());
    }
    if (m === 'POST' && r[2] === '/debut') {
      if (!sien) throw new Refus(403, 'Seule la personne qui a prévu ce live peut le commencer.'); if (x.etat === 'direct') return rendre(); if (x.etat !== 'prevu') throw new Refus(409, x.etat === 'demande' ? 'Un gestionnaire doit d’abord autoriser ce live.' : 'Ce live est terminé.');
      const autre = db.prepare(`${LIRE} l.groupe=? AND l.etat='direct'`).get(g.id); if (autre) throw new Refus(409, `${autre.prenom} ${autre.nom} est déjà en direct. Attendez la fin de ce live.`);
      if (db.prepare("SELECT COUNT(*) n FROM lives WHERE etat='direct'").get().n >= (essai ? 40 : 4)) throw new Refus(503, 'Plusieurs groupes sont déjà en direct. Réessayez dans un moment.');
      return poser("etat='direct', debut=?", Date.now());
    }
    if (m === 'POST' && r[2] === '/fin') { if (!sien && !q.admin) throw new Refus(403, 'Cette action est réservée.'); if (x.etat === 'direct') terminer(x, sien ? 'fin' : 'gestionnaire'); return rendre(); }
    if (m === 'DELETE' && !r[2]) {                                          // annuler un live prévu, ou effacer un film avant les 24 heures
      if (!sien && !q.admin) throw new Refus(403, 'Cette action est réservée.'); if (x.etat === 'direct') throw new Refus(409, 'Terminez d’abord ce live.');
      db.prepare('DELETE FROM lives WHERE id=?').run(x.id); oterFilm(x.id); changer(g.id); return rendre();
    }
    throw new Refus(404, 'Introuvable.');
  }

  // ---- film : [longueur sur 4 octets][paquet] à la suite ----------------------------------------
  const oterFilm = (id) => { for (const f of [film(id), plan(id), pieces(id), docs.dossierDe(id)]) fs.rmSync(f, { force: true, recursive: true }); };
  /** Photo ou fichier léger glissé dans les commentaires : rangé à côté du film, effacé avec lui. */
  async function joindre(req, url, x, q) {
    if (!q.fiche) throw new Refus(403, 'Ajoutez votre fiche pour commenter.'); const s = salles.get(x.id); if (x.etat !== 'direct' || !s) throw new Refus(409, 'Ce live est terminé.'); if (!s.film) throw new Refus(503, 'L’envoi de fichiers est coupé pour l’instant. Les commentaires marchent toujours.');
    const y = await recueillir(req, url, `f${q.fiche.id}`, { d: pieces(x.id), genres: ['image', 'fichier'], lourd: LEGER, avant: (taille) => { const l = s.pieces ||= { n: 0, poids: 0 }; if (l.n >= 100 || l.poids + taille > 200 * MO || place() < (essai ? 50 : 15360) * MO) throw new Refus(507, 'Ce live a déjà reçu beaucoup de fichiers. Envoyez celui-ci dans la discussion.'); l.n++; l.poids += taille; } });
    if (salles.get(x.id) !== s) { fs.rmSync(y.chemin, { force: true }); throw new Refus(409, 'Ce live est terminé.'); }
    fs.writeFileSync(path.join(pieces(x.id), `${y.id}.json`), JSON.stringify({ id: y.id, genre: y.genre, type: y.type, nom: y.nom, taille: y.taille, mini: y.mini, tmini: y.tmini }), { mode: 0o600 });
    dit(s, { fiche: q.fiche.id, qui: `${q.fiche.prenom} ${q.fiche.nom}` }, y.texte.slice(0, 500), { id: y.id, genre: y.genre, nom: y.nom, taille: y.taille - y.mini, ...(y.mini ? { mini: true } : {}), ...(y.l && y.h ? { l: y.l, h: y.h } : {}) }); return { ok: true };
  }
  function dit(s, c, m, piece, sondage) { const x = { id: ++s.suite, t: instant(s), fiche: c.fiche, qui: c.qui, texte: m, ...(piece ? { piece } : {}), ...(sondage ? { sondage } : {}) }; s.messages.push(x); if (s.messages.length > 150) s.messages.shift(); noter(s, { e: 'msg', m: x }); tous(s, { t: 'msg', m: x }); }
  const place = () => { const d = fs.statfsSync(dossier); return d.bavail * d.bsize; };
  class Film {
    constructor(id) { this.fd = fs.openSync(film(id), 'a', 0o600); this.taille = fs.fstatSync(this.fd).size; this.attente = []; this.poids = 0; this.repere = -1e9; this.attends = this.taille > 0; this.tic = setInterval(() => this.vider(), 1000); this.tic.unref(); }
    ecrire(p) { if (this.fd === null) return; const t = Buffer.allocUnsafe(4); t.writeUInt32BE(p.length); this.attente.push(t, p); this.poids += p.length + 4; if (this.poids > 262144) this.vider(); }
    vider() { if (this.fd === null || !this.poids || this.attends) return; try { fs.writeSync(this.fd, Buffer.concat(this.attente)); this.taille += this.poids; } catch (e) { process.stderr.write(`[live] film arrêté : ${e.message}\n`); this.fermer(true); return; } this.attente = []; this.poids = 0; if (this.taille > POIDS) this.fermer(true); }
    /** Reprise après une panne : le dernier paquet a pu être coupé en deux, on l'ôte avant d'écrire la suite. */
    reprendre(n) { if (this.fd !== null && n < this.taille) { fs.ftruncateSync(this.fd, n); this.taille = n; } this.attends = false; }
    fermer(perdu) { if (this.fd === null) return; this.attends = false; if (!perdu) this.vider(); clearInterval(this.tic); if (this.fd !== null) fs.closeSync(this.fd); this.fd = null; }
  }
  /** Relit les en-têtes du film : durée, repères pour avancer ou reculer, commentaires. Un film coupé net par une panne reste lisible jusqu'au dernier paquet entier. */
  async function dresser(id) {
    const f = await fs.promises.open(film(id), 'r'), MORCEAU = 262144, points = [], messages = [], tableau = []; let duree = 0, ou = 0, reste = Buffer.alloc(0);
    try {
      for (let lu = 0; ;) {
        const b = Buffer.allocUnsafe(MORCEAU), { bytesRead } = await f.read(b, 0, MORCEAU, lu); if (!bytesRead) break; lu += bytesRead; reste = Buffer.concat([reste, b.subarray(0, bytesRead)]); let i = 0;
        while (reste.length - i >= 10) {
          const n = reste.readUInt32BE(i); if (n < 6 || n > 400000) return { duree, points, messages, tableau, taille: ou }; if (reste.length - i - 4 < n) break; const t = reste.readUInt32BE(i + 6);
          if (reste[i + 4] === TEXTE) { const o = JSON.parse(reste.subarray(i + 10, i + 4 + n).toString('utf8')); if (o.e === 'msg') messages.push(o.m); else if (o.e === 'tableau') tableau.push([t, o.o]); else if (o.repere) points.push([t, ou]); } duree = Math.max(duree, t); i += 4 + n; ou += 4 + n;
        }
        reste = reste.subarray(i);
      }
    } finally { await f.close(); } return { duree, points, messages, tableau, taille: ou };
  }
  const plansEnCours = new Map();
  async function lirePlan(id) {
    try { return fs.readFileSync(plan(id), 'utf8'); } catch { /* pas encore dressé */ }
    if (!plansEnCours.has(id)) plansEnCours.set(id, dresser(id).then((p) => { const t = JSON.stringify(p); fs.writeFileSync(plan(id), t, { mode: 0o600 }); return t; }).finally(() => plansEnCours.delete(id))); return plansEnCours.get(id);
  }
  async function montrer(req, res, x, quoi, q) {
    if (x.etat !== 'fini' || !fs.existsSync(film(x.id))) throw new Refus(404, 'Ce live n’est plus disponible.');
    if (quoi === '/plan') { if (q.fiche && q.fiche.id !== x.fiche && noterVue.run(x.id, q.fiche.id, Date.now()).changes) changer(x.groupe); const t = Buffer.from(await lirePlan(x.id)), z = /\bgzip\b/.test(req.headers['accept-encoding'] || '') && t.length > 1400; res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store, no-transform', ...(z ? { 'Content-Encoding': 'gzip' } : {}) }); return res.end(z ? await enGzip(t) : t); }
    envoyerFichier(req, res, { chemin: film(x.id), taille: fs.statSync(film(x.id)).size, type: 'application/octet-stream', etag: `"live${x.id}"`, cache: 'private, no-store, no-transform' });
  }

  // ---- direct --------------------------------------------------------------------------------------
  const salles = new Map(), COUCHE = (s, n) => (!s?.video || !n ? -1 : n === 2 && s.couches[1] ? 1 : 0);
  const paquet = (genre, drapeaux, t, corps) => { const p = Buffer.allocUnsafe(6 + corps.length); p[0] = genre; p[1] = drapeaux; p.writeUInt32BE(t >>> 0, 2); corps.copy(p, 6); return p; };
  function salleDe(x) {
    let s = salles.get(x.id); if (s) return s;
    s = { id: x.id, groupe: x.groupe, hote: x.fiche, debut: x.debut, gens: new Set(), places: [null, null], mains: [], parole: null, messages: [], suite: 0, film: null, couche: [-1, -1], cles: [[0, 0], [0, 0]], reprises: [[null, null], [null, null]], besoins: ['', ''], prevenu: false, tableau: { o: false, f: null, traits: new Map(), n: 0 }, pret: null, sondage: null, elans: null, sonde: null };
    if (FILME && place() > (essai ? 50 : 16384) * MO) try { s.film = new Film(x.id); } catch (e) { process.stderr.write(`[live] pas d’enregistrement : ${e.message}\n`); }
    if (s.film?.taille) s.pret = dresser(x.id).then((p) => { s.film?.reprendre(p.taille); s.messages = p.messages.slice(-150); s.suite = p.messages.reduce((n, m) => Math.max(n, m.id), 0); for (const [, o] of p.tableau) ecrireTableau(s.tableau, o); }).catch((e) => process.stderr.write(`[live] reprise : ${e.message}\n`)).finally(() => { s.pret = null; if (s.film) s.film.attends = false; });      // le site a redémarré pendant le live
    salles.set(x.id, s); return s;
  }
  const instant = (s) => Date.now() - s.debut, combien = (s) => new Set([...s.gens].filter((c) => c.fiche !== s.hote).map((c) => c.fiche || c)).size, foule = (s) => { const n = combien(s); return { n, vues: combienVu(s.id, n) }; };
  /** Qui regarde : envoyé seulement à ceux qui ont ouvert la liste. */
  const qui = (s) => { const la = [...new Set([...s.gens].map((c) => c.fiche).filter((f) => f && f !== s.hote))], n = combien(s); return { t: 'qui', la, sans: Math.max(0, n - la.length), vus: ontVu.all(s.id).map((x) => x.fiche).filter((f) => !la.includes(f)) }; };
  const decrire = (p) => p && { fiche: p.c.fiche, son: p.son, video: p.video, ...(p.ecran ? { ecran: true } : {}), codec: p.codec, l: p.l, h: p.h };
  function tous(s, o, sauf) { const t = enTrame(o); for (const c of s.gens) if (c !== sauf) c.l.brut(t); }
  function noter(s, o) { s.film?.ecrire(paquet(TEXTE, 0, instant(s), Buffer.from(JSON.stringify(o)))); }
  const etatFilm = (s, repere) => noter(s, { e: 'places', places: s.places.map(decrire), ...(repere ? { repere: true } : {}) });
  /** Une image clé permet de commencer à regarder : demandée à l'arrivée de quelqu'un, à un changement de qualité, et pour les repères du film. */
  function cle(s, i, c, force) {
    const p = s.places[i]; if (!p?.video || c < 0) return; const reste = 600 - (Date.now() - s.cles[i][c]);
    if (!force && reste > 0) { s.reprises[i][c] ||= setTimeout(() => { s.reprises[i][c] = null; if (salles.get(s.id) === s) sansImage(s, i, c); }, reste).unref(); return; }      // arrivé juste après la précédente : la demande attend son tour, elle ne se perd pas
    s.cles[i][c] = Date.now(); p.c.l.dire({ t: 'cle', c });
  }
  const attendImage = (s, i, x) => { const p = s.places[i], v = p && p.c !== x && !x.bloque ? COUCHE(p, niveau(x)) : -1; return v >= 0 && x.couche[i] !== v ? v : -1; }, sansImage = (s, i, c) => { for (const x of s.gens) if (attendImage(s, i, x) === c) return cle(s, i, c); };
  /** Dit à celui qui filme quelles qualités fabriquer : une qualité que personne ne regarde n'est ni calculée ni envoyée. */
  function besoins(s) {
    s.places.forEach((p, i) => {
      if (!p) { s.besoins[i] = ''; return; } const b = [false, false], codecs = new Set(['vp09', 'vp8', 'avc1']);
      for (const c of s.gens) { if (c.sait) for (const k of codecs) if (!c.sait.includes(k)) codecs.delete(k); if (c === p.c) continue; const v = COUCHE(p, niveau(c)); if (v >= 0) b[v] = true; } if (s.film?.fd != null && p.video) b[COUCHE(p, 2)] = true;
      const o = { t: 'besoin', c: b, codecs: codecs.size ? [...codecs] : ['vp8'] }, j = JSON.stringify(o); if (j !== s.besoins[i]) { s.besoins[i] = j; p.c.l.dire(o); }
    });
  }
  // qualité de chacun : son choix, ce que sa connexion supporte, et ce que le serveur peut envoyer en tout
  const niveau = (c) => Math.min(c.choix, c.tient, c.plafond);
  function repartir() {
    const l = [...salles.values()].flatMap((s) => [...s.gens].map((c) => ({ c, son: s.places.filter((p) => p && p.c !== c).length, n: s.places.filter((p) => p?.video && p.c !== c).length }))); let reste = DEBIT - l.reduce((t, x) => t + x.son * COUT[0], 0);
    for (const x of l) { x.p = 0; if (reste >= x.n * COUT[1]) { x.p = 1; reste -= x.n * COUT[1]; } } for (const x of l) if (x.p && reste >= x.n * (COUT[2] - COUT[1])) { x.p = 2; reste -= x.n * (COUT[2] - COUT[1]); }
    for (const x of l) x.c.plafond = x.p;
  }
  function ajuster(s) { repartir(); besoins(s); s.places.forEach((p, i) => { for (const c of s.gens) if (p && c !== p.c) { const v = COUCHE(p, niveau(c)); if (v < 0) c.couche[i] = -1; else if (c.couche[i] !== v && !c.bloque) cle(s, i, v); } }); }
  /** Le spectateur dit chaque seconde ce qu'il a reçu. S'il prend du retard : image plus légère, puis son seul ; retour en arrière quand c'est stable. */
  function suivre(s, c, recu, coupes) {
    const n = Date.now(), retard = Math.max(0, c.dernier - Math.max(recu, c.vol)); c.fond = Math.min(c.fond + 5, retard); c.vu = Math.max(c.vu, recu); if (c.bloque && (retard < c.fond + 900 || (retard < c.fond + 2000 && n - c.bloque > 1500))) c.bloque = 0; const mal = retard > c.fond + 1500 || coupes > 1;
    if (mal && n - c.change > 2500) { if (n - c.monte < 30000) c.patience = Math.min(c.patience * 2, 48000); if (c.tient > 0) { c.tient = Math.max(0, Math.min(c.tient, niveau(c)) - 1); c.couche = [-1, -1]; ajuster(s); } c.change = n; }
    else if (!mal && n - c.change > 60000) c.patience = 6000; if (!mal && c.tient < 2 && n - c.change > c.patience) { c.tient++; c.change = c.monte = n; ajuster(s); }
    for (const i of [0, 1]) { const v = attendImage(s, i, c); if (v >= 0) cle(s, i, v); }                    // image de départ perdue en route : redemandée chaque seconde
  }
  /** Tout passe par des relais qui gardent en réserve ce qu'un spectateur lent n'a pas encore reçu : sans retenue, il finirait vingt secondes en retard.
      Le serveur n'envoie donc jamais trop loin devant ce que le spectateur dit avoir reçu ; l'image attend d'abord, le son ensuite. */
  function relayer(s, i, genre, couche, estCle, t, corps, de) {
    const p = paquet(genre, i | (couche << 1) | (estCle ? 128 : 0), t, corps), f = trame(2, p);
    for (const c of s.gens) {
      if (c === de) continue; const plein = c.l.prise.writableLength; if (c.dernier <= c.vu) c.vol = t; const avance = t - Math.max(c.vu, c.vol) - c.fond;     // vol : premier paquet pas encore confirmé
      if (genre === SON) { if (plein > 400000 || avance > 5000) continue; } else {
        if (c.bloque || avance > 2600) { c.bloque ||= Date.now(); c.couche[i] = -1; continue; }
        const v = COUCHE(s.places[i], niveau(c)); if (v < 0) { c.couche[i] = -1; continue; }
        if (couche !== c.couche[i]) { if (!estCle || couche !== v) continue; c.couche[i] = couche; } else if (plein > 250000) { c.couche[i] = -1; continue; }
      }
      c.l.brut(f); c.dernier = t;
    }
    if (s.film?.fd == null) return;
    if (genre === IMAGE) { const v = COUCHE(s.places[i], 2); if (couche !== s.couche[i]) { if (!estCle || couche !== v) return; s.couche[i] = couche; } } s.film.ecrire(p);
  }
  function binaire(s, c, b) {
    const i = s.places.findIndex((p) => p?.c === c), p = s.places[i]; if (!p || b.length < 7) return; const genre = b[0], couche = b[1] & 1, estCle = !!(b[1] & 128), n = Date.now();
    if (genre === SON ? !p.son || b.length > 4000 : genre !== IMAGE || !p.video || !p.couches[couche]) return;
    p.credit = Math.min(900000, p.credit + (n - p.vu) * 220); p.vu = n; if (p.credit < b.length) return; p.credit -= b.length;                    // 1,8 Mbit/s au plus par personne filmée
    let ts = b.readUInt32BE(2), t = c.decale === null ? -1 : ts + c.decale; const ici = n - s.debut; if (t < 0 || Math.abs(t - ici) > 15000) { c.decale = ici - ts; t = ici; } c.recu = ts;
    if (s.film?.fd != null && t - s.film.repere > 8000) { s.film.repere = t; s.places.forEach((x, k) => cle(s, k, COUCHE(x, 2), true)); etatFilm(s, true); }
    relayer(s, i, genre, couche, estCle, t, b.subarray(6), c);
  }
  function liberer(s, i, dit) { const p = s.places[i]; if (!p) return; s.places[i] = null; s.couche[i] = -1; for (const c of s.gens) c.couche[i] = -1; if (dit) p.c.l.dire({ t: dit }); tous(s, { t: 'place', i, x: null }); etatFilm(s); ajuster(s); }
  function donner(s, fiche) {
    liberer(s, 1, 'silence'); s.parole = fiche; s.mains = s.mains.filter((f) => f !== fiche); clearTimeout(s.attente); tous(s, { t: 'mains', l: s.mains }); tous(s, { t: 'parole', fiche });
    if (fiche) { s.attente = setTimeout(() => { if (s.parole === fiche && !s.places[1]) donner(s, null); }, REPONSE); s.attente.unref(); }
  }
  // tableau : traits en coordonnées 1600 × 900, mots écrits, gomme. Un trait en cours s'allonge morceau par morceau.
  function ecrireTableau(b, o) {
    if (o.t === 'tableau') { b.o = o.o; return; } if (o.t === 'fond') { b.f = o.f; return; }
    if (o.t === 'vider') { for (const [i, v] of b.traits) if ((v.f || '') === (o.f || '')) { b.n -= v.p?.length || 0; b.traits.delete(i); } return; }
    if (o.t === 'oter') { for (const i of o.ids) { b.n -= b.traits.get(i)?.p?.length || 0; b.traits.delete(i); } return; }
    if (o.t === 'mots') { b.traits.set(o.i, { i: o.i, c: o.c, l: o.l, x: o.x, y: o.y, s: o.s, ...(o.f ? { f: o.f } : {}) }); return; } const v = b.traits.get(o.i); if (v?.p) v.p.push(...o.p); else b.traits.set(o.i, { i: o.i, c: o.c, l: o.l, p: [...o.p], ...(o.f ? { f: o.f } : {}) }); b.n += o.p.length;
  }
  // une feuille = une page de document (ou le tableau blanc) : chacune garde ses propres traits
  const feuille = (b) => (b.f ? { f: `${b.f.d}.${b.f.p}` } : {});
  function poserFond(s, f) { const q = { t: 'fond', f }; ecrireTableau(s.tableau, q); noter(s, { e: 'tableau', o: q }); tous(s, q); }
  function montrerFond(s, o) {
    const b = s.tableau, f = o.d === null ? null : docs.ouvrir(s.id, o.d, o.p); if (o.d !== null && !f) return; if (JSON.stringify(f) !== JSON.stringify(b.f)) poserFond(s, f);
    if (!b.o) { const q = { t: 'tableau', o: true }; ecrireTableau(b, q); noter(s, { e: 'tableau', o: q }); tous(s, q); }
  }
  function tableau(s, c, o, hote) {
    if (o.t === 'fond') { if (hote && (o.d === null || typeof o.d === 'string')) montrerFond(s, o); return; }
    const b = s.tableau, e = (v, max) => (Number.isInteger(v) && v >= 0 && v <= max ? v : 0); let q = null;
    if (o.t === 'tableau') { if (!hote || b.o === !!o.o) return; q = { t: 'tableau', o: !!o.o }; } else if (!b.o) return;
    else if (o.t === 'vider') { if (!hote) return; q = { t: 'vider', ...feuille(b) }; }
    else if (o.t === 'oter') { const ids = (Array.isArray(o.ids) ? o.ids : []).slice(0, 200).filter((i) => typeof i === 'string' && b.traits.has(i) && (hote || i.startsWith(`${c.fiche}.`))); if (!ids.length) return; q = { t: 'oter', ids }; }
    else {
      const i = `${c.fiche}.${e(o.n, 1e15)}`; if (b.traits.size >= 3000 || b.n > 300000) { if (!c.plein) { c.plein = true; c.l.dire({ t: 'non', message: 'Le tableau est plein. Effacez-le pour continuer.' }); } return; } c.plein = false;
      if (o.t === 'mots') { const x = nettoyerTexte(o.s).replace(/\n+/g, ' ').slice(0, 120); if (!x) return; q = { t: 'mots', i, c: e(o.c, 3), l: e(o.l, 1), x: e(o.x, 1600), y: e(o.y, 900), s: x, ...feuille(b) }; }
      else { const p = (Array.isArray(o.p) ? o.p : []).slice(0, 400).map((v, k) => e(v, k % 2 ? 900 : 1600)); if (!p.length || p.length % 2) return; q = { t: 'trait', i, c: e(o.c, 3), l: e(o.l, 1), p, ...feuille(b) }; }
    }
    ecrireTableau(b, q); noter(s, { e: 'tableau', o: q }); tous(s, q, ['trait', 'mots'].includes(q.t) ? c : undefined);
  }
  const CODEC = /^(vp8|vp09\.\d\d\.\d\d\.\d\d|avc1\.[0-9a-fA-F]{6})$/;
  // réactions au vol : groupées, elles ne coûtent qu'un petit message par demi-seconde quel que soit le nombre de mains qui applaudissent
  const ELANS = ['flamme', 'coeur', 'pouce', 'rire', 'etonne', 'bravo'];
  function elan(s, c, k) {
    if (!c.fiche || !ELANS.includes(k)) return; const n = Date.now(); if (n - (c.elanVu || 0) > 2000) { c.elanVu = n; c.elans = 0; } if (++c.elans > 8) return;
    if (!s.elans) { s.elans = {}; setTimeout(() => { const l = s.elans; s.elans = null; if (salles.get(s.id) === s) tous(s, { t: 'elans', l }); }, essai ? 60 : 500).unref(); } s.elans[k] = Math.min(99, (s.elans[k] || 0) + 1);
  }
  // sondage : une question à la fois, une voix par fiche ; personne ne sait qui a voté quoi, pas même l'animateur
  const compter = ({ n, q, choix, voix }) => { const l = choix.map(() => 0); for (const i of voix.values()) l[i]++; return { n, q, choix, voix: l }; }, montrerSondage = (s, c) => ({ t: 'sondage', x: s.sondage && { ...compter(s.sondage), mien: s.sondage.voix.get(c.fiche) ?? null } });
  const direSondage = (s) => { for (const c of s.gens) c.l.dire(montrerSondage(s, c)); };
  function clore(s, c) { const x = s.sondage; if (!x) return; s.sondage = null; const { q, choix, voix } = compter(x); if (x.voix.size) dit(s, c, '', null, { q, choix, voix }); direSondage(s); }
  function sonder(s, c, o, hote) {
    if (o.t === 'clore') return hote ? clore(s, c) : undefined;
    if (o.t === 'voter') { const x = s.sondage; if (!x || !c.fiche || hote || o.n !== x.n || !Number.isInteger(o.i) || o.i < 0 || o.i >= x.choix.length) return; x.voix.set(c.fiche, o.i); c.l.dire(montrerSondage(s, c)); s.sonde ||= setTimeout(() => { s.sonde = null; if (salles.get(s.id) === s) direSondage(s); }, essai ? 60 : 700).unref(); return; }
    if (!hote || s.sondage) return; const q = nettoyerTexte(o.q).slice(0, 160), choix = [...new Set((Array.isArray(o.choix) ? o.choix : []).slice(0, 4).map((x) => nettoyerTexte(x).slice(0, 60)).filter(Boolean))];
    if (!q || choix.length < 2) return c.l.dire({ t: 'non', message: 'Écrivez une question et au moins deux réponses différentes.' }); s.sondage = { n: ++s.suite, q, choix, voix: new Map() }; direSondage(s);
  }
  function texte(s, c, t) {
    let o; try { o = JSON.parse(t); } catch { return; } if (!o || typeof o !== 'object') return; const hote = c.fiche && c.fiche === s.hote, invite = c.fiche && c.fiche === s.parole;
    if (o.t === 'recu') return suivre(s, c, Number(o.x) || 0, Number(o.n) || 0);
    if (o.t === 'choix') { c.choix = [0, 1, 2].includes(o.n) ? o.n : 2; if (Array.isArray(o.sait)) c.sait = o.sait.filter((k) => ['vp09', 'vp8', 'avc1'].includes(k)); c.change = Date.now(); return ajuster(s); }
    if (o.t === 'cle') { const i = o.i ? 1 : 0; return cle(s, i, c.couche[i]); }
    if (o.t === 'msg') {
      if (!c.fiche) return; const m = nettoyerTexte(o.texte).slice(0, 500), k = `m${c.fiche}`; if (!m) return; if (mots.bloque(k)) return c.l.dire({ t: 'non', message: 'Trop de messages d’un coup. Attendez quelques secondes.' }); mots.noter(k);
      return dit(s, c, m);
    }
    if (o.t === 'qui') { c.liste = !!o.oui; if (c.liste) c.l.dire(qui(s)); return; }
    if (o.t === 'elan') return elan(s, c, o.k); if (['sondage', 'voter', 'clore'].includes(o.t)) return sonder(s, c, o, hote);
    if (o.t === 'main') { if (!c.fiche || hote || invite) return; const la = s.mains.includes(c.fiche); if (!!o.oui === la || s.mains.length >= 100) return; s.mains = o.oui ? [...s.mains, c.fiche] : s.mains.filter((f) => f !== c.fiche); return tous(s, { t: 'mains', l: s.mains }); }
    if (o.t === 'parole' && hote) { if (o.fiche === null) return donner(s, null); if (s.mains.includes(o.fiche) && [...s.gens].some((x) => x.fiche === o.fiche)) donner(s, o.fiche); return; }
    if (o.t === 'rendre' && invite) return donner(s, null);
    if (o.t === 'publie' && (hote || invite)) {
      const i = hote ? 0 : 1, avant = s.places[i], video = !!o.video && CODEC.test(o.codec); if (avant && avant.c !== c) { avant.c.l.dire({ t: 'ailleurs' }); avant.c.couche = [-1, -1]; }
      const p = s.places[i] = { c, son: !!o.son, video, ecran: video && !!o.ecran, codec: video ? o.codec : null, l: Math.min(4096, Number(o.l) || 0), h: Math.min(4096, Number(o.h) || 0), couches: [true, !!o.nette], credit: avant?.c === c ? avant.credit : 900000, vu: Date.now() };
      if (!video || avant?.codec !== p.codec || avant?.c !== c) { s.couche[i] = -1; for (const x of s.gens) x.couche[i] = -1; }
      const neuf = JSON.stringify(decrire(p)); if (neuf !== s[`dit${i}`] || !avant) { s[`dit${i}`] = neuf; tous(s, { t: 'place', i, x: decrire(p) }); etatFilm(s); } s.besoins[i] = ''; return ajuster(s);
    }
    if (['tableau', 'fond', 'trait', 'mots', 'oter', 'vider'].includes(o.t) && (hote || invite)) return tableau(s, c, o, hote);
    if (o.t === 'fin' && hote) { const x = un.get(s.id, s.groupe); if (x?.etat === 'direct') terminer(x, 'fin'); }
  }
  let gensTic = null; function annoncerGens() { gensTic ||= setTimeout(() => { gensTic = null; for (const s of salles.values()) { const o = foule(s), k = `${o.n}/${o.vues}`; if (k !== s.dernierN) { s.dernierN = k; tous(s, { t: 'gens', ...o }); } for (const c of s.gens) if (c.liste) c.l.dire(qui(s)); } }, essai ? 30 : 700).unref(); }
  function partir(s, c) {
    s.gens.delete(c); const i = s.places.findIndex((p) => p?.c === c), encore = [...s.gens].some((x) => x.fiche === c.fiche);
    if (i >= 0) { liberer(s, i); if (i === 0) tous(s, { t: 'absent' }); else { const f = c.fiche; clearTimeout(s.attente); s.attente = setTimeout(() => { if (s.parole === f && !s.places[1]) donner(s, null); }, essai ? 400 : 20000); s.attente.unref(); } }
    if (c.fiche && !encore && s.mains.includes(c.fiche)) { s.mains = s.mains.filter((f) => f !== c.fiche); tous(s, { t: 'mains', l: s.mains }); } ajuster(s); annoncerGens();
  }
  function terminer(x, raison) {
    const s = salles.get(x.id); if (s) { if (s.sondage) clore(s, { fiche: s.hote, qui: `${x.prenom} ${x.nom}` }); s.film?.fermer(); clearTimeout(s.attente); const f = trame(1, Buffer.from(JSON.stringify({ t: 'fin', raison }))); for (const c of s.gens) { c.l.brut(f); c.l.fermer(1000); } salles.delete(x.id); }
    let taille = 0; try { taille = fs.statSync(film(x.id)).size; } catch { /* rien n'a été enregistré */ } if (!taille) { oterFilm(x.id); docs.oublier(x.id); }
    db.prepare("UPDATE lives SET etat='fini', fin=?, taille=? WHERE id=?").run(Date.now(), taille, x.id); changer(x.groupe); if (taille) lirePlan(x.id).catch((e) => process.stderr.write(`[live] plan : ${e.message}\n`));
  }

  /** Ouverture d'une liaison de live. Mêmes contrôles qu'une page : même site, membre du groupe, live en cours. */
  function monter(req, prise, tete) {
    const non = (n) => { prise.on('error', () => {}); prise.end(`HTTP/1.1 ${n} Refus\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); };
    try {
      const r = /^\/api\/g\/([a-z0-9-]{1,60})\/lives\/(\d{1,12})\/direct$/.exec(req.url.split('?')[0]), k = req.headers['sec-websocket-key']; if (!r || String(req.headers.upgrade).toLowerCase() !== 'websocket' || req.headers['sec-websocket-version'] !== '13' || !/^[A-Za-z0-9+/]{22}==$/.test(k || '')) return non(400);
      if (req.headers['x-forwarded-proto'] === 'http') return non(403); memeOrigine(req); const ip = adresse(req); if (entrees.bloque(ip)) return non(429); entrees.noter(ip);
      const v = voir(req, r[1]); if (!v?.q.acces) return non(401); const x = un.get(Number(r[2]), v.g.id); if (x?.etat !== 'direct') return non(404); if ([...salles.values()].reduce((n, s) => n + s.gens.size, 0) >= AU_PLUS) return non(503);
      const s = salleDe(x), f = v.q.fiche, c = { req, slug: r[1], fiche: f?.id || null, qui: f ? `${f.prenom} ${f.nom}` : '', choix: 2, tient: 2, plafond: 1, couche: [-1, -1], dernier: 0, vu: 0, vol: 0, bloque: 0, fond: 400, change: Date.now(), monte: 0, patience: 6000, decale: null, recu: 0, sait: null, seconde: 0, textes: 0 };
      prise.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${crypto.createHash('sha1').update(k + GUIDE).digest('base64')}\r\n\r\n`);
      c.l = new Liaison(prise, { texte: (t) => { const n = Date.now(); if (n - c.seconde > 1000) { c.seconde = n; c.textes = 0; } if (++c.textes <= 80 && t.length <= 4096) texte(s, c, t); }, binaire: (b) => binaire(s, c, b), fin: () => partir(s, c) }); s.gens.add(c); if (c.fiche && c.fiche !== s.hote) noterVue.run(s.id, c.fiche, Date.now());
      const accueillir = () => { if (c.l.fini) return; c.l.dire({ t: 'salle', live: enLive(x), hote: c.fiche === s.hote, maintenant: instant(s), gens: combien(s), vues: foule(s).vues, mains: s.mains, parole: s.parole, places: s.places.map(decrire), messages: s.messages, joindre: !!s.film, sondage: montrerSondage(s, c).x, tableau: { o: s.tableau.o, f: s.tableau.f, traits: [...s.tableau.traits.values()] }, filme: s.film?.fd != null }); ajuster(s); annoncerGens(); }; if (s.pret) s.pret.then(accueillir); else accueillir(); if (tete?.length) c.l.lire(tete);
    } catch (e) { if (!(e instanceof Refus)) process.stderr.write(`[live] ${e.stack || e}\n`); non(e.statut || 500); }
  }

  // ---- entretien -----------------------------------------------------------------------------------
  const tics = [];
  tics.push(setInterval(() => { for (const s of salles.values()) for (const p of s.places) if (p) p.c.l.dire({ t: 'recu', x: p.c.recu }); }, 1000).unref());          // celui qui filme sait ainsi si son envoi suit
  tics.push(setInterval(() => { for (const s of [...salles.values()]) for (const c of [...s.gens]) { if (!c.l.vivant || !voir(c.req, c.slug)?.q.acces) { c.l.fermer(1008); continue; } c.l.vivant = false; c.l.brut(trame(9, Buffer.alloc(0))); } }, 25000).unref());
  const manque = new Map();
  function surveiller() {                                                    // plus personne pour animer, ou durée maximale atteinte
    const n = Date.now(), l = db.prepare(`${LIRE} l.etat='direct'`).all(); for (const id of manque.keys()) if (!l.some((x) => x.id === id)) manque.delete(id);
    for (const s of [...salles.values()]) if (!l.some((x) => x.id === s.id)) { s.film?.fermer(); for (const c of s.gens) { c.l.dire({ t: 'fin' }); c.l.fermer(1000); } salles.delete(s.id); }      // groupe ou fiche supprimés
    for (const x of l) {
      const s = salles.get(x.id), la = !!s && [...s.gens].some((c) => c.fiche === x.fiche); if (la) manque.delete(x.id); else if (!manque.has(x.id)) manque.set(x.id, n); else if (n - manque.get(x.id) > PAUSE) { manque.delete(x.id); terminer(x, 'absent'); continue; }
      if (n - x.debut > DUREE) terminer(x, 'duree'); else if (s && !s.prevenu && n - x.debut > DUREE - 300000) { s.prevenu = true; tous(s, { t: 'bientot' }); }
    }
  }
  tics.push(setInterval(() => { try { surveiller(); } catch (e) { process.stderr.write(`[live] surveillance : ${e.message}\n`); } }, essai ? 200 : 5000).unref());
  /** Films de plus de 24 heures, lives jamais commencés, demandes refusées : effacés, fichiers compris. */
  function menage(n = Date.now()) {
    const l = db.prepare("SELECT id, groupe FROM lives WHERE (etat IN ('fini','refuse') AND fin<?) OR (etat IN ('demande','prevu') AND COALESCE(prevu,cree)<?)").all(n - GARDE, n - GARDE); for (const x of l) { db.prepare('DELETE FROM lives WHERE id=?').run(x.id); oterFilm(x.id); } for (const g of new Set(l.map((x) => x.groupe))) changer(g);
    const la = new Set(db.prepare('SELECT id FROM lives').all().map((x) => String(x.id))); for (const f of fs.readdirSync(DOSSIER)) if (!la.has(f.split('.')[0])) fs.rmSync(path.join(DOSSIER, f), { force: true, recursive: true }); return l.length;
  }
  menage(); tics.push(setInterval(() => { try { menage(); } catch (e) { process.stderr.write(`[live] ménage : ${e.message}\n`); } }, 300000).unref());

  return { liste, route, monter, menage, salles, dresser, debloquer: () => { for (const l of [demandes, mots, entrees]) l.vider(); }, fermer: () => { tics.forEach(clearInterval); docs.fermer(); for (const s of salles.values()) { s.film?.fermer(); for (const c of s.gens) c.l.fermer(1012); } salles.clear(); } };
};
