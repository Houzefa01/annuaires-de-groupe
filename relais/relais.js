'use strict';
// Relais de secours de l'annuaire. Le même programme tourne sur les deux serveurs :
//   principal : sert le site, envoie chaque changement au secours, se retire si le secours a pris la main, puis fusionne et reprend.
//   secours   : dort (ce seul petit programme), reçoit la copie ; si le principal se tait ET que Cloudflare confirme la panne, il allume l'annuaire.
// Un seul serveur est relié à l'adresse publique à la fois : le « connecteur » (tunnel Cloudflare) n'est allumé que chez celui qui sert.
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib'), crypto = require('node:crypto'), { spawn } = require('node:child_process'), { pipeline } = require('node:stream/promises');
const R = require('./replique.js');
const C = JSON.parse(fs.readFileSync(process.argv[2] || '/etc/annuaire-relais/config.json', 'utf8')), D = { battement: 2000, change: 700, silence: 10000, controle: 2000, seul: 20000, stable: 45000, arrivee: 25000, saut: 8000, ...C.durees };
const BASE = path.join(C.dossier, 'annuaire.db'), AVANT = path.join(C.dossier, C.role === 'secours' ? 'depart.db' : 'copie.db'), ETAT = path.join(C.dossier, 'relais.json'), MO = 1048576;
const dire = (...x) => console.log(...x), pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
let etat = { role: 'veille', nonRendu: false }; try { etat = { ...etat, ...JSON.parse(fs.readFileSync(ETAT, 'utf8')) }; } catch { /* premier démarrage */ }
const noter = (x) => { Object.assign(etat, x); fs.writeFileSync(`${ETAT}.n`, JSON.stringify(etat), { mode: 0o600 }); fs.renameSync(`${ETAT}.n`, ETAT); };
let db = null; const base = () => (db ||= fs.existsSync(BASE) ? R.ouvrir(BASE) : null), fermer = () => { if (db) { db.close(); db = null; } };

// ---- programmes lancés par le relais : ils s'arrêtent avec lui, et sont relancés s'ils tombent
const enfants = new Map();
function lancer(nom, cmd, env = {}) {
  if (enfants.has(nom)) return; const e = { voulu: true, p: null, essais: 0 }; enfants.set(nom, e);
  const partir = () => { if (!e.voulu) return; const t = Date.now(); e.p = spawn(cmd[0], cmd.slice(1), { env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', C.bavard ? 'inherit' : 'ignore'] }); e.p.on('error', (x) => dire(`${nom} : ${x.message}`)); e.p.on('close', () => { e.p = null; if (e.fini) e.fini(); if (e.voulu) { e.essais = Date.now() - t > 60000 ? 0 : e.essais + 1; setTimeout(partir, Math.min(15000, 500 * 2 ** e.essais)).unref(); } }); };
  partir();
}
async function arreter(nom) { const e = enfants.get(nom); if (!e) return; e.voulu = false; enfants.delete(nom); if (!e.p) return; await new Promise((ok) => { e.fini = ok; e.p.kill('SIGTERM'); setTimeout(() => e.p?.kill('SIGKILL'), 2500).unref(); }); }
const connecte = () => enfants.has('connecteur');

// ---- ce que voit le public : la réponse passe par Cloudflare, c'est l'arbitre commun aux deux serveurs
async function publiquement() {
  try { const r = await fetch(`${C.public}/sante?qui&${Date.now()}`, { signal: AbortSignal.timeout(6000), cache: 'no-store', redirect: 'manual' }), t = r.ok ? await r.text() : ''; return t.startsWith('ok') ? { ok: true, noeud: t.slice(3).trim() } : r.status >= 500 ? { panne: r.status } : { autre: r.status }; } catch { return { horsligne: true }; }
}
/** Internet marche-t-il vraiment ici ? Pour ne pas rouvrir avant d'avoir pu demander au secours où il en est. */
async function internet() { try { return (await fetch(C.temoin || 'https://one.one.one.one/cdn-cgi/trace', { signal: AbortSignal.timeout(6000) })).ok; } catch { return false; } }
async function sante() { try { return (await fetch(`http://127.0.0.1:${C.port}/sante`, { signal: AbortSignal.timeout(4000) })).ok; } catch { return false; } }
async function placeLibre() { const x = await fs.promises.statfs(C.dossier); return x.bavail * x.bsize; }

// ==================================================================== secours : reçoit, veille, prend la main
let vuLe = Date.now(), pannes = 0, bascule = false;
async function prendre(raison) {
  if (bascule || etat.role === 'actif' || !base()) return; if (C.cles && !fs.existsSync(C.cles)) { dire('panne vue, mais le tunnel du secours n’est pas encore configuré'); await pause(60000); return; } bascule = true;
  try {
    if (!etat.nonRendu) R.copier(base(), AVANT);                          // l'état reçu du principal : la fusion du retour part de là
    base().exec('UPDATE sqlite_sequence SET seq=seq+1000');              // numéros à part : rien ne se marche dessus avec ce que le principal n'a pas eu le temps d'envoyer
    noter({ role: 'actif', nonRendu: true, depuis: Date.now() }); lancer('annuaire', C.annuaire, { STATE_DIRECTORY: C.dossier, PORT: String(C.port), NOEUD: C.noeud }); for (let i = 0; i < 60 && !await sante(); i++) await pause(100);
    if (etat.role === 'actif') lancer('connecteur', C.connecteur); dire(`le secours sert le site (${raison})`);
  } finally { bascule = false; }
}
async function dormir() { noter({ role: 'veille' }); vuLe = Date.now(); pannes = 0; await arreter('connecteur'); await arreter('annuaire'); }
async function veiller() {
  for (;;) {
    await pause(D.controle); if (etat.role === 'actif' || Date.now() - vuLe < D.silence || !base()) { pannes = 0; continue; }
    const p = await publiquement(); if (Date.now() - vuLe < D.silence) continue; pannes = p.panne ? pannes + 1 : 0; if (pannes >= 2) await prendre(`principal muet depuis ${Math.round((Date.now() - vuLe) / 1000)} s, Cloudflare répond ${p.panne}`);
  }
}
const lireTout = async (req, max = 256 * MO) => { const l = []; let n = 0; for await (const x of req) { n += x.length; if (n > max) throw new Error('trop gros'); l.push(x); } return Buffer.concat(l); };
const PIECE = /^\/piece\/(\d{1,12}\/[0-9a-f]{32})$/, cheminPiece = (n) => path.join(C.dossier, 'pieces', n);
async function recevoirPiece(flux, nom) { const f = cheminPiece(nom); fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 }); try { await pipeline(flux, fs.createWriteStream(`${f}.relais`, { mode: 0o600 })); fs.renameSync(`${f}.relais`, f); } finally { fs.rmSync(`${f}.relais`, { force: true }); } }
const manque = () => R.pieces(base(), C.dossier).map((x) => x.nom), changements = () => ({ schema: R.schema(base()), e: R.ecart(base(), AVANT) }), resume = () => ({ role: etat.role, nonRendu: etat.nonRendu, pret: !!base(), noeud: C.noeud });
async function repondre(req, res) {
  const a = Buffer.from(String(req.headers.authorization || '')), b = Buffer.from(`Bearer ${C.secret}`), u = req.url, m = req.method, rendre = (o, s = 200) => { const t = zlib.gzipSync(R.enTexte(o), { level: 4 }); res.writeHead(s, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Content-Length': t.length }); res.end(t); };
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { res.writeHead(403); return res.end(); }
  if (m === 'GET' && u === '/etat') return rendre(resume());
  if (m === 'POST' && u === '/battement') { req.resume(); vuLe = Date.now(); pannes = 0; return rendre(resume()); }
  if (m === 'POST' && u === '/ecart') {
    const o = R.depuisTexte(zlib.gunzipSync(await lireTout(req)).toString()); vuLe = Date.now(); if (etat.role === 'actif' || etat.nonRendu) return rendre(resume(), 409); if (!base() || R.schema(base()) !== o.schema) return rendre({ schema: true }, 422);
    const refus = R.appliquer(base(), o.e); if (refus.length) return rendre({ schema: true }, 422); if ([...R.AVEC_FICHIER, 'groupes'].some((n) => o.e[n]?.ote.length)) R.menage(base(), C.dossier, 0); return rendre({ manque: R.AVEC_FICHIER.some((n) => o.e[n]?.mis.length) ? manque() : [] });
  }
  if (m === 'PUT' && u === '/instantane') {
    const n = `${BASE}.recu`; await pipeline(req, zlib.createGunzip(), fs.createWriteStream(n, { mode: 0o600 })); vuLe = Date.now(); if (etat.role === 'actif' || etat.nonRendu) { fs.rmSync(n, { force: true }); return rendre(resume(), 409); }
    const t = R.ouvrir(n), bon = t.prepare('PRAGMA integrity_check').get().integrity_check === 'ok'; t.close(); if (!bon) { fs.rmSync(n, { force: true }); return rendre({ message: 'copie abîmée' }, 400); }
    fermer(); for (const x of ['', '-wal', '-shm']) fs.rmSync(BASE + x, { force: true }); fs.renameSync(n, BASE); R.menage(base(), C.dossier, 0); return rendre({ manque: manque() });
  }
  const pi = PIECE.exec(u)?.[1];
  if (pi && m === 'PUT') { if (await placeLibre() < (C.reserveMo ?? 8192) * MO) { req.resume(); return rendre({ message: 'plus de place' }, 507); } await recevoirPiece(req, pi); return rendre({ ok: true }); }
  if (pi && m === 'GET') { const f = cheminPiece(pi); if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'Content-Length': fs.statSync(f).size }); return pipeline(fs.createReadStream(f), res); }
  if (m === 'GET' && u === '/changements') return etat.nonRendu ? rendre(changements()) : rendre({ rien: true });
  if (m === 'POST' && u === '/arret') { req.resume(); if (etat.role === 'actif') { await dormir(); dire('le principal revient : le secours se rendort'); } return etat.nonRendu ? rendre(changements()) : rendre({ rien: true }); }
  if (m === 'POST' && u === '/rendu') { req.resume(); vuLe = Date.now(); noter({ nonRendu: false }); return rendre(resume()); }
  if (m === 'POST' && u === '/relais') { req.resume(); await prendre('demandé par le principal'); return rendre(resume()); }
  res.writeHead(404); res.end();
}
function secours() {
  noter(etat.role === 'actif' ? { role: 'veille', nonRendu: true } : {});     // redémarré pendant qu'il servait : reprendra la main s'il le faut, sans rien oublier
  http.createServer({ requestTimeout: 600000 }, (req, res) => repondre(req, res).catch((e) => { dire(`demande ${req.method} ${req.url} : ${e.message}`); if (!res.headersSent) res.writeHead(500); res.end(); })).listen(C.portRelais, '127.0.0.1', () => dire(`secours en veille, copie ${base() ? 'présente' : 'attendue'}`)); veiller();
}

// ==================================================================== principal : sert, copie, se retire, fusionne
async function pair(m, u, corps, delai = 8000) {
  try { const r = await fetch(`http://127.0.0.1:${C.portPair}${u}`, { method: m, headers: { Authorization: `Bearer ${C.secret}` }, body: corps, ...(corps && corps.pipe ? { duplex: 'half' } : {}), signal: AbortSignal.timeout(delai) }); return { s: r.status, o: R.depuisTexte(await r.text() || '{}') }; } catch { return null; }
}
const serre = (o) => zlib.gzipSync(R.enTexte(o), { level: 6 }); let version = -1, aEnvoyer = new Set(), refusees = 0, sync = false;
async function instantane() {
  R.copier(base(), `${AVANT}.envoi`); const r = await pair('PUT', '/instantane', zlib.gzipSync(fs.readFileSync(`${AVANT}.envoi`), { level: 6 }), 300000);
  if (r?.s === 200) { for (const x of ['-wal', '-shm']) fs.rmSync(AVANT + x, { force: true }); fs.renameSync(`${AVANT}.envoi`, AVANT); r.o.manque.forEach((x) => aEnvoyer.add(x)); sync = true; dire(`copie complète envoyée au secours, ${r.o.manque.length} fichiers à suivre`); return true; } fs.rmSync(`${AVANT}.envoi`, { force: true }); return false;
}
/** Envoie ce qui a changé depuis la dernière copie confirmée. La base ne change pas : une seule lecture très courte, et rien du tout au repos. */
async function pousser() {
  const v = base().prepare('PRAGMA data_version').get().data_version; if (v === version && sync) return; if (!fs.existsSync(AVANT) || !sync) { if (await instantane()) version = v; return; }
  const a = R.ouvrir(AVANT), meme = R.schema(a) === R.schema(base()); a.close(); if (!meme) { sync = false; return; } const e = R.ecart(base(), AVANT); if (!Object.keys(e).length) { version = v; return; }
  const r = await pair('POST', '/ecart', serre({ schema: R.schema(base()), e }), 60000); if (r?.s === 422) { sync = false; return; } if (r?.s !== 200) return;
  const c = R.ouvrir(AVANT); try { if (R.appliquer(c, e).length) sync = false; } finally { c.close(); } version = v; r.o.manque.forEach((x) => aEnvoyer.add(x));
}
async function pousserPieces() { for (;;) { await pause(400); if (Date.now() < refusees) continue; for (const n of [...aEnvoyer]) { const f = cheminPiece(n); if (!fs.existsSync(f)) { aEnvoyer.delete(n); continue; } const r = await pair('PUT', `/piece/${n}`, fs.createReadStream(f), 300000); if (r?.s === 200) aEnvoyer.delete(n); else { refusees = Date.now() + (r?.s === 507 ? 3600000 : 5000); break; } await pause(150); } } }
async function tirerPieces() { for (const { nom } of R.pieces(base(), C.dossier)) try { const r = await fetch(`http://127.0.0.1:${C.portPair}/piece/${nom}`, { headers: { Authorization: `Bearer ${C.secret}` }, signal: AbortSignal.timeout(300000) }); if (r.ok) await recevoirPiece(r.body, nom); } catch (e) { dire(`fichier ${nom} : ${e.message}`); } }

async function servir(raison) { if (!connecte()) { lancer('connecteur', C.connecteur); dire(`le principal sert le site (${raison})`); } noter({ role: 'actif' }); version = -1; }
/** Le secours a servi : on prend ce qu'il a reçu, on l'arrête, on prend le reste, et on rouvre. */
async function reprendre() {
  await arreter('connecteur'); noter({ role: 'retour' }); dire('le secours a pris la main : fusion en préparation');
  for (let debut = Date.now(), perdu = 0; Date.now() - debut < D.stable;) { const r = await pair('GET', '/etat'); if (!r || !await sante()) { perdu ||= Date.now(); debut = Date.now(); if (Date.now() - perdu > D.seul) return false; } else { perdu = 0; if (r.o.role !== 'actif') break; } await pause(1000); }      // le secours sert bien : on n'attend que d'être sûr du retour
  const d = path.join(C.dossier, 'sauvegardes'); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); R.copier(base(), path.join(d, `avant-fusion-${new Date().toISOString().replace(/[:.]/g, '-')}.db`)); const vieilles = fs.readdirSync(d).filter((x) => x.startsWith('avant-fusion-')).sort(); vieilles.slice(0, -6).forEach((x) => fs.rmSync(path.join(d, x)));
  const poser = async (r) => { if (r?.s !== 200) return false; if (!r.o.rien) { const refus = R.appliquer(base(), r.o.e); if (refus.length) fs.appendFileSync(path.join(d, 'fusion-a-revoir.jsonl'), refus.map((x) => R.enTexte({ quand: new Date().toISOString(), ...x })).join('\n') + '\n', { mode: 0o600 }); } await tirerPieces(); return true; };
  if (!await poser(await pair('GET', '/changements', undefined, 120000))) return false; const t = Date.now(); if (!await poser(await pair('POST', '/arret', undefined, 120000))) return false;
  await servir(`fusion faite, ${Date.now() - t} ms d’arrêt avant de rouvrir`); for (const fin = Date.now() + D.arrivee; Date.now() < fin && (await publiquement()).noeud !== C.noeud;) await pause(500);
  if ((await pair('POST', '/rendu'))?.s !== 200) return false; sync = false; return true;
}
async function decider(seulDes = Date.now()) {
  for (;;) {
    const r = await pair('GET', '/etat'); if (r?.s === 200) { if (r.o.role !== 'actif' && !r.o.nonRendu) { if (await sante()) return servir('secours en veille'); } else if (await reprendre()) return; }
    else { const p = await publiquement(); if (p.ok && p.noeud !== C.noeud) seulDes = Date.now(); else if (p.horsligne && !await internet()) seulDes = Date.now(); else if (Date.now() - seulDes > D.seul && await sante()) return servir('secours injoignable'); } await pause(1000);
  }
}
async function principal() {
  if (C.lien) lancer('lien', C.lien); pousserPieces(); process.on('SIGTERM', async () => { await arreter('connecteur'); if (C.passer !== false) { try { if (sync) await pousser(); } catch { /* la fusion du retour s'en chargera */ } await pair('POST', '/relais', undefined, 4000); } process.exit(0); });
  await decider(); let bat = 0, coupe = 0, malade = 0, tic = Date.now(), dernier = 0;
  for (;;) {
    await pause(D.change); const t = Date.now(), saut = t - tic > D.saut; tic = t; let retrait = '';
    if (saut) retrait = 'machine figée un moment';                          // réveillé trop tard : le secours sert peut-être déjà
    else if (t - dernier > D.battement) {
      dernier = t; const r = await pair('POST', '/battement'), bon = await sante(); if (r?.s === 200) { coupe = 0; bat = Date.now(); if (r.o.role === 'actif' || r.o.nonRendu) retrait = 'le secours sert déjà'; } else if (!coupe) coupe = t;
      malade = bon ? 0 : malade || t; if (malade && t - malade > D.silence) { malade = 0; if (r?.s === 200) { await arreter('connecteur'); await pair('POST', '/relais', undefined, 15000); } retrait = 'annuaire muet ici'; }
      if (coupe && t - coupe > D.silence * .6) { const p = await publiquement(); if (p.horsligne && !await internet()) retrait = 'plus d’internet ici'; else if (p.ok && p.noeud !== C.noeud) retrait = 'le secours sert déjà'; }
    }
    if (retrait) { dire(`retrait : ${retrait}`); await arreter('connecteur'); await decider(); tic = Date.now(); coupe = malade = 0; continue; }
    if (bat && !coupe) try { await pousser(); } catch (e) { dire(`copie : ${e.message}`); if (/malformed|not a database|no such/.test(e.message)) { fs.rmSync(AVANT, { force: true }); sync = false; } } tic = Date.now();
  }
}
if (C.role === 'secours') { secours(); process.on('SIGTERM', async () => { await arreter('connecteur'); await arreter('annuaire'); process.exit(0); }); } else principal();
