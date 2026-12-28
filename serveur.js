'use strict';
// Annuaires de groupe : tout le monde peut créer un groupe ; chacun y enregistre sa fiche (nom, prénom, numéros, e-mails). 2026-12-28
// Sans dépendance : node:http + node:sqlite. Les contacts d'un groupe ne sont lisibles qu'avec son mot de passe ou son invitation.
// Une fiche ne se modifie qu'avec le code personnel créé à l'inscription (gardé sous forme d'empreinte scrypt).
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), zlib = require('node:zlib');
const { DatabaseSync } = require('node:sqlite');

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';      // sans I, L, O, 0, 1 : faciles à confondre
const JOUR = 86400000, PLUSIEURS = 5, PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const sha = (x) => crypto.createHash('sha256').update(String(x)).digest('hex');
const egal = (a, b) => crypto.timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));
const tirer = (n) => Array.from({ length: n }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
const nouveauCode = () => `${tirer(4)}-${tirer(4)}`;
const scrypt = require('node:util').promisify(crypto.scrypt);
const nettoyerCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// ---- vérification d'une fiche --------------------------------------------------
function telephone(v) {
  let t = String(v || '').replace(/[\s.\-()/]/g, '');
  if (t.startsWith('00')) t = '+' + t.slice(2);
  if (/^0[23]\d{8}$/.test(t)) t = '+261' + t.slice(1);
  else if (/^3\d{8}$/.test(t)) t = '+261' + t;
  else if (/^261\d{9}$/.test(t)) t = '+' + t;
  if (t.startsWith('+261')) return /^\+261[23]\d{8}$/.test(t) ? t : null;
  return /^\+[1-9]\d{7,14}$/.test(t) ? t : null;
}
function afficherTelephone(t) {
  const m = /^\+261(\d\d)(\d\d)(\d{3})(\d\d)$/.exec(t);
  return m ? `0${m[1]} ${m[2]} ${m[3]} ${m[4]}` : t;
}
const net = (v, max) => String(v ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, max + 1);
const adresseMail = (v) => { const e = net(v, 120).toLowerCase(); return e.length <= 120 && /^[^\s@<>"',;:]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(e) ? e : null; };
function verifier(corps) {
  const lettres = /^[\p{L}\p{M}][\p{L}\p{M}'’. -]*$/u, erreurs = {};
  const f = { nom: net(corps.nom, 60).toLocaleUpperCase('fr'), prenom: net(corps.prenom, 80) };
  if (!f.nom) erreurs.nom = 'Écrivez votre nom.';
  else if (f.nom.length > 60 || !lettres.test(f.nom)) erreurs.nom = 'Le nom ne peut contenir que des lettres.';
  if (!f.prenom) erreurs.prenom = 'Écrivez votre prénom.';
  else if (f.prenom.length > 80 || !lettres.test(f.prenom)) erreurs.prenom = 'Le prénom ne peut contenir que des lettres.';
  // plusieurs valeurs possibles : les lignes vides sont ignorées, la première est obligatoire
  const liste = (cle, lire, vide, faux) => {
    const l = (Array.isArray(corps[cle]) ? corps[cle] : []).slice(0, PLUSIEURS), out = [];
    l.forEach((v, i) => { if (!net(v, 120)) return; const x = lire(v); if (!x) erreurs[`${cle}.${i}`] = faux; else if (!out.includes(x)) out.push(x); });
    if (!l.some((v) => net(v, 120))) erreurs[`${cle}.0`] = vide;
    f[cle] = out;
  };
  liste('telephones', telephone, 'Écrivez votre numéro.', 'Numéro incomplet. Exemple : 034 12 345 67.');
  liste('emails', adresseMail, 'Écrivez votre adresse e-mail.', 'Adresse incomplète. Exemple : nom@gmail.com.');
  return { f, erreurs: Object.keys(erreurs).length ? erreurs : null };
}

// ---- code personnel --------------------------------------------------------------
function refuserCode(code, f) {
  const c = String(code ?? ''), n = c.toLowerCase();
  if (!c) return 'Créez votre code personnel.';
  if (c.length < 6) return 'Il faut au moins 6 caractères.';
  if (c.length > 60) return 'Ce code est trop long.';
  const suite = '01234567890123456789', envers = '98765432109876543210';
  if (new Set(n).size < 3 || suite.includes(n) || envers.includes(n) || ['azerty', 'qwerty', 'azertyuiop', 'motdepasse', 'password'].includes(n)) return 'Ce code est trop facile à deviner.';
  if (telephone(c) && f.telephones.includes(telephone(c)) || f.emails.includes(n)) return 'Votre numéro ou votre e-mail est visible par tous : choisissez autre chose.';
  return null;
}
// scrypt N=2^14 r=8 p=5 (recommandation OWASP) ; deux calculs à la fois, pour que des essais en masse ne bloquent pas le site
const LENT = { N: 16384, r: 8, p: 5 }, attente = []; let calculs = 0;
async function calculer(code, sel, o) {
  if (calculs >= 2) { if (attente.length >= 40) throw Object.assign(new Error('occupé'), { occupe: true }); await new Promise((ok) => attente.push(ok)); }
  calculs++;
  try { return await scrypt(code.normalize('NFC'), sel, 32, o); } finally { calculs--; attente.shift()?.(); }
}
async function empreinte(code) { const sel = crypto.randomBytes(16); return `s2:${sel.toString('hex')}:${(await calculer(String(code), sel, LENT)).toString('hex')}`; }
async function bonCode(code, e) {
  const l = String(e || '').split(':'), neuf = l[0] === 's2', [sel, h] = neuf ? l.slice(1) : l;
  if (!h || typeof code !== 'string' || code.length > 80) return false;
  return crypto.timingSafeEqual(await calculer(code, Buffer.from(sel, 'hex'), neuf ? LENT : {}), Buffer.from(h, 'hex'));
}
const LEURRE = `s2:${'00'.repeat(16)}:${'00'.repeat(32)}`;       // même temps de réponse quand le groupe n'existe pas

// ---- groupe --------------------------------------------------------------------------
const sansAccent = (t) => String(t).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const cleNom = (t) => sansAccent(t).replace(/[^\p{L}\p{N}]/gu, '');              // « Master 2 M.S.I » = « master 2 msi »
const slugDe = (t) => sansAccent(t).replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '') || `groupe-${tirer(5).toLowerCase()}`;
// Mot de passe de groupe : majuscules, espaces, tirets et points ne comptent pas (plus simple au téléphone)
const lisserMdp = (c) => String(c ?? '').normalize('NFKC').toLowerCase().replace(/[\s_.-]/g, '');
function mdpFaible(c, autres = []) {
  const n = lisserMdp(c);
  if (!n) return 'Écrivez un mot de passe.';
  if (String(c).length > 60) return 'Ce mot de passe est trop long.';
  if (n.length < 8) return 'Il faut au moins 8 lettres ou chiffres.';
  if (new Set(n).size < 4 || '012345678901234567890'.includes(n) || '9876543210987654321'.includes(n) || /^(azertyui|qwertyui|motdepasse|password)/.test(n)) return 'Ce mot de passe est trop facile à deviner.';
  if (autres.some((a) => a && lisserMdp(a) === n)) return 'Choisissez un mot de passe différent.';
  return null;
}
function verifierGroupe(corps) {
  const forme = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} '’.,&()+°/-]*$/u, erreurs = {}, g = { nom: net(corps.nom, 60), detail: net(corps.detail, 80) };
  if (!g.nom) erreurs.nom = 'Écrivez le nom du groupe.';
  else if (g.nom.length > 60 || cleNom(g.nom).length < 3) erreurs.nom = 'Il faut entre 3 et 60 caractères.';
  else if (!forme.test(g.nom)) erreurs.nom = 'Utilisez seulement des lettres, des chiffres et des espaces.';
  if (g.detail && (g.detail.length > 80 || !forme.test(g.detail))) erreurs.detail = 'Utilisez seulement des lettres, des chiffres et des espaces (80 au plus).';
  return { g, erreurs };
}

// ---- limites par adresse internet ----------------------------------------------
function limiteur(max, duree) {
  const m = new Map();
  setInterval(() => { const n = Date.now(); for (const [k, v] of m) if (v.fin < n) m.delete(k); }, 60000).unref();
  return { bloque: (k) => { const v = m.get(k); return !!v && v.fin > Date.now() && v.n >= max; },
    noter: (k) => { const v = m.get(k); if (!v || v.fin < Date.now()) m.set(k, { n: 1, fin: Date.now() + duree }); else v.n++; } };
}

function creer({ dossier, essai = false }) {
  fs.mkdirSync(dossier, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path.join(dossier, 'annuaire.db'));
  db.exec('PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS reglages (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL);');
  const lireReg = db.prepare('SELECT valeur FROM reglages WHERE cle=?'), poserReg = db.prepare('INSERT INTO reglages VALUES (?,?) ON CONFLICT(cle) DO UPDATE SET valeur=excluded.valeur');
  const reg = (c) => lireReg.get(c)?.valeur;
  function transaction(faire) { db.exec('BEGIN IMMEDIATE'); try { const r = faire(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } }
  if (!reg('secret')) poserReg.run('secret', crypto.randomBytes(32).toString('hex'));
  transaction(() => {
    db.exec(`CREATE TABLE IF NOT EXISTS groupes (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, nom TEXT NOT NULL, cle TEXT NOT NULL UNIQUE,
        detail TEXT NOT NULL DEFAULT '', mot TEXT NOT NULL, gestion TEXT NOT NULL, cree INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS fiches (id INTEGER PRIMARY KEY AUTOINCREMENT, groupe INTEGER NOT NULL REFERENCES groupes(id) ON DELETE CASCADE, nom TEXT NOT NULL, prenom TEXT NOT NULL,
        code TEXT NOT NULL, marque TEXT NOT NULL, cree INTEGER NOT NULL, modifie INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS coord (fiche INTEGER NOT NULL REFERENCES fiches(id) ON DELETE CASCADE, groupe INTEGER NOT NULL, genre TEXT NOT NULL CHECK (genre IN ('t','e')),
        rang INTEGER NOT NULL, valeur TEXT NOT NULL, PRIMARY KEY (fiche, genre, rang), UNIQUE (groupe, genre, valeur));
      CREATE INDEX IF NOT EXISTS fiches_groupe ON fiches (groupe);`);
    // administrateurs du site (/admin) ; le premier compte était rangé dans les réglages
    db.exec('CREATE TABLE IF NOT EXISTS admins (id INTEGER PRIMARY KEY AUTOINCREMENT, identifiant TEXT NOT NULL UNIQUE, mot TEXT NOT NULL, cree INTEGER NOT NULL)');
    if (reg('site')) { db.prepare('INSERT OR IGNORE INTO admins (identifiant,mot,cree) VALUES (?,?,?)').run(reg('siteNom'), reg('site'), Date.now()); db.exec("DELETE FROM reglages WHERE cle IN ('site','siteNom')"); }
    // gestionnaires nommés, et fiches d'une même personne dans plusieurs groupes (même « lien »)
    const colonnes = db.prepare('PRAGMA table_info(fiches)').all().map((c) => c.name);
    if (!colonnes.includes('gestionnaire')) db.exec('ALTER TABLE fiches ADD COLUMN gestionnaire INTEGER NOT NULL DEFAULT 0');
    if (!colonnes.includes('lien')) db.exec('ALTER TABLE fiches ADD COLUMN lien TEXT');
    db.exec('CREATE INDEX IF NOT EXISTS fiches_lien ON fiches (lien); CREATE INDEX IF NOT EXISTS coord_valeur ON coord (genre, valeur)');
  });
  const CARNET = essai ? 'carnet' : '__Host-carnet';
  const signer = (t) => crypto.createHmac('sha256', reg('secret')).update(t).digest('base64url');
  const parSlug = db.prepare('SELECT * FROM groupes WHERE slug=?'), parNom = db.prepare('SELECT * FROM groupes WHERE cle=?'), parId = db.prepare('SELECT * FROM fiches WHERE id=? AND groupe=?');
  const principal = () => db.prepare('SELECT * FROM groupes WHERE id=?').get(Number(reg('principal') || 0));
  // Administrateur du site (/admin) : session de 8 heures, fermée dès que son mot de passe change
  const ADMIN = essai ? 'admin' : '__Host-admin', marqueSite = (a) => sha(`site${a.id}${a.mot}`).slice(0, 16);
  const parAdmin = db.prepare('SELECT * FROM admins WHERE id=?'), parIdentifiant = db.prepare('SELECT * FROM admins WHERE identifiant=?');
  const badgeSite = (a) => { const t = Buffer.from(JSON.stringify({ a: Number(a.id), k: marqueSite(a), e: Date.now() + 8 * 3600000 })).toString('base64url'); return cookie(ADMIN, `${t}.${signer(`site:${t}`)}`, 1 / 3, true); };
  /** L'administrateur connecté, ou null. */
  function estSite(req) {
    const [t, s] = String(cookies(req)[ADMIN] || '').split('.');
    if (!t || !s || !egal(s, signer(`site:${t}`))) return null;
    try { const o = JSON.parse(Buffer.from(t, 'base64url')), a = o.a && o.e > Date.now() ? parAdmin.get(o.a) : null; return a && o.k === marqueSite(a) ? a : null; } catch { return null; }
  }
  const marqueNeuve = () => crypto.randomBytes(12).toString('hex');
  const marque = (g, r) => sha(r === 'a' ? `a${g.id}${g.gestion}` : `m${g.id}${g.mot}`).slice(0, 16);        // change avec le mot de passe
  const cleInvitation = (g) => signer(`invitation:${g.id}:${g.mot}`).slice(0, 24);                            // un nouveau mot de passe annule l'ancienne invitation
  const bonGestion = async (c, e) => (e.startsWith('sha:') ? e.length > 4 && egal(sha(nettoyerCode(c)), e.slice(4)) : bonCode(lisserMdp(c), e));

  // Carnet de l'appareil : un seul cookie signé, avec les groupes ouverts. { idGroupe: { r: rôle, k: marque, e: fin, f: fiche, m: marque de la fiche, x: fin } }
  function lireCarnet(req) {
    const [t, s] = String(cookies(req)[CARNET] || '').split('.');
    if (!t || !s || !egal(s, signer(t))) return {};
    try { return JSON.parse(Buffer.from(t, 'base64url')); } catch { return {}; }
  }
  function poserCarnet(c) {
    const l = Object.entries(c).filter(([, v]) => (v.e || 0) > Date.now() || (v.x || 0) > Date.now()).sort((a, b) => Math.max(b[1].e || 0, b[1].x || 0) - Math.max(a[1].e || 0, a[1].x || 0)).slice(0, 20);
    if (!l.length) return cookie(CARNET, '', 0);
    const t = Buffer.from(JSON.stringify(Object.fromEntries(l))).toString('base64url'); return cookie(CARNET, `${t}.${signer(t)}`, 400);
  }
  function qui(g, carnet) {
    const c = carnet[g.id] || {}, r = c.r && c.e > Date.now() && c.k === marque(g, c.r) ? c.r : null, p = c.f && c.x > Date.now() ? parId.get(c.f, g.id) : undefined, fiche = p && p.marque === c.m ? p : undefined;
    // gestionnaire nommé : son rôle s'ouvre avec son code personnel, pour 7 jours, et tombe dès qu'on le lui retire ou que son code change
    const nomme = !!fiche?.gestionnaire, ouvert = nomme && c.n > Date.now();
    return { fiche, admin: r === 'a' || ouvert, createur: r === 'a', nomme, acces: !!r || !!fiche };
  }
  const avecRole = (carnet, g, r) => ({ ...carnet, [g.id]: { ...carnet[g.id], r, k: marque(g, r), e: Date.now() + (r === 'a' ? 7 : 120) * JOUR } });
  const avecFiche = (carnet, g, p) => ({ ...carnet, [g.id]: { ...carnet[g.id], f: p ? Number(p.id) : undefined, m: p?.marque, x: p ? Date.now() + 400 * JOUR : 0, n: 0 } });
  const avecGestion = (carnet, g) => ({ ...carnet, [g.id]: { ...carnet[g.id], n: Date.now() + 7 * JOUR } });
  /** Les autres fiches de la même personne : même lien ET même empreinte de code (un code redonné par un gestionnaire coupe ce lien). */
  const autresFiches = (p) => (p.lien ? db.prepare('SELECT * FROM fiches WHERE lien=? AND code=? AND id<>?').all(p.lien, p.code, p.id) : []);

  const echecs = limiteur(10, 15 * 60000), echecsGroupe = limiteur(300, 3600000), ajouts = limiteur(60, 3600000), creations = limiteur(10, JOUR), noms = limiteur(60, 3600000), debit = limiteur(300, 60000);
  const echecsPerso = limiteur(8, 15 * 60000), echecsFiche = limiteur(40, 3600000), echecsSite = limiteur(5, 15 * 60000), echecsSiteTous = limiteur(60, 3600000);

  // ---- fichiers de la page ------------------------------------------------------
  const fichiers = {};
  for (const n of fs.readdirSync(PUBLIC)) fichiers['/' + n] = { corps: fs.readFileSync(path.join(PUBLIC, n)), type: TYPES[path.extname(n)] || 'application/octet-stream' };
  const version = sha(Object.values(fichiers).map((f) => sha(f.corps)).join()).slice(0, 10);
  const avecVersion = (f) => { f.corps = Buffer.from(f.corps.toString('utf8').replaceAll('{{v}}', version)); };
  const theme = fichiers['/theme.js'].corps.toString('utf8').trim(), page = fichiers['/index.html']; delete fichiers['/theme.js'];
  page.corps = Buffer.from(page.corps.toString('utf8').replace('{{theme}}', () => theme));
  avecVersion(page); avecVersion(fichiers['/style.css']);

  delete fichiers['/index.html'];
  const modele = page.corps.toString('utf8').split(/\{\{(\w+)\}\}/);         // texte, nom, texte, nom…
  const html = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  /** Page selon l'adresse et la connexion : titre et données déjà en place. */
  function composer(chemin, req) {
    const carnet = lireCarnet(req), slug = /^\/g\/([a-z0-9-]{1,60})/.exec(chemin)?.[1], v = { titre: 'Annuaires de groupe', chapo: 'Les numéros et les e-mails de votre groupe, au même endroit.', page: 'accueil', h_patience: ' hidden', h_connexion: '', h_accueil: '' };
    let depart;
    if (/^\/admin/.test(chemin)) { const a = estSite(req); depart = a ? listeSite(a) : { acces: false }; Object.assign(v, { titre: 'Administration', chapo: 'Réservée à l’administrateur du site.', page: 'admin', h_patience: '', h_connexion: ' hidden', h_accueil: ' hidden' }); }
    else if (slug) {
      const g = parSlug.get(slug); depart = g ? etat(g, voirGroupe(g, carnet, estSite(req))) : { acces: false }; v.page = 'groupe'; v.h_accueil = ' hidden';
      if (depart.acces) Object.assign(v, { titre: g.nom, chapo: g.detail || 'Annuaire privé du groupe', h_patience: '', h_connexion: ' hidden' });
    } else depart = listeAccueil(carnet);
    v.depart = JSON.stringify(depart).replace(/</g, '\\u003c');
    return Buffer.from(modele.map((x, i) => (i % 2 ? (x === 'depart' ? v.depart : html(v[x])) : x)).join(''));
  }
  for (const f of Object.values(fichiers)) {
    f.etag = `"${sha(f.corps).slice(0, 20)}"`;
    if (!/font|octet/.test(f.type)) { f.br = zlib.brotliCompressSync(f.corps, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }); f.gzip = zlib.gzipSync(f.corps, { level: 9 }); }
  }

  const entetes = {
    'X-Robots-Tag': 'noindex, nofollow, noarchive', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
    'Strict-Transport-Security': 'max-age=31536000', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin', 'X-Permitted-Cross-Domain-Policies': 'none',
    'Content-Security-Policy': "default-src 'none'; script-src 'self' 'sha256-" + crypto.createHash('sha256').update(theme).digest('base64') + "'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; require-trusted-types-for 'script'; trusted-types 'none'",
  };
  const cookies = (req) => Object.fromEntries(String(req.headers.cookie || '').split(/;\s*/).map((c) => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)]; }));
  const cookie = (n, v, jours, strict) => `${n}=${v}; Path=/; HttpOnly; SameSite=${strict ? 'Strict' : 'Lax'}; Max-Age=${Math.round(jours * 86400)}${essai ? '' : '; Secure'}`;
  const adresse = (req) => String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '-');

  class Refus extends Error { constructor(statut, message, plus) { super(message); this.statut = statut; this.plus = plus; } }
  function lireCorps(req) {
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw new Refus(415, 'Demande refusée.');
    let h; try { h = new URL(req.headers.origin).host; } catch { h = ''; }
    if (h !== req.headers.host) throw new Refus(403, 'Demande refusée.');
    return new Promise((ok, non) => {
      let t = ''; req.setEncoding('utf8');
      req.on('data', (d) => { t += d; if (t.length > 4096) { non(new Refus(413, 'Demande trop longue.')); req.destroy(); } });
      req.on('end', () => { try { const o = JSON.parse(t || '{}'); ok(o && typeof o === 'object' ? o : {}); } catch { non(new Refus(400, 'Demande illisible.')); } });
      req.on('error', non);
    });
  }
  function doublons(g, f, id) {
    const e = {}, pris = db.prepare('SELECT 1 FROM coord WHERE groupe=? AND genre=? AND valeur=? AND fiche<>?');
    f.telephones.forEach((v, i) => { if (pris.get(g.id, 't', v, id)) e[`telephones.${i}`] = 'Ce numéro est déjà dans une autre fiche.'; });
    f.emails.forEach((v, i) => { if (pris.get(g.id, 'e', v, id)) e[`emails.${i}`] = 'Cette adresse est déjà dans une autre fiche.'; });
    return e;
  }
  function refuserDoublon(g, f, id) {
    const e = doublons(g, f, id);
    if (Object.keys(e).length) throw new Refus(409, id ? 'Vérifiez les champs indiqués.' : 'Si c’est votre fiche, choisissez « J’ai déjà une fiche ».', { erreurs: e });
  }
  function poserValeurs(g, id, f) {
    db.prepare('DELETE FROM coord WHERE fiche=?').run(id);
    const p = db.prepare('INSERT INTO coord (fiche,groupe,genre,rang,valeur) VALUES (?,?,?,?,?)');
    f.telephones.forEach((v, i) => p.run(id, g.id, 't', i, v)); f.emails.forEach((v, i) => p.run(id, g.id, 'e', i, v));
  }
  const collator = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });
  const combien = (g) => db.prepare('SELECT COUNT(*) n FROM fiches WHERE groupe=?').get(g.id).n;
  function toutes(g) {
    const p = new Map(db.prepare('SELECT id, nom, prenom, gestionnaire FROM fiches WHERE groupe=?').all(g.id).map((x) => [x.id, { id: x.id, nom: x.nom, prenom: x.prenom, telephones: [], emails: [], ...(x.gestionnaire ? { gestionnaire: true } : {}) }]));
    for (const j of db.prepare('SELECT * FROM coord WHERE groupe=? ORDER BY rang').all(g.id)) if (j.genre === 't') p.get(j.fiche)?.telephones.push({ numero: j.valeur, affiche: afficherTelephone(j.valeur) }); else p.get(j.fiche)?.emails.push(j.valeur);
    return [...p.values()].sort((a, b) => collator.compare(a.nom, b.nom) || collator.compare(a.prenom, b.prenom));
  }
  /** Ce qu'une page reçoit : rien du tout sans accès, pas même l'existence du groupe. */
  /** Une fiche déjà ouverte sur cet appareil dans un autre groupe, à proposer ici. */
  function ficheAilleurs(g, carnet) {
    for (const id of Object.keys(carnet)) { const g2 = Number(id) !== g.id && db.prepare('SELECT * FROM groupes WHERE id=?').get(Number(id)), f = g2 && qui(g2, carnet).fiche; if (f) return { groupe: g2.nom, identifiant: afficherTelephone(db.prepare("SELECT valeur FROM coord WHERE fiche=? AND genre='t' ORDER BY rang").get(f.id).valeur) }; }
    return null;
  }
  const voirGroupe = (g, carnet, site) => { const q = qui(g, carnet); if (!q.fiche && q.acces) q.ailleurs = ficheAilleurs(g, carnet); return site ? { ...q, acces: true, admin: true, site: true } : q; };
  const listeSite = (a) => ({ moi: { id: a.id, identifiant: a.identifiant }, admins: db.prepare('SELECT id, identifiant FROM admins ORDER BY identifiant').all(), groupes: db.prepare('SELECT g.*, COUNT(f.id) n, MAX(f.modifie) vu FROM groupes g LEFT JOIN fiches f ON f.groupe=g.id GROUP BY g.id').all().map((g) => ({ slug: g.slug, nom: g.nom, detail: g.detail, personnes: g.n, cree: g.cree, vu: g.vu })).sort((a, b) => collator.compare(a.nom, b.nom)) });
  function listeAccueil(carnet) {
    const l = Object.keys(carnet).map((id) => db.prepare('SELECT * FROM groupes WHERE id=?').get(Number(id))).filter(Boolean).map((g) => ({ g, q: qui(g, carnet) })).filter((x) => x.q.acces);
    return { groupes: l.map(({ g, q }) => ({ slug: g.slug, nom: g.nom, detail: g.detail, personnes: combien(g), gestion: q.admin, inscrit: !!q.fiche })).sort((a, b) => collator.compare(a.nom, b.nom)) };
  }
  function etat(g, q) {
    if (!q.acces) return { acces: false };
    return { acces: true, groupe: { slug: g.slug, nom: g.nom, detail: g.detail }, admin: q.admin, ...(q.site ? { site: true } : {}), ...(q.createur ? { createur: true } : {}), ...(q.nomme ? { nomme: true } : {}),
      moi: q.fiche?.id ?? null, ...(q.fiche && autresFiches(q.fiche).length ? { ailleurs: autresFiches(q.fiche).length } : {}), ...(!q.fiche && q.ailleurs ? { reprise: q.ailleurs } : {}), contacts: toutes(g), invitation: cleInvitation(g) };
  }
  function nouvelleErreurNom(g, id = 0) { const x = parNom.get(cleNom(g.nom)); return x && x.id !== id ? 'Un groupe porte déjà ce nom. Ajoutez une précision, par exemple l’année.' : null; }
  function supprimerGroupe(g) { db.prepare('DELETE FROM groupes WHERE id=?').run(g.id); }
  /** Vérifie le code personnel d'une fiche, avec blocage après plusieurs erreurs. */
  async function exigerCode(p, code, ip, champ) {
    const k = `${ip}|${p?.id ?? '-'}`, tous = `f${p?.id ?? '-'}`;
    if (echecsPerso.bloque(k) || (p && echecsFiche.bloque(tous))) throw new Refus(429, 'Trop d’essais. Réessayez dans 15 minutes.');
    if (!code) throw new Refus(422, 'Écrivez votre code personnel.', { erreurs: { [champ]: 'Écrivez votre code personnel.' } });
    if (p && await bonCode(code, p.code)) return;
    echecsPerso.noter(k); if (p) echecsFiche.noter(tous);
    throw new Refus(403, 'Code oublié ? Demandez-en un nouveau à la personne qui gère l’annuaire.', { erreurs: { [champ]: p ? 'Ce code personnel n’est pas le bon.' : 'Aucune fiche ne correspond.' } });
  }

  function csv(res, nom, groupes, avecGroupe = false) {
    const cel = (v) => `"${(/^[=+\-@\t]/.test(v) ? `(${v})` : v).replace(/"/g, '""')}"`;     // jamais lu comme une formule par le tableur
    const t = groupes.flatMap((g) => toutes(g).map((f) => ({ g, ...f }))), nt = Math.max(1, ...t.map((f) => f.telephones.length)), ne = Math.max(1, ...t.map((f) => f.emails.length));
    const col = (titre, n) => Array.from({ length: n }, (_, i) => (n > 1 ? `${titre} ${i + 1}` : titre));
    const lignes = [[...(avecGroupe ? ['Groupe'] : []), 'Nom', 'Prénom', ...col('Téléphone', nt), ...col('E-mail', ne)],
      ...t.map((f) => [...(avecGroupe ? [f.g.nom] : []), f.nom, f.prenom, ...col('', nt).map((_, i) => f.telephones[i]?.affiche || ''), ...col('', ne).map((_, i) => f.emails[i] || '')])];
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${nom}.csv"` });
    res.end('\ufeff' + lignes.map((l) => l.map(cel).join(';')).join('\r\n') + '\r\n');
  }

  async function api(req, res, url) {
    const json = (o, statut = 200, plus = {}) => { res.writeHead(statut, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...plus }); res.end(JSON.stringify(o)); };
    const m = req.method, p = url.pathname, ip = adresse(req), carnet = lireCarnet(req);
    if (!['GET', 'POST', 'PUT', 'DELETE'].includes(m)) throw new Refus(405, 'Demande refusée.');
    const corps = m === 'GET' ? {} : await lireCorps(req);

    /** Mot de passe du groupe ou de gestion : renvoie le rôle, bloque après plusieurs erreurs. Même réponse si le groupe n'existe pas. */
    async function verifierEntree(g, mdp, invitation) {
      const k = `${ip}|${g ? g.id : '-'}`, tous = g ? g.id : `-${ip}`;
      if (echecs.bloque(k) || echecsGroupe.bloque(tous)) throw new Refus(429, 'Trop d’essais. Réessayez dans 15 minutes.');
      let r = null;
      if (invitation) r = g && egal(String(invitation), cleInvitation(g)) ? 'm' : null;
      else if (!lisserMdp(mdp)) throw new Refus(422, '', { erreurs: { motdepasse: 'Écrivez le mot de passe.' } });
      else r = await bonCode(lisserMdp(mdp), g ? g.mot : LEURRE) && g ? 'm' : await (g ? bonGestion(mdp, g.gestion) : bonCode('x', LEURRE)) && g ? 'a' : null;
      if (r === 'a' && g.gestion.startsWith('sha:')) { g.gestion = await empreinte(lisserMdp(mdp)); db.prepare('UPDATE groupes SET gestion=? WHERE id=?').run(g.gestion, g.id); }     // ancienne empreinte remplacée
      if (r) return r;
      echecs.noter(k); echecsGroupe.noter(tous);
      throw new Refus(403, invitation ? 'Cette invitation ne marche plus. Demandez-en une nouvelle, ou connectez-vous avec le mot de passe.' : 'Le groupe ou le mot de passe n’est pas le bon.');
    }

    // ---- accueil ------------------------------------------------------------------
    if (m === 'GET' && p === '/api/accueil') return json(listeAccueil(carnet));
    if (m === 'POST' && p === '/api/entrer') {
      const n = net(corps.groupe, 80), ancien = corps.groupe === undefined, g = ancien ? principal() : n ? parSlug.get(n.toLowerCase()) || parNom.get(cleNom(n)) : null;     // sans nom : premiers liens envoyés
      if (!ancien && !n) throw new Refus(422, '', { erreurs: { groupe: 'Écrivez le nom du groupe.', ...(lisserMdp(corps.motdepasse) || corps.invitation ? {} : { motdepasse: 'Écrivez le mot de passe.' }) } });
      const r = await verifierEntree(g, corps.motdepasse, corps.invitation), c = avecRole(carnet, g, r === 'm' && qui(g, carnet).admin ? 'a' : r);
      return json({ slug: g.slug, etat: etat(g, voirGroupe(g, c, estSite(req))) }, 200, { 'Set-Cookie': poserCarnet(c) });
    }
    if (m === 'POST' && (p === '/api/groupes' || p === '/api/groupes/verifier')) {
      if (noms.bloque(ip)) throw new Refus(429, 'Trop d’essais. Réessayez dans une heure.');
      noms.noter(ip);
      const { g, erreurs } = verifierGroupe(corps), e = { ...erreurs }, n = !e.nom && nouvelleErreurNom(g), c = mdpFaible(corps.motdepasse, [g.nom]), a = mdpFaible(corps.gestion, [corps.motdepasse, g.nom]);
      if (n) e.nom = n; if (c) e.motdepasse = c; if (a) e.gestion = a;
      if (p.endsWith('/verifier')) return json({ erreurs: e });
      if (Object.keys(e).length) throw new Refus(422, 'Vérifiez les champs indiqués.', { erreurs: e });
      if (creations.bloque(ip) || db.prepare('SELECT COUNT(*) n FROM groupes').get().n >= 300) throw new Refus(429, 'Trop de groupes créés aujourd’hui. Réessayez demain.');
      const mot = await empreinte(lisserMdp(corps.motdepasse)), gestion = await empreinte(lisserMdp(corps.gestion)); creations.noter(ip);
      const neuf = transaction(() => {
        if (nouvelleErreurNom(g)) throw new Refus(409, '', { erreurs: { nom: nouvelleErreurNom(g) } });
        let slug = slugDe(g.nom); for (let i = 2; parSlug.get(slug); i++) slug = `${slugDe(g.nom).slice(0, 36)}-${i}`;
        db.prepare('INSERT INTO groupes (slug,nom,cle,detail,mot,gestion,cree) VALUES (?,?,?,?,?,?,?)').run(slug, g.nom, cleNom(g.nom), g.detail, mot, gestion, Date.now()); return parSlug.get(slug);
      });
      return json({ groupe: { slug: neuf.slug, nom: neuf.nom, detail: neuf.detail }, invitation: cleInvitation(neuf) }, 201, { 'Set-Cookie': poserCarnet(avecRole(carnet, neuf, 'a')) });
    }

    // ---- administrateur du site ------------------------------------------------------
    const site = estSite(req);
    if (p === '/api/admin' || p.startsWith('/api/admin/')) {
      if (m === 'POST' && p === '/api/admin/entrer') {
        if (echecsSite.bloque(ip) || echecsSiteTous.bloque('*')) throw new Refus(429, 'Trop d’essais. Réessayez dans 15 minutes.');
        const a = parIdentifiant.get(net(corps.identifiant, 60).toLowerCase()), bon = await bonCode(String(corps.motdepasse || ''), a ? a.mot : LEURRE);
        if (!a || !bon) { echecsSite.noter(ip); echecsSiteTous.noter('*'); process.stderr.write('[admin] connexion refusée\n'); throw new Refus(403, 'L’identifiant ou le mot de passe n’est pas le bon.'); }
        return json({ ok: true }, 200, { 'Set-Cookie': badgeSite(a) });
      }
      if (m === 'POST' && p === '/api/admin/sortir') return json({ ok: true }, 200, { 'Set-Cookie': cookie(ADMIN, '', 0, true) });
      if (!site) throw new Refus(401, 'Connectez-vous d’abord.');
      const liste = () => json(listeSite(site));
      if (m === 'GET' && p === '/api/admin') return liste();
      if (m === 'GET' && p === '/api/admin/export.csv') return csv(res, 'tous-les-groupes', db.prepare('SELECT * FROM groupes').all().sort((a, b) => collator.compare(a.nom, b.nom)), true);
      // son propre compte, et les autres administrateurs : toujours avec son mot de passe
      const confirmer = async () => {
        if (echecsSite.bloque(ip)) throw new Refus(429, 'Trop d’essais. Réessayez dans 15 minutes.');
        if (!await bonCode(String(corps.actuel || ''), site.mot)) { echecsSite.noter(ip); throw new Refus(403, '', { erreurs: { actuel: 'Ce mot de passe n’est pas le bon.' } }); }
      };
      const verifierIdentifiant = (id) => { const n = net(corps.identifiant, 40).toLowerCase(), a = parIdentifiant.get(n); return [n, !/^[a-z0-9._-]{3,40}$/.test(n) ? '3 à 40 lettres sans accent ou chiffres.' : a && a.id !== id ? 'Cet identifiant est déjà pris.' : null]; };
      if (m === 'PUT' && p === '/api/admin/compte') {
        const [n, en] = verifierIdentifiant(site.id), change = !!String(corps.nouveau || ''), em = change ? mdpFaible(corps.nouveau, [n]) : null;
        if (en || em) throw new Refus(422, '', { erreurs: { ...(en ? { identifiant: en } : {}), ...(em ? { nouveau: em } : {}) } });
        await confirmer();
        db.prepare('UPDATE admins SET identifiant=?, mot=? WHERE id=?').run(n, change ? await empreinte(String(corps.nouveau)) : site.mot, site.id);
        const a = parAdmin.get(site.id); return json(listeSite(a), 200, { 'Set-Cookie': badgeSite(a) });
      }
      if (m === 'POST' && p === '/api/admin/admins') {
        const [n, en] = verifierIdentifiant(0), em = mdpFaible(corps.motdepasse, [n]);
        if (en || em) throw new Refus(422, '', { erreurs: { ...(en ? { identifiant: en } : {}), ...(em ? { motdepasse: em } : {}) } });
        await confirmer();
        if (db.prepare('SELECT COUNT(*) n FROM admins').get().n >= 20) throw new Refus(422, 'Il y a déjà 20 administrateurs.');
        db.prepare('INSERT INTO admins (identifiant,mot,cree) VALUES (?,?,?)').run(n, await empreinte(String(corps.motdepasse)), Date.now()); return liste();
      }
      const w = /^\/api\/admin\/admins\/(\d{1,9})$/.exec(p);
      if (w && m === 'DELETE') {
        if (Number(w[1]) === site.id) throw new Refus(403, 'Vous ne pouvez pas retirer votre propre compte.');
        db.prepare('DELETE FROM admins WHERE id=?').run(Number(w[1])); return liste();
      }
      const x = /^\/api\/admin\/g\/([a-z0-9-]{1,60})(\/gestion)?$/.exec(p), g = x && parSlug.get(x[1]);
      if (!g) throw new Refus(404, 'Ce groupe n’existe plus.');
      if (m === 'DELETE' && !x[2]) { supprimerGroupe(g); return liste(); }
      if (m === 'POST' && x[2]) { const c = nouveauCode(); db.prepare('UPDATE groupes SET gestion=? WHERE id=?').run(await empreinte(lisserMdp(c)), g.id); return json({ code: c }); }
      throw new Refus(404, 'Introuvable.');
    }

    // ---- un groupe -------------------------------------------------------------------
    const u = /^\/api\/g\/([a-z0-9-]{1,60})(\/.*)?$/.exec(p), g = u && parSlug.get(u[1]), a = u ? u[2] || '' : '';
    const voirComme = (g, c) => voirGroupe(g, c, site), q = g ? voirComme(g, carnet) : { acces: false, admin: false }, exiger = (ok) => { if (!ok) throw new Refus(q.acces ? 403 : 401, q.acces ? 'Cette action est réservée.' : 'Connectez-vous d’abord au groupe.'); };
    if (!u) throw new Refus(404, 'Introuvable.');
    if (!g) { if (m === 'GET' && a === '/etat') return json({ acces: false }); exiger(false); }       // comme un groupe fermé
    const rendre = (carnetNeuf, statut = 200, g1 = g) => json(etat(g1, voirComme(g1, carnetNeuf)), statut, carnetNeuf === carnet ? {} : { 'Set-Cookie': poserCarnet(carnetNeuf) });

    if (m === 'GET' && a === '/etat') return rendre(carnet);
    if (m === 'GET' && a === '/export.csv') { exiger(q.acces); return csv(res, `contacts-${g.slug}`, [g]); }          // tous les membres peuvent garder une copie
    if (m === 'POST' && a === '/sortir') { const c = { ...carnet }; delete c[g.id]; return rendre(c); }

    exiger(q.acces);
    if (m === 'POST' && a === '/fiche') {
      if (q.fiche) throw new Refus(409, 'Vous avez déjà une fiche sur cet appareil.');
      if (ajouts.bloque(ip) || combien(g) >= 300) throw new Refus(429, 'Trop d’inscriptions d’un coup. Réessayez plus tard.');
      const { f, erreurs } = verifier(corps), c = refuserCode(corps.nouveauCode, f);
      if (erreurs || c) throw new Refus(422, 'Vérifiez les champs indiqués.', { erreurs: { ...erreurs, ...(c ? { nouveauCode: c } : {}) } });
      const code = await empreinte(corps.nouveauCode), t = Date.now();
      refuserDoublon(g, f, 0); ajouts.noter(ip);
      const id = transaction(() => {
        const { lastInsertRowid } = db.prepare('INSERT INTO fiches (groupe,nom,prenom,code,marque,cree,modifie,gestionnaire) VALUES (?,?,?,?,?,?,?,?)').run(g.id, f.nom, f.prenom, code, marqueNeuve(), t, t, q.createur ? 1 : 0);
        poserValeurs(g, lastInsertRowid, f); return lastInsertRowid;
      });
      return rendre(avecFiche(carnet, g, parId.get(id, g.id)), 201);
    }
    if (m === 'POST' && a === '/verifier') {                            // formulaire en étapes : mêmes contrôles, rien n'est enregistré
      const { f, erreurs } = verifier(corps), c = refuserCode(corps.nouveauCode, f), d = doublons(g, f, 0);
      return json({ erreurs: { ...d, ...erreurs, ...(c ? { nouveauCode: c } : {}) }, doublon: Object.keys(d).length > 0 });
    }
    if (m === 'POST' && a === '/retrouver') {                           // déjà inscrit : son numéro ou e-mail + son code personnel
      const v = telephone(corps.identifiant), e = adresseMail(corps.identifiant);
      if (!v && !e) throw new Refus(422, '', { erreurs: { identifiant: 'Écrivez un numéro ou une adresse e-mail de votre fiche.' } });
      const j = db.prepare('SELECT fiche FROM coord WHERE groupe=? AND genre=? AND valeur=?').get(g.id, v ? 't' : 'e', v || e), ici = j && parId.get(j.fiche, g.id);
      if (ici) { await exigerCode(ici, corps.codeActuel, ip, 'codeActuel'); return rendre(avecFiche(carnet, g, ici)); }
      // sinon, sa fiche dans un autre groupe : reprise ici, sans rien réécrire. Même réponse, que le numéro existe ailleurs ou non.
      const k = `${ip}|ailleurs`; if (echecsPerso.bloque(k)) throw new Refus(429, 'Trop d’essais. Réessayez dans 15 minutes.');
      if (!corps.codeActuel) throw new Refus(422, '', { erreurs: { codeActuel: 'Écrivez votre code personnel.' } });
      const pistes = db.prepare('SELECT f.* FROM coord c JOIN fiches f ON f.id=c.fiche WHERE c.genre=? AND c.valeur=? ORDER BY f.modifie DESC LIMIT 5').all(v ? 't' : 'e', v || e); let source = null; const vues = new Set();
      for (const p1 of pistes) { if (source || vues.has(p1.code) || echecsFiche.bloque(`f${p1.id}`)) continue; vues.add(p1.code); if (await bonCode(corps.codeActuel, p1.code)) source = p1; else echecsFiche.noter(`f${p1.id}`); }
      if (!pistes.length) await bonCode(String(corps.codeActuel), LEURRE);
      if (!source) { echecsPerso.noter(k); throw new Refus(403, 'Aucune fiche ne correspond à ce numéro et à ce code. Vérifiez les deux, ou ajoutez une nouvelle fiche.'); }
      if (combien(g) >= 300) throw new Refus(429, 'Ce groupe est complet.');
      const vs = (genre) => db.prepare('SELECT valeur FROM coord WHERE fiche=? AND genre=? ORDER BY rang').all(source.id, genre).map((y) => y.valeur), f = { telephones: vs('t'), emails: vs('e') }, d = doublons(g, f, 0);
      if (Object.keys(d).length) throw new Refus(409, 'Un de vos numéros ou e-mails est déjà dans une autre fiche de ce groupe. Voyez avec le gestionnaire.');
      const id = transaction(() => {
        const lien = source.lien || marqueNeuve(), t = Date.now(); if (!source.lien) db.prepare('UPDATE fiches SET lien=? WHERE id=?').run(lien, source.id);
        const { lastInsertRowid } = db.prepare('INSERT INTO fiches (groupe,nom,prenom,code,marque,cree,modifie,gestionnaire,lien) VALUES (?,?,?,?,?,?,?,?,?)').run(g.id, source.nom, source.prenom, source.code, marqueNeuve(), t, t, q.createur ? 1 : 0, lien);
        poserValeurs(g, lastInsertRowid, f); return lastInsertRowid;
      });
      return rendre(avecFiche(carnet, g, parId.get(id, g.id)), 201);
    }
    if (m === 'POST' && a === '/gerer') {                                // gestionnaire nommé : ouvre son rôle avec son code personnel
      if (!q.nomme) throw new Refus(403, 'Cette action est réservée.');
      await exigerCode(q.fiche, corps.codeActuel, ip, 'codeActuel');
      return rendre(avecGestion(carnet, g));
    }

    const x = /^\/fiche\/(\d{1,9})(\/code)?$/.exec(a);
    if (x) {
      const p0 = parId.get(Number(x[1]), g.id), mienne = !!p0 && q.fiche?.id === p0.id;
      if (x[2] && m === 'POST') {                                     // code oublié : la personne qui gère en donne un nouveau
        exiger(q.admin); if (!p0) throw new Refus(404, 'Cette fiche n’existe plus.');
        const neuf = nouveauCode();
        db.prepare('UPDATE fiches SET code=?, marque=? WHERE id=?').run(await empreinte(neuf), marqueNeuve(), p0.id);
        return json({ code: neuf }, 200, mienne ? { 'Set-Cookie': poserCarnet(avecFiche(carnet, g, parId.get(p0.id, g.id))) } : {});
      }
      if (!['PUT', 'DELETE'].includes(m) || (x[2] && m !== 'PUT')) throw new Refus(404, 'Introuvable.');
      if (!p0) throw new Refus(404, 'Cette fiche n’existe plus.');
      // Règle : une fiche ne change qu'avec le code personnel de son propriétaire, ou par le gestionnaire du groupe (et l'administrateur du site).
      if (x[2]) {                                                       // chacun change son propre code, avec l'ancien
        const { f } = verifier({ telephones: toutes(g).find((y) => y.id === p0.id).telephones.map((t) => t.numero), emails: toutes(g).find((y) => y.id === p0.id).emails }), c = refuserCode(corps.nouveauCode, f);
        if (c) throw new Refus(422, '', { erreurs: { nouveauCode: c, ...(corps.codeActuel ? {} : { codeActuel: 'Écrivez votre code personnel.' }) } });
        await exigerCode(p0, corps.codeActuel, ip, 'codeActuel');
        const neuf = await empreinte(corps.nouveauCode), toutesMiennes = [p0, ...autresFiches(p0)];                  // un seul code pour tous ses groupes
        let c1 = carnet; transaction(() => { for (const p1 of toutesMiennes) db.prepare('UPDATE fiches SET code=?, marque=? WHERE id=?').run(neuf, marqueNeuve(), p1.id); });     // ses autres appareils devront redonner le code
        for (const p1 of toutesMiennes) { const e1 = carnet[p1.groupe]; if (e1?.f === Number(p1.id) && e1.m === p1.marque) c1 = avecFiche(c1, { id: p1.groupe }, parId.get(p1.id, p1.groupe)); }
        return rendre(c1);
      }
      if (m === 'DELETE') {
        if (!q.admin) await exigerCode(p0, corps.codeActuel, ip, 'codeActuel');
        db.prepare('DELETE FROM fiches WHERE id=?').run(p0.id);
        if (!mienne) return rendre(carnet);
        // la personne garde l'accès à la liste sur cet appareil : elle reste du groupe
        const c = avecFiche(carnet, g, null); return rendre(q.admin ? c : avecRole(c, g, 'm'));
      }
      const { f, erreurs } = verifier(corps);
      if (erreurs) throw new Refus(422, 'Vérifiez les champs indiqués.', { erreurs });
      if (!q.admin) await exigerCode(p0, corps.codeActuel, ip, 'codeActuel');
      refuserDoublon(g, f, p0.id);
      // ses autres groupes : seulement avec son code personnel, jamais par un gestionnaire
      if (q.admin && corps.partout === true && corps.codeActuel) await exigerCode(p0, corps.codeActuel, ip, 'codeActuel');
      const autres = corps.partout === true && corps.codeActuel ? autresFiches(p0).filter((p1) => !Object.keys(doublons({ id: p1.groupe }, f, p1.id)).length) : [];
      transaction(() => { for (const p1 of [p0, ...autres]) { db.prepare('UPDATE fiches SET nom=?,prenom=?,modifie=? WHERE id=?').run(f.nom, f.prenom, Date.now(), p1.id); poserValeurs({ id: p1.groupe }, p1.id, f); } });
      return rendre(mienne ? avecFiche(carnet, g, parId.get(p0.id, g.id)) : carnet);
    }

    // ---- gestion du groupe -------------------------------------------------------------
    exiger(q.admin);
    const y = /^\/gestionnaires\/(\d{1,9})$/.exec(a);
    if (y && ['PUT', 'DELETE'].includes(m)) {
      const p1 = parId.get(Number(y[1]), g.id); if (!p1) throw new Refus(404, 'Cette fiche n’existe plus.');
      db.prepare('UPDATE fiches SET gestionnaire=? WHERE id=?').run(m === 'PUT' ? 1 : 0, p1.id);
      return rendre(carnet);
    }
    if (m === 'PUT' && a === '/reglages') {
      const { g: n, erreurs } = verifierGroupe(corps), e = { ...erreurs }, pris = !e.nom && nouvelleErreurNom(n, g.id), change = !!lisserMdp(corps.motdepasse), c = change ? mdpFaible(corps.motdepasse, [n.nom]) : null;
      if (pris) e.nom = pris; if (c) e.motdepasse = c;
      if (change && !c && await bonGestion(corps.motdepasse, g.gestion)) e.motdepasse = 'Choisissez un mot de passe différent de celui de gestion.';
      if (Object.keys(e).length) throw new Refus(422, 'Vérifiez les champs indiqués.', { erreurs: e });
      db.prepare('UPDATE groupes SET nom=?, cle=?, detail=?, mot=? WHERE id=?').run(n.nom, cleNom(n.nom), n.detail, change ? await empreinte(lisserMdp(corps.motdepasse)) : g.mot, g.id);
      return rendre(carnet, 200, parSlug.get(g.slug));
    }
    if (a === '/gestion' || a === '') {
      const k = `${ip}|${g.id}`; if (echecs.bloque(k)) throw new Refus(429, 'Trop d’essais. Réessayez dans 15 minutes.');
      if (!await bonGestion(corps.actuel, g.gestion)) { echecs.noter(k); throw new Refus(403, '', { erreurs: { actuel: 'Ce mot de passe de gestion n’est pas le bon.' } }); }
      if (m === 'PUT' && a === '/gestion') {
        const c = mdpFaible(corps.nouveau, [g.nom]) || (await bonCode(lisserMdp(corps.nouveau), g.mot) ? 'Choisissez un mot de passe différent de celui du groupe.' : null); if (c) throw new Refus(422, '', { erreurs: { nouveau: c } });
        db.prepare('UPDATE groupes SET gestion=? WHERE id=?').run(await empreinte(lisserMdp(corps.nouveau)), g.id);
        const g1 = parSlug.get(g.slug); return rendre(avecRole(carnet, g1, 'a'), 200, g1);                    // les autres appareils devront redonner le code
      }
      if (m === 'DELETE' && a === '') {
        supprimerGroupe(g); const c = { ...carnet }; delete c[g.id]; return json({ supprime: true }, 200, { 'Set-Cookie': poserCarnet(c) });
      }
    }
    throw new Refus(404, 'Introuvable.');
  }

  async function repondre(req, res) {
    for (const [k, v] of Object.entries(entetes)) res.setHeader(k, v);
    try {
      const url = new URL(req.url, 'http://x');
      if (req.headers['x-forwarded-proto'] === 'http') {                 // jamais en clair : ni page, ni mot de passe
        if (!['GET', 'HEAD'].includes(req.method) || !/^[a-z0-9.-]+\.enset\.work$/.test(req.headers.host || '')) throw new Refus(403, 'Ouvrez le site en https.');
        res.writeHead(301, { Location: `https://${req.headers.host}${url.pathname}${url.search}`, 'Cache-Control': 'no-store' }); return res.end();
      }
      if (url.pathname.startsWith('/api/')) {
        const ip = adresse(req); if (debit.bloque(ip)) throw new Refus(429, 'Trop de demandes. Attendez une minute.');
        debit.noter(ip); return await api(req, res, url);
      }
      if (!['GET', 'HEAD'].includes(req.method)) throw new Refus(405, 'Demande refusée.');
      if (url.pathname === '/robots.txt') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('User-agent: *\nDisallow: /\n'); }
      if (url.pathname === '/sante') { db.prepare('SELECT 1').get(); res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); return res.end('ok'); }
      const accepte = String(req.headers['accept-encoding'] || ''), gardee = (e) => String(req.headers['if-none-match'] || '').replace(/^W\//, '') === e;
      if (['/', '/admin', '/admin/'].includes(url.pathname) || /^\/g\/[a-z0-9-]{1,60}\/?$/.test(url.pathname)) {
        const ip = adresse(req); if (debit.bloque(ip)) throw new Refus(429, 'Trop de demandes. Attendez une minute.'); debit.noter(ip);
        const corps = composer(url.pathname, req), etag = `"${sha(corps).slice(0, 20)}"`, br = /\bbr\b/.test(accepte), cache = { ETag: etag, Vary: 'Accept-Encoding, Cookie', 'Cache-Control': 'private, no-cache, no-transform' };
        if (gardee(etag)) { res.writeHead(304, cache); return res.end(); }
        const envoi = br ? zlib.brotliCompressSync(corps, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }) : corps;
        res.writeHead(200, { ...cache, 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': envoi.length, ...(br ? { 'Content-Encoding': 'br' } : {}) });
        return res.end(req.method === 'HEAD' ? undefined : envoi);
      }
      const f = fichiers[url.pathname];
      if (!f) { res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' }); return res.end(); }
      const cache = { ETag: f.etag, Vary: 'Accept-Encoding', 'Cache-Control': url.searchParams.get('v') === version ? 'public, max-age=31536000, immutable, no-transform' : 'no-cache, no-transform' };
      if (gardee(f.etag)) { res.writeHead(304, cache); return res.end(); }
      const forme = f.br && /\bbr\b/.test(accepte) ? 'br' : f.gzip && /\bgzip\b/.test(accepte) ? 'gzip' : null, corps = forme ? f[forme] : f.corps;
      res.writeHead(200, { ...cache, 'Content-Type': f.type, 'Content-Length': corps.length, ...(forme ? { 'Content-Encoding': forme } : {}) });
      res.end(req.method === 'HEAD' ? undefined : corps);
    } catch (e) {
      if (e.occupe) e = new Refus(503, 'Le site est très demandé. Réessayez dans un instant.');
      if (!(e instanceof Refus)) process.stderr.write(`[erreur] ${e.stack || e}\n`);
      if (res.headersSent) return res.destroy();
      res.writeHead(e.statut || 500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ message: e instanceof Refus ? e.message : 'Le site a un problème. Réessayez dans un instant.', ...(e.plus || {}) }));
    }
  }

  function sauvegarder() {                       // une copie par jour, 30 jours
    const d = path.join(dossier, 'sauvegardes'); fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    const f = path.join(d, `annuaire-${new Date().toISOString().slice(0, 10)}.db`);
    fs.rmSync(f, { force: true }); db.prepare('VACUUM INTO ?').run(f);
    for (const n of fs.readdirSync(d).filter((x) => /^annuaire-[\d-]+\.db$/.test(x)).sort().slice(0, -30)) fs.rmSync(path.join(d, n));
    // un groupe resté sans aucune fiche pendant 30 jours est effacé (jamais le premier)
    db.prepare('DELETE FROM groupes WHERE cree<? AND id<>? AND NOT EXISTS (SELECT 1 FROM fiches WHERE groupe=groupes.id)').run(Date.now() - 30 * JOUR, Number(reg('principal') || 0));
    return f;
  }
  return { poserSite: async (nom, mdp) => { const e = await empreinte(mdp); db.prepare('INSERT INTO admins (identifiant,mot,cree) VALUES (?,?,?) ON CONFLICT(identifiant) DO UPDATE SET mot=excluded.mot').run(nom.toLowerCase(), e, Date.now()); }, repondre, db, reg, sauvegarder, principal, nouveauCode, poserGestion: async (g, c) => db.prepare('UPDATE groupes SET gestion=? WHERE id=?').run(await empreinte(lisserMdp(c)), g.id), choisirPrincipal: (slug) => poserReg.run('principal', String(parSlug.get(slug).id)) };
}

module.exports = { creer, telephone, afficherTelephone, verifier, refuserCode, mdpFaible, verifierGroupe, slugDe };

if (require.main === module) {
  const app = creer({ dossier: process.env.STATE_DIRECTORY || path.join(__dirname, 'donnees'), essai: process.env.ESSAI === '1' });
  if (process.argv[2] === 'groupes') {           // liste, sans aucun contact : node serveur.js groupes
    for (const g of app.db.prepare('SELECT slug, nom, detail, cree, (SELECT COUNT(*) FROM fiches WHERE groupe=groupes.id) n FROM groupes ORDER BY cree').all()) console.log(`${g.slug}\t${g.nom}\t${g.detail}\t${g.n} fiche(s)\t${new Date(g.cree).toISOString().slice(0, 10)}`);
    process.exit(0);
  }
  if (process.argv[2] === 'admin-site') {        // compte de /admin ; le mot de passe est lu sur l'entrée standard : node serveur.js admin-site IDENTIFIANT
    app.poserSite(process.argv[3], fs.readFileSync(0, 'utf8').replace(/\r?\n$/, '')).then(() => { console.log('compte administrateur enregistré'); process.exit(0); }); return;
  }
  if (process.argv[2] === 'gestionnaire') {      // mot de passe du gestionnaire d'un groupe, lu sur l'entrée standard : node serveur.js gestionnaire SLUG
    const g = app.db.prepare('SELECT * FROM groupes WHERE slug=?').get(process.argv[3] || ''), c = fs.readFileSync(0, 'utf8').replace(/\r?\n$/, ''), faible = mdpFaible(c, [g?.nom]);
    if (!g || faible) { console.error(faible || 'Groupe inconnu.'); process.exit(1); }
    app.poserGestion(g, c).then(() => { console.log(`mot de passe du gestionnaire enregistré : ${g.nom}`); process.exit(0); }); return;
  }
  const port = Number(process.env.PORT || 80);
  for (const h of ['127.0.0.1', '::1']) http.createServer({ requestTimeout: 15000, headersTimeout: 10000, keepAliveTimeout: 125000 }, app.repondre).listen(port, h);
  const copie = () => { try { app.sauvegarder(); } catch (e) { process.stderr.write(`[sauvegarde] ${e.message}\n`); } };
  copie(); setInterval(copie, JOUR / 4);
  console.log(`annuaires de groupe : port ${port}`);
}
