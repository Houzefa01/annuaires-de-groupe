'use strict';
// Copie et fusion de la base entre les deux serveurs. Aucune écriture n'est « rejouée » : on compare deux états et on n'envoie que l'écart.
// Tout se retrouve donc après une coupure brutale, sans journal à réparer.
const { DatabaseSync } = require('node:sqlite'), crypto = require('node:crypto'), fs = require('node:fs'), path = require('node:path');
const q = (n) => `"${n.replace(/"/g, '""')}"`, liste = (l) => l.map(q).join(',');
const ouvrir = (f) => { const db = new DatabaseSync(f, { timeout: 4000 }); db.exec('PRAGMA foreign_keys=OFF; PRAGMA synchronous=NORMAL'); return db; };
const tables = (db, s = 'main') => db.prepare(`SELECT name FROM ${s}.sqlite_master WHERE type='table' AND substr(name,1,7)<>'sqlite_' ORDER BY name`).all().map((x) => x.name);
const forme = (db, t, s = 'main') => { const c = db.prepare(`PRAGMA ${s}.table_info(${q(t)})`).all(), pk = c.filter((x) => x.pk).sort((a, b) => a.pk - b.pk).map((x) => x.name); return { cols: c.map((x) => x.name), pk: pk.length ? pk : c.map((x) => x.name), sansCle: !pk.length }; };
const schema = (db) => crypto.createHash('sha256').update(JSON.stringify(tables(db).map((t) => [t, forme(db, t).cols]))).digest('hex').slice(0, 16);
const suites = (db, s = 'main') => { try { return Object.fromEntries(db.prepare(`SELECT name, seq FROM ${s}.sqlite_sequence`).all().map((x) => [x.name, x.seq])); } catch { return {}; } };

/** Ce qu'il faut faire à la base « avant » (fichier) pour obtenir l'état actuel : { table: { mis: [lignes], ote: [clés] } }. Vide = identiques. */
function ecart(db, avant) {
  db.exec(`ATTACH '${avant.replace(/'/g, "''")}' AS avant`);
  try {
    db.exec('BEGIN'); const o = {}, la = new Set(tables(db, 'avant'));
    for (const t of tables(db)) {
      const { cols, pk } = forme(db, t), c = liste(cols), k = liste(pk), mis = la.has(t) ? db.prepare(`SELECT ${c} FROM main.${q(t)} EXCEPT SELECT ${c} FROM avant.${q(t)}`).all() : db.prepare(`SELECT ${c} FROM main.${q(t)}`).all();
      const ote = la.has(t) ? db.prepare(`SELECT ${k} FROM avant.${q(t)} EXCEPT SELECT ${k} FROM main.${q(t)}`).all() : []; if (mis.length || ote.length) o[t] = { mis, ote };
    }
    const a = suites(db), b = suites(db, 'avant'), s = Object.fromEntries(Object.entries(a).filter(([n, v]) => b[n] !== v)); if (Object.keys(s).length) o.$suites = s;
    db.exec('COMMIT'); return o;
  } catch (e) { try { db.exec('ROLLBACK'); } catch { /* déjà finie */ } throw e; } finally { db.exec('DETACH avant'); }
}

/** Applique un écart. Une ligne qui contredit une règle d'unicité est rendue dans la liste des refus, jamais perdue en silence. */
function appliquer(db, e) {
  const refus = []; db.exec('PRAGMA foreign_keys=OFF'); db.exec('BEGIN IMMEDIATE');
  try {
    const la = new Set(tables(db)), aRefaire = [];
    for (const [t, { ote }] of Object.entries(e)) { if (t === '$suites' || !la.has(t)) continue; for (const x of ote) { const k = Object.keys(x); db.prepare(`DELETE FROM ${q(t)} WHERE ${k.map((n) => `${q(n)} IS ?`).join(' AND ')}`).run(...k.map((n) => x[n])); } }
    const poser = (t, x) => {
      const { cols, pk, sansCle } = forme(db, t), c = cols.filter((n) => n in x), reste = c.filter((n) => !pk.includes(n));
      const suite = sansCle ? '' : ` ON CONFLICT(${liste(pk)}) DO ${reste.length ? `UPDATE SET ${reste.map((n) => `${q(n)}=excluded.${q(n)}`).join(',')}` : 'NOTHING'}`;
      db.prepare(`INSERT INTO ${q(t)} (${liste(c)}) VALUES (${c.map(() => '?').join(',')})${suite}`).run(...c.map((n) => x[n]));
    };
    for (const [t, { mis }] of Object.entries(e)) { if (t === '$suites' || !la.has(t)) continue; for (const x of mis) try { poser(t, x); } catch { aRefaire.push([t, x]); } }
    // valeurs échangées entre deux lignes : on retire d'abord toutes les lignes en cause, puis on les repose
    const anciennes = aRefaire.map(([t, x]) => { const { pk } = forme(db, t), ou = pk.map((n) => `${q(n)} IS ?`).join(' AND '), v = pk.map((n) => x[n]), a = db.prepare(`SELECT * FROM ${q(t)} WHERE ${ou}`).get(...v); db.prepare(`DELETE FROM ${q(t)} WHERE ${ou}`).run(...v); return a; });
    aRefaire.forEach(([t, x], i) => { try { poser(t, x); } catch (y) { refus.push({ table: t, ligne: x, raison: y.message }); if (anciennes[i]) try { poser(t, anciennes[i]); } catch { /* sa place est prise : gardée dans la sauvegarde d'avant fusion */ } } });
    for (const [n, v] of Object.entries(e.$suites || {})) if (!db.prepare('UPDATE sqlite_sequence SET seq=MAX(seq,?) WHERE name=?').run(v, n).changes) db.prepare('INSERT INTO sqlite_sequence (name,seq) VALUES (?,?)').run(n, v);
    // plus rien ne doit pointer dans le vide : mêmes règles que la base (CASCADE ou SET NULL)
    for (let i = 0, n = 1; n && i < 6; i++) { n = 0; for (const t of tables(db)) for (const f of db.prepare(`PRAGMA foreign_key_list(${q(t)})`).all()) { const a = f.to || forme(db, f.table).pk[0], ou = `${q(f.from)} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ${q(f.table)} p WHERE p.${q(a)}=${q(t)}.${q(f.from)})`; n += Number(db.prepare(f.on_delete === 'SET NULL' ? `UPDATE ${q(t)} SET ${q(f.from)}=NULL WHERE ${ou}` : `DELETE FROM ${q(t)} WHERE ${ou}`).run().changes); } }
    db.exec('COMMIT'); return refus;
  } catch (y) { try { db.exec('ROLLBACK'); } catch { /* déjà finie */ } throw y; }
}
const copier = (db, vers) => { const t = `${vers}.neuf`; fs.rmSync(t, { force: true }); db.exec(`VACUUM INTO '${t.replace(/'/g, "''")}'`); fs.chmodSync(t, 0o600); for (const x of ['-wal', '-shm']) fs.rmSync(vers + x, { force: true }); fs.renameSync(t, vers); };
const enTexte = (o) => JSON.stringify(o, (k, v) => (v instanceof Uint8Array ? { $b: Buffer.from(v).toString('base64') } : v && v.type === 'Buffer' && Array.isArray(v.data) ? { $b: Buffer.from(v.data).toString('base64') } : v));
const depuisTexte = (t) => JSON.parse(t, (k, v) => (v && typeof v === 'object' && typeof v.$b === 'string' ? Buffer.from(v.$b, 'base64') : v));
/** Fichiers joints annoncés par la base mais absents du disque, et fichiers que la base ne connaît plus. */
const AVEC_FICHIER = ['pieces', 'photos_infos', 'pieces_fiches'], rangees = (db) => { const t = tables(db); return AVEC_FICHIER.filter((n) => t.includes(n)).flatMap((n) => db.prepare(`SELECT groupe, id, taille FROM ${n}`).all()); };
function pieces(db, dossier) { return rangees(db).map((x) => ({ nom: `${x.groupe}/${x.id}`, taille: x.taille })).filter((x) => { try { return fs.statSync(path.join(dossier, 'pieces', x.nom)).size !== x.taille; } catch { return true; } }); }
function menage(db, dossier, age = 600000) {
  if (!tables(db).includes('pieces')) return 0; const vus = new Set(rangees(db).map((x) => `${x.groupe}/${x.id}`)), d = path.join(dossier, 'pieces'); let n = 0;
  for (const g of fs.existsSync(d) ? fs.readdirSync(d) : []) { for (const f of fs.readdirSync(path.join(d, g))) { const c = path.join(d, g, f); if (!vus.has(`${g}/${f}`) && Date.now() - fs.statSync(c).mtimeMs > age) { fs.rmSync(c, { force: true }); n++; } } try { fs.rmdirSync(path.join(d, g)); } catch { /* pas vide */ } } return n;
}
module.exports = { ouvrir, tables, forme, schema, suites, ecart, appliquer, copier, enTexte, depuisTexte, pieces, menage, AVEC_FICHIER };
