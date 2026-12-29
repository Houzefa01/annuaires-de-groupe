'use strict';
// Annuaires de groupe : tout le monde peut créer un groupe ; chacun y enregistre sa fiche (nom, prénom, numéros, e-mails). 2026-12-28
// Sans dépendance : node:http + node:sqlite. Les contacts d'un groupe ne sont lisibles qu'avec son mot de passe ou son invitation.
// Une fiche ne se modifie qu'avec le code personnel créé à l'inscription (gardé sous forme d'empreinte scrypt).
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), zlib = require('node:zlib'), { pipeline: relierFlux } = require('node:stream'), { pipeline } = require('node:stream/promises');
const { DatabaseSync } = require('node:sqlite'), ouvrirLives = require('./live'), ouvrirSondages = require('./sondages');

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';      // sans I, L, O, 0, 1 : faciles à confondre
const JOUR = 86400000, PLUSIEURS = 5, PUBLIC = path.join(__dirname, 'public'), TUTORIELS = path.join(__dirname, 'tutoriels');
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
/** Ce qu'un inconnu essaierait en premier : le nom du groupe, une année, un mot courant. Une fois ces morceaux ôtés, il doit rester au moins 4 signes. */
const COURANTS = 'motdepasse password azerty qwerty bonjour bienvenue secret groupe classe promotion promo annuaire master licence ecole universite equipe club famille contacts admin gestion'.split(' ');
function mdpPrevisible(c, autres = []) {
  const mots = [...COURANTS, ...autres.filter(Boolean).flatMap((a) => sansAccent(a).split(/[^a-z]+/).filter((x) => x.length > 2).concat(cleNom(a)))].sort((a, b) => b.length - a.length);
  let n = cleNom(c); for (const x of mots) if (x) n = n.replaceAll(x, ' ');
  return n.replace(/(?:19|20)\d\d/g, ' ').replace(/0?123\d*/g, ' ').replace(/(.)\1{2,}/g, ' ').replace(/ /g, '').length < 4;
}
function mdpFaible(c, autres = []) {
  const n = lisserMdp(c);
  if (!n) return 'Écrivez un mot de passe.';
  if (String(c).length > 60) return 'Ce mot de passe est trop long.';
  if (n.length < 8) return 'Il faut au moins 8 lettres ou chiffres.';
  if (new Set(n).size < 4 || '012345678901234567890'.includes(n) || '9876543210987654321'.includes(n) || /^(azertyui|qwertyui|motdepasse|password)/.test(n)) return 'Ce mot de passe est trop facile à deviner.';
  if (autres.some((a) => a && lisserMdp(a) === n)) return 'Choisissez un mot de passe différent.';
  if (mdpPrevisible(c, autres)) return 'Trop facile à deviner : ajoutez un mot sans rapport avec le groupe.';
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
  return { vider: () => m.clear(), bloque: (k) => { const v = m.get(k); return !!v && v.fin > Date.now() && v.n >= max; },
    noter: (k) => { const v = m.get(k); if (!v || v.fin < Date.now()) m.set(k, { n: 1, fin: Date.now() + duree }); else v.n++; } };
}

function creer({ dossier, essai = false, tutoriels = TUTORIELS }) {
  fs.mkdirSync(dossier, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path.join(dossier, 'annuaire.db'));
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS reglages (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL);');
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
    // discussion du groupe ; une fiche effacée laisse ses messages sans nom (« Ancien membre »)
    db.exec(`CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, groupe INTEGER NOT NULL REFERENCES groupes(id) ON DELETE CASCADE,
        fiche INTEGER REFERENCES fiches(id) ON DELETE SET NULL, site INTEGER NOT NULL DEFAULT 0, texte TEXT NOT NULL, cree INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS messages_groupe ON messages (groupe, id); CREATE INDEX IF NOT EXISTS messages_fiche ON messages (fiche);
      CREATE TABLE IF NOT EXISTS infos (id INTEGER PRIMARY KEY AUTOINCREMENT, groupe INTEGER NOT NULL REFERENCES groupes(id) ON DELETE CASCADE,
        fiche INTEGER REFERENCES fiches(id) ON DELETE SET NULL, titre TEXT NOT NULL, texte TEXT NOT NULL, cree INTEGER NOT NULL, modifie INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS infos_groupe ON infos (groupe, id);
      CREATE TABLE IF NOT EXISTS evenements (id INTEGER PRIMARY KEY AUTOINCREMENT, groupe INTEGER NOT NULL REFERENCES groupes(id) ON DELETE CASCADE, fiche INTEGER REFERENCES fiches(id) ON DELETE SET NULL,
        titre TEXT NOT NULL, lieu TEXT NOT NULL, texte TEXT NOT NULL, debut INTEGER NOT NULL, fin INTEGER, journee INTEGER NOT NULL DEFAULT 0, cree INTEGER NOT NULL, modifie INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS evenements_groupe ON evenements (groupe, debut);
      CREATE TABLE IF NOT EXISTS participe (evenement INTEGER NOT NULL REFERENCES evenements(id) ON DELETE CASCADE, fiche INTEGER NOT NULL REFERENCES fiches(id) ON DELETE CASCADE, cree INTEGER NOT NULL, PRIMARY KEY (evenement, fiche)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS participe_fiche ON participe (fiche);
      CREATE TABLE IF NOT EXISTS vus (fiche INTEGER PRIMARY KEY REFERENCES fiches(id) ON DELETE CASCADE, groupe INTEGER NOT NULL REFERENCES groupes(id) ON DELETE CASCADE, message INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS vus_groupe ON vus (groupe);
      CREATE TABLE IF NOT EXISTS reactions (message INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE, fiche INTEGER NOT NULL REFERENCES fiches(id) ON DELETE CASCADE, genre TEXT NOT NULL, cree INTEGER NOT NULL, PRIMARY KEY (message, fiche)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS reactions_fiche ON reactions (fiche);
      CREATE TABLE IF NOT EXISTS vus_infos (info INTEGER NOT NULL REFERENCES infos(id) ON DELETE CASCADE, fiche INTEGER NOT NULL REFERENCES fiches(id) ON DELETE CASCADE, quand INTEGER NOT NULL, PRIMARY KEY (info, fiche)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS vus_infos_fiche ON vus_infos (fiche);
      CREATE TABLE IF NOT EXISTS photos (fiche INTEGER PRIMARY KEY REFERENCES fiches(id) ON DELETE CASCADE, type TEXT NOT NULL, marque TEXT NOT NULL, corps BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS pieces (id TEXT PRIMARY KEY, message INTEGER NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE, groupe INTEGER NOT NULL REFERENCES groupes(id) ON DELETE CASCADE,
        genre TEXT NOT NULL CHECK (genre IN ('image','voix','fichier')), type TEXT NOT NULL, nom TEXT NOT NULL, taille INTEGER NOT NULL, mini INTEGER NOT NULL DEFAULT 0, tmini TEXT, duree INTEGER, l INTEGER, h INTEGER, onde TEXT);
      CREATE INDEX IF NOT EXISTS pieces_groupe ON pieces (groupe);
      CREATE TABLE IF NOT EXISTS photos_infos (id TEXT PRIMARY KEY, info INTEGER REFERENCES infos(id) ON DELETE CASCADE, groupe INTEGER NOT NULL REFERENCES groupes(id) ON DELETE CASCADE, rang INTEGER NOT NULL DEFAULT 0, legende TEXT NOT NULL DEFAULT '',
        type TEXT NOT NULL, nom TEXT NOT NULL, taille INTEGER NOT NULL, mini INTEGER NOT NULL DEFAULT 0, tmini TEXT, l INTEGER, h INTEGER, cree INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS photos_infos_info ON photos_infos (info, rang); CREATE INDEX IF NOT EXISTS photos_infos_groupe ON photos_infos (groupe);
      CREATE TABLE IF NOT EXISTS pieces_fiches (id TEXT PRIMARY KEY, fiche INTEGER NOT NULL REFERENCES fiches(id) ON DELETE CASCADE, groupe INTEGER NOT NULL REFERENCES groupes(id) ON DELETE CASCADE, description TEXT NOT NULL DEFAULT '',
        genre TEXT NOT NULL, type TEXT NOT NULL, nom TEXT NOT NULL, taille INTEGER NOT NULL, mini INTEGER NOT NULL DEFAULT 0, tmini TEXT, l INTEGER, h INTEGER, cree INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS pieces_fiches_fiche ON pieces_fiches (fiche, cree); CREATE INDEX IF NOT EXISTS pieces_fiches_groupe ON pieces_fiches (groupe)`);
    if (!db.prepare('PRAGMA table_info(messages)').all().some((c) => c.name === 'modifie')) db.exec('ALTER TABLE messages ADD COLUMN modifie INTEGER');
    if (!db.prepare('PRAGMA table_info(fiches)').all().some((c) => c.name === 'masque')) db.exec('ALTER TABLE fiches ADD COLUMN masque INTEGER NOT NULL DEFAULT 0');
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

  // ---- discussion du groupe --------------------------------------------------------
  const GARDES = 50000, PAGE = 50, LONG = 1000, vite = limiteur(8, 15000), beaucoup = limiteur(200, 3600000), signes = limiteur(25, 60000), debitSignes = limiteur(1500, 60000);
  const simplifier = (t) => String(t ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(); db.function('simple', { deterministic: true }, simplifier);      // « resume » trouve « Résumé »
  const LIRE = `SELECT m.id, m.fiche, m.site, m.texte, m.cree, m.modifie, f.nom, f.prenom, p.id AS pid, CASE WHEN p.type LIKE 'video/%' THEN 'video' ELSE p.genre END AS genre, p.nom AS pnom, p.taille, p.mini, p.duree, p.l, p.h, p.onde FROM messages m LEFT JOIN fiches f ON f.id=m.fiche LEFT JOIN pieces p ON p.message=m.id WHERE m.groupe=?`;
  // une réaction par personne et par message ; les dessins sont ceux du site (symboles r-… de index.html)
  const REACTIONS = ['flamme', 'coeur', 'pouce', 'rire', 'etonne', 'bravo'], reagir = limiteur(40, 60000), lireReactions = db.prepare('SELECT r.genre, r.fiche, f.prenom, f.nom FROM reactions r JOIN fiches f ON f.id=r.fiche WHERE r.message=? ORDER BY r.cree, r.fiche');
  const reactions = (id) => lireReactions.all(id).map((r) => ({ genre: r.genre, fiche: r.fiche, qui: `${r.prenom} ${r.nom}` }));
  const enMessage = (x) => ({ id: x.id, fiche: x.fiche, nom: x.site ? 'Administrateur du site' : x.fiche ? x.nom : 'Ancien membre', prenom: x.fiche && !x.site ? x.prenom : '', texte: x.texte, date: x.cree, ...(x.modifie ? { modifie: true } : {}), ...(x.site ? { site: true } : {}), reactions: reactions(x.id),
    ...(x.pid ? { piece: { id: x.pid, genre: x.genre, nom: x.pnom, taille: x.taille - x.mini, ...(x.genre === 'image' ? { l: x.l, h: x.h, mini: !!x.mini } : x.genre === 'video' ? { l: x.l, h: x.h, mini: !!x.mini, duree: x.duree } : x.genre === 'voix' ? { duree: x.duree, onde: x.onde } : {}) } } : {}) });
  function messages(g, avant) {
    const l = db.prepare(`${LIRE} AND m.id<? ORDER BY m.id DESC LIMIT ?`).all(g.id, avant || Number.MAX_SAFE_INTEGER, PAGE + 1);
    return { messages: l.slice(0, PAGE).reverse().map(enMessage), reste: l.length > PAGE };
  }
  // « vu » : pour chaque fiche, le dernier message vu. Écrits et annoncés par lots, une fois par seconde : cent lecteurs ne font qu'un envoi.
  const LIRE_VUS = 'SELECT v.fiche, v.message, f.nom, f.prenom FROM vus v JOIN fiches f ON f.id=v.fiche WHERE v.groupe=?', aNoter = new Map(); let lot = null;
  const vus = (g) => db.prepare(`${LIRE_VUS} ORDER BY f.nom, f.prenom`).all(g.id);
  function noterVu(g, fiche, message) { const x = aNoter.get(fiche); if (!x || x.message < message) aNoter.set(fiche, { groupe: g.id, message }); lot ||= setTimeout(ecrireVus, 1000); }
  function ecrireVus() {
    clearTimeout(lot); lot = null; if (!aNoter.size) return; const l = [...aNoter], parGroupe = new Map(); aNoter.clear();
    const p = db.prepare('INSERT INTO vus (fiche,groupe,message) SELECT id,groupe,? FROM fiches WHERE id=? AND groupe=? ON CONFLICT(fiche) DO UPDATE SET message=excluded.message WHERE excluded.message>vus.message');
    db.exec('BEGIN'); try { for (const [fiche, x] of l) if (p.run(x.message, fiche, x.groupe).changes) parGroupe.set(x.groupe, [...(parGroupe.get(x.groupe) || []), fiche]); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); process.stderr.write(`[vus] ${e.message}\n`); return; }
    for (const [id, fiches] of parGroupe) { const s = new Set(fiches); diffuser({ id }, 'vu', vus({ id }).filter((x) => s.has(x.fiche))); }
  }
  const nettoyerTexte = (t) => String(t ?? '').normalize('NFC').replace(/\r\n?/g, '\n').replace(/[^\P{C}\n\u200d]/gu, '').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  // Infos importantes : lues par tous les membres, écrites et effacées par les gestionnaires seulement
  const lireVusInfos = db.prepare('SELECT fiche FROM vus_infos WHERE info=? ORDER BY quand, fiche');
  const lirePhotosInfo = db.prepare('SELECT id, legende, l, h, mini, taille FROM photos_infos WHERE info=? ORDER BY rang, id'), PHOTOS_INFO = 10;
  const infos = (g) => db.prepare('SELECT i.*, f.nom, f.prenom FROM infos i LEFT JOIN fiches f ON f.id=i.fiche WHERE i.groupe=? ORDER BY i.id DESC').all(g.id).map((x) => ({ id: x.id, titre: x.titre, texte: x.texte, fiche: x.fiche, par: x.fiche ? `${x.prenom} ${x.nom}` : 'le gestionnaire', date: x.cree, modifie: x.modifie, vus: lireVusInfos.all(x.id).map((v) => v.fiche), photos: lirePhotosInfo.all(x.id).map((p) => ({ ...p, mini: !!p.mini })) }));
  /** La liste des membres a changé (fiche, rôle, photo) : les pages ouvertes la relisent. Plusieurs changements de suite ne font qu'une annonce. */
  const gensEnCours = new Map(); function gensChanges(id) { if (!gensEnCours.has(id)) gensEnCours.set(id, setTimeout(() => { gensEnCours.delete(id); diffuser({ id }, 'gens', {}); }, essai ? 20 : 400).unref()); }
  const PORTRAIT = 150000; async function lirePortrait(req) {
    memeOrigine(req); if (!/^application\/octet-stream\b/.test(req.headers['content-type'] || '')) throw new Refus(415, 'Demande refusée.'); const l = []; let n = 0; req.setTimeout(20000, () => req.destroy());
    for await (const x of req) { n += x.length; if (n > PORTRAIT) throw new Refus(413, 'Cette photo est trop lourde.'); l.push(x); } const c = Buffer.concat(l), tete = Buffer.alloc(16); c.copy(tete, 0, 0, 16);
    const type = vraiType(tete); if (n < 100 || !['image/webp', 'image/jpeg'].includes(type)) throw new Refus(422, 'Cette image n’est pas lisible.'); return { type, corps: c };
  }
  /** Photos voulues pour une info, dans l'ordre : déposées juste avant par un gestionnaire du groupe, ou déjà sur cette info. Absent : rien ne change. */
  function photosVoulues(g, corps, info) {
    if (corps.photos === undefined) return info ? lirePhotosInfo.all(info).map((p) => ({ id: p.id, legende: p.legende })) : []; const l = corps.photos, vues = new Set();
    if (!Array.isArray(l) || l.length > PHOTOS_INFO) throw new Refus(422, `${PHOTOS_INFO} photos au plus par info.`);
    return l.map((p) => {
      const legende = nettoyerTexte(p?.legende).replace(/\n+/g, ' '); if (typeof p?.id !== 'string' || vues.has(p.id) || !db.prepare('SELECT 1 FROM photos_infos WHERE id=? AND groupe=? AND (info IS NULL OR info=?)').get(p.id, g.id, info ?? -1)) throw new Refus(422, 'Une photo n’est plus là. Retirez-la, puis ajoutez-la de nouveau.');
      if (legende.length > 200) throw new Refus(422, 'Une légende est trop longue : 200 caractères au plus.'); vues.add(p.id); return { id: p.id, legende };
    });
  }
  const effacerPhotosInfo = (l) => { for (const p of l) { db.prepare('DELETE FROM photos_infos WHERE id=?').run(p.id); fs.rm(path.join(PIECES, String(p.groupe), p.id), { force: true }, () => {}); } };
  function verifierInfo(corps, avecPhotos) {
    const i = { titre: nettoyerTexte(corps.titre).replace(/\n+/g, ' '), texte: nettoyerTexte(corps.texte) }, e = {};
    if (!i.titre) e.titre = 'Écrivez un titre.'; else if (i.titre.length > 100) e.titre = 'Ce titre est trop long : 100 caractères au plus.';
    if (!i.texte && !avecPhotos) e.texte = 'Écrivez l’information, ou ajoutez une photo.'; else if (i.texte.length > 2000) e.texte = 'Ce texte est trop long : 2 000 caractères au plus.';
    if (Object.keys(e).length) throw new Refus(422, 'Vérifiez les champs indiqués.', { erreurs: e }); return i;
  }
  // Programme : événements posés par les gestionnaires, lus par tous. Une journée entière est rangée à midi, pour garder le bon jour ailleurs dans le monde.
  const finDe = (x) => x.fin || x.debut + (x.journee ? JOUR / 2 : 36e5);
  function evenements(g) {
    const depuis = Date.now() - 31 * JOUR, la = new Map(); for (const p of db.prepare('SELECT p.evenement, p.fiche FROM participe p JOIN evenements e ON e.id=p.evenement WHERE e.groupe=? AND e.debut>? ORDER BY p.cree, p.fiche').all(g.id, depuis)) { if (!la.has(p.evenement)) la.set(p.evenement, []); la.get(p.evenement).push(p.fiche); }
    return db.prepare('SELECT e.*, f.nom, f.prenom FROM evenements e LEFT JOIN fiches f ON f.id=e.fiche WHERE e.groupe=? AND e.debut>? ORDER BY e.debut, e.id LIMIT 200').all(g.id, depuis)
      .map((x) => ({ id: x.id, titre: x.titre, lieu: x.lieu, texte: x.texte, debut: x.debut, fin: x.fin, journee: !!x.journee, fiche: x.fiche, par: x.fiche ? `${x.prenom} ${x.nom}` : 'le gestionnaire', la: la.get(x.id) || [] }));
  }
  function verifierEvenement(corps, ancien) {
    const v = { titre: nettoyerTexte(corps.titre).replace(/\n+/g, ' '), lieu: nettoyerTexte(corps.lieu).replace(/\n+/g, ' '), texte: nettoyerTexte(corps.texte), debut: corps.debut, fin: corps.fin ?? null, journee: corps.journee === true ? 1 : 0 }, e = {}, n = Date.now(), entier = (t) => Number.isSafeInteger(t) && t > 0;
    if (v.journee) v.fin = null; if (!v.titre) e.titre = 'Donnez un titre.'; else if (v.titre.length > 100) e.titre = 'Ce titre est trop long : 100 caractères au plus.';
    if (v.lieu.length > 160) e.lieu = 'Ce lieu est trop long : 160 caractères au plus.'; if (v.texte.length > 1000) e.texte = 'Ce texte est trop long : 1 000 caractères au plus.';
    if (!entier(v.debut)) e.quand = 'Choisissez une date et une heure.'; else if (v.fin !== null && !(entier(v.fin) && v.fin > v.debut && v.fin - v.debut <= JOUR)) e.quand = 'L’heure de fin ne convient pas.';
    else if (v.debut !== ancien?.debut && finDe(v) < n) e.quand = 'Cette date est déjà passée.'; else if (v.debut > n + 731 * JOUR) e.quand = 'Choisissez une date dans les deux ans.';
    if (Object.keys(e).length) throw new Refus(422, 'Vérifiez les champs indiqués.', { erreurs: e }); return v;
  }
  /** Fichier d'agenda (RFC 5545), pour le calendrier du téléphone : un événement ou un live programmé. */
  function agenda(res, g, x) {
    const z = (t) => new Date(t).toISOString().replace(/[-:]|\.\d+/g, ''), dit = (t) => t.replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n'), plier = (l) => { const o = []; let c = ''; for (const k of l) { if (Buffer.byteLength(c + k) > 73) { o.push(c); c = ' '; } c += k; } return [...o, c].join('\r\n'); };
    const l = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Annuaires de groupe//FR', 'METHOD:PUBLISH', 'BEGIN:VEVENT', `UID:${x.uid}@${g.slug}.annuaire`, `DTSTAMP:${z(Date.now())}`, ...(x.journee ? [`DTSTART;VALUE=DATE:${z(x.debut).slice(0, 8)}`, `DTEND;VALUE=DATE:${z(x.debut + JOUR).slice(0, 8)}`] : [`DTSTART:${z(x.debut)}`, `DTEND:${z(finDe(x))}`]),
      `SUMMARY:${dit(x.titre)}`, ...(x.lieu ? [`LOCATION:${dit(x.lieu)}`] : []), `DESCRIPTION:${dit([x.texte, g.nom].filter(Boolean).join('\n\n'))}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${dit(x.titre)}`, x.journee ? 'TRIGGER:-PT12H' : 'TRIGGER:-PT30M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'];
    res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${x.uid}.ics"` }); res.end(`${l.map(plier).join('\r\n')}\r\n`);
  }
  // Messages en direct : une liaison ouverte par page. Le droit d'accès est revérifié avant chaque envoi et toutes les 25 secondes.
  const liaisons = new Set();
  function encoreMembre(l) { const g = parSlug.get(l.slug); return !!g && g.id === l.groupe && voirGroupe(g, lireCarnet(l.req), estSite(l.req)).acces; }
  function envoyerA(l, t) { if (!encoreMembre(l) || l.res.writableLength > 65536) { liaisons.delete(l); l.res.end(); return; } l.res.write(t); }
  let arret = false; function diffuser(g, genre, o) { if (arret) return; const t = `event: ${genre}\ndata: ${JSON.stringify(o)}\n\n`; for (const l of [...liaisons]) if (l.groupe === g.id) envoyerA(l, t); }
  setInterval(() => { for (const l of [...liaisons]) envoyerA(l, ': la\n\n'); }, 25000).unref();
  function relier(req, res, g, ip) {
    const memes = [...liaisons].filter((l) => l.ip === ip);
    if (liaisons.size >= 600 || memes.length >= 80) throw new Refus(503, 'La discussion est très demandée. Réessayez dans un instant.');
    const l = { req, res, slug: g.slug, groupe: g.id, ip, fiche: voirGroupe(g, lireCarnet(req), estSite(req)).fiche?.id || null };
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' });
    res.write('retry: 4000\n\n'); liaisons.add(l); if (l.fiche) partis.delete(l.fiche); res.write(`event: presents\ndata: ${JSON.stringify(presents(g.id))}\n\n`); annoncerPresents(g.id, 400);
    res.on('close', () => { liaisons.delete(l); if (l.fiche && ![...liaisons].some((x) => x.fiche === l.fiche)) { partis.set(l.fiche, { groupe: g.id, fin: Date.now() + ABSENCE }); annoncerPresents(g.id, ABSENCE + 50); } });
  }
  // membres en ligne : ceux dont une page est ouverte. Une coupure de quelques secondes ne compte pas comme un départ.
  const partis = new Map(), minuteurs = new Map(), dernierDit = new Map(), ABSENCE = essai ? 1200 : 8000;
  function presents(id) { const s = new Set(), n = Date.now(); for (const l of liaisons) if (l.groupe === id && l.fiche) s.add(l.fiche); for (const [f, x] of partis) if (x.fin <= n) partis.delete(f); else if (x.groupe === id) s.add(f); return [...s].sort((a, b) => a - b); }
  function annoncerPresents(id, delai) {
    const fin = Date.now() + delai, m = minuteurs.get(id); if (m && m.fin <= fin) { m.encore = Math.max(m.encore || 0, fin); return; } clearTimeout(m?.t);
    const x = { fin, encore: Math.max(m?.fin || 0, m?.encore || 0) }; minuteurs.set(id, x);
    x.t = setTimeout(() => { minuteurs.delete(id); if (arret) return; const l = presents(id), t = l.join(); if (![...liaisons].some((y) => y.groupe === id)) dernierDit.delete(id); else if (dernierDit.get(id) !== t) { dernierDit.set(id, t); diffuser({ id }, 'presents', l); } if (x.encore > Date.now()) annoncerPresents(id, x.encore - Date.now()); }, delai); x.t.unref();
  }

  // ---- fichiers de la page ------------------------------------------------------
  const fichiers = {};
  for (const n of fs.readdirSync(PUBLIC)) fichiers['/' + n] = { corps: fs.readFileSync(path.join(PUBLIC, n)), type: TYPES[path.extname(n)] || 'application/octet-stream' };
  const version = sha(Object.values(fichiers).map((f) => sha(f.corps)).join()).slice(0, 10);
  const avecVersion = (f) => { f.corps = Buffer.from(f.corps.toString('utf8').replaceAll('{{v}}', version)); };
  const theme = fichiers['/theme.js'].corps.toString('utf8').trim(), page = fichiers['/index.html']; delete fichiers['/theme.js'];
  page.corps = Buffer.from(page.corps.toString('utf8').replace('{{theme}}', () => theme));
  avecVersion(page); avecVersion(fichiers['/style.css']);

  delete fichiers['/index.html'];

  // ---- tutoriels en vidéo : la page est composée une fois, les vidéos sont lues sur le disque par morceaux
  const html = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const lectures = new Map(), guide = fichiers['/tutoriels.html'].corps.toString('utf8'); delete fichiers['/tutoriels.html'];
  let videos = {}, films = [], filmsVus = 0, filmsDate = -1;
  /** Relu quand films.json change : on ajoute ou remplace les vidéos sans couper le site. */
  function chargerFilms() {
    if (Date.now() - filmsVus < (essai ? 0 : 20000)) return; filmsVus = Date.now(); let d = 0; try { d = fs.statSync(path.join(tutoriels, 'films.json')).mtimeMs; } catch { /* site installé sans les vidéos */ } if (d === filmsDate) return;
    filmsDate = d; const v = {}, duree = (n) => (n < 60 ? `${Math.round(n)} s` : `${Math.floor(n / 60)} min ${String(Math.round(n % 60)).padStart(2, '0')} s`); let l = [];
    try {
      l = d ? JSON.parse(fs.readFileSync(path.join(tutoriels, 'films.json'), 'utf8')).filter((x) => /^[\w-]+$/.test(x.fichier) && ['mp4', 'webp'].every((e) => fs.existsSync(path.join(tutoriels, `${x.fichier}.${e}`)))) : [];
      for (const x of l) for (const [e, type] of [['mp4', 'video/mp4'], ['webp', 'image/webp']]) {
        const chemin = path.join(tutoriels, `${x.fichier}.${e}`), h = crypto.createHash('sha256').update(fs.readFileSync(chemin)).digest('hex').slice(0, 12);
        v[`/tutoriels/${x.fichier}.${e}`] = { chemin, taille: fs.statSync(chemin).size, type, etag: `"${h}"` }; x[e] = `/tutoriels/${x.fichier}.${e}?v=${h}`;
      }
    } catch (e) { process.stderr.write(`[tutoriels] ${e.message}\n`); return; }
    films = l; videos = v; delete fichiers['/tutoriels']; if (!l.length) return;
    const f = { type: TYPES['.html'], corps: Buffer.from(guide.replace('{{theme}}', () => theme).replace('{{films}}', () => l.map((x) => `<article class="tuto"><video controls playsinline preload="none" width="1280" height="720" poster="${x.webp}" src="${x.mp4}" aria-label="Vidéo : ${html(x.titre)}"></video><h2>${html(x.titre)}</h2><p>${html(x.resume)} <span class="duree">${duree(x.duree)}</span></p><details><summary>Lire les étapes</summary><ol>${x.etapes.map(([t, y]) => `<li><b>${html(t)}</b> ${html(y)}</li>`).join('')}</ol></details></article>`).join('\n'))) };
    avecVersion(f); preparer(f); fichiers['/tutoriels'] = f;
  }
  /** Envoie un fichier du disque, entier ou par morceaux (lecture d'un son ou d'une vidéo). v : chemin, debut, taille, type, etag, cache, plus. */
  function envoyerFichier(req, res, v) {
    const e = { ETag: v.etag, 'Accept-Ranges': 'bytes', 'Cache-Control': v.cache, ...v.plus }, d = v.debut || 0;
    if (String(req.headers['if-none-match'] || '').replace(/^W\//, '') === v.etag) { res.writeHead(304, e); return res.end(); }
    const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ''), partie = r && (r[1] || r[2]) && (!req.headers['if-range'] || req.headers['if-range'] === v.etag); let a = 0, b = v.taille - 1;
    if (partie) { if (r[1]) { a = Number(r[1]); if (r[2]) b = Math.min(b, Number(r[2])); } else a = Math.max(0, v.taille - Number(r[2])); if (a > b) { res.writeHead(416, { 'Content-Range': `bytes */${v.taille}`, 'Cache-Control': 'no-store' }); return res.end(); } }
    const ip = adresse(req), n = lectures.get(ip) || 0, tous = [...lectures.values()].reduce((x, y) => x + y, 0); if (n >= 120 || tous >= 300) throw new Refus(503, 'Le site est très demandé. Réessayez dans un instant.');
    res.writeHead(partie ? 206 : 200, { ...e, 'Content-Type': v.type, 'Content-Length': b - a + 1, ...(partie ? { 'Content-Range': `bytes ${a}-${b}/${v.taille}` } : {}) });
    if (req.method === 'HEAD') return res.end();
    lectures.set(ip, n + 1); const flux = fs.createReadStream(v.chemin, { start: d + a, end: d + b });
    relierFlux(flux, res, () => { const k = lectures.get(ip) - 1; if (k > 0) lectures.set(ip, k); else lectures.delete(ip); });      // une lecture interrompue ferme aussi le fichier
  }

  // ---- pièces jointes de la discussion : photos, messages vocaux, fichiers. Gardées sur le disque, lisibles seulement par les membres du groupe.
  const PIECES = path.join(dossier, 'pieces'), MO = 1048576, POIDS = 15 * MO, PAR_GROUPE = 1024 * MO, EN_TOUT = 20480 * MO, envois = new Map(), parHeure = limiteur(60, 3600000);
  fs.mkdirSync(PIECES, { recursive: true, mode: 0o700 }); for (const d of fs.readdirSync(PIECES)) for (const n of fs.readdirSync(path.join(PIECES, d))) if (n.endsWith('.tmp')) fs.rmSync(path.join(PIECES, d, n));     // envois coupés par un arrêt
  const PROGRAMMES = /\.(exe|msi|msix|bat|cmd|com|scr|pif|cpl|ps1|vbs|vbe|jse|wsf|wsh|hta|lnk|reg|jar|apk|xapk|dmg|pkg|appimage|deb|rpm)$/i;
  const REFUS_PROGRAMME = 'Les programmes sont refusés : ils peuvent abîmer l’appareil de celui qui les ouvre.';
  /** Le vrai type d'après les premiers octets, jamais d'après ce qu'annonce l'appareil. */
  function vraiType(o) {
    const t = o.toString('latin1');
    if (t.startsWith('\xff\xd8\xff')) return 'image/jpeg'; if (t.startsWith('\x89PNG\r\n')) return 'image/png'; if (/^GIF8[79]a/.test(t)) return 'image/gif'; if (/^RIFF[^]{4}WEBP/.test(t)) return 'image/webp';
    if (t.startsWith('\x1aE\xdf\xa3')) return 'audio/webm'; if (t.startsWith('OggS')) return 'audio/ogg'; if (t.slice(4, 8) === 'ftyp') return 'audio/mp4'; if (t.startsWith('%PDF-')) return 'application/pdf'; if (t.startsWith('MZ') || t.startsWith('\x7fELF')) return 'programme'; return '';
  }
  /** Reçoit une pièce au fil de l'eau : type vérifié d'après son contenu, poids limité, rangée seulement si elle est entière. */
  const pourOctets = (req) => { memeOrigine(req); if (!/^application\/octet-stream\b/.test(req.headers['content-type'] || '')) throw new Refus(415, 'Demande refusée.'); };
  const LOURD_VIDEO = 25;                    // déjà réduite par la page avant l'envoi ; rangée comme un fichier de type video/…, pour garder la table telle qu'elle est
  async function recueillir(req, url, k, { d, genres, lourd, avant, programmes, serie }) {
    pourOctets(req); const u = (c) => url.searchParams.get(c) || '', nb = (c, max) => { const n = Number(u(c)); return Number.isInteger(n) && n > 0 && n <= max ? n : 0; }, genre = u('genre');
    const texte = nettoyerTexte(u('texte')), nom = nettoyerTexte(u('nom')).replace(/[\n/\\:*?"<>|]+/g, ' ').replace(/^[. ]+/, '').trim().replace(/^(.{90}).*?(\.\w{1,8})?$/u, '$1$2') || 'fichier';
    const taille = Number(req.headers['content-length']), film = genre === 'video', mini = genre === 'image' || film ? nb('mini', 120000) : 0;
    if (!genres.includes(genre)) throw new Refus(422, 'Demande refusée.');
    if (texte.length > LONG) throw new Refus(422, `Ce message est trop long : ${LONG} caractères au plus.`);
    if (!Number.isInteger(taille) || taille <= mini) throw new Refus(422, `« ${nom} » est vide.`); const plafond = film ? LOURD_VIDEO : lourd; if (taille - mini > plafond * MO) throw new Refus(413, `« ${nom} » est trop lourd : ${plafond} Mo au plus.`);
    if (!programmes && genre === 'fichier' && PROGRAMMES.test(nom)) throw new Refus(422, REFUS_PROGRAMME);
    if ((!serie && vite.bloque(k)) || beaucoup.bloque(k) || parHeure.bloque(k) || (envois.get(k) || 0) >= 3 || envois.size >= 30) throw new Refus(429, 'Trop d’envois d’un coup. Attendez un instant.');
    avant?.(taille);
    vite.noter(k); beaucoup.noter(k); parHeure.noter(k); envois.set(k, (envois.get(k) || 0) + 1);
    const id = crypto.randomBytes(16).toString('hex'), tmp = path.join(d, `${id}.tmp`), chemin = path.join(d, id); fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    try {
      let recu = 0; req.setTimeout(45000, () => req.destroy());                                    // plus rien depuis 45 s : envoi abandonné
      await pipeline(req, async function* (flux) { for await (const x of flux) { recu += x.length; if (recu > taille) throw new Refus(413, 'Envoi trop lourd.'); yield x; } }, fs.createWriteStream(tmp, { mode: 0o600 }));
      if (recu !== taille) throw new Refus(400, 'L’envoi a été coupé. Réessayez.');
      const f = fs.openSync(tmp, 'r'), lire = (ou) => { const o = Buffer.alloc(16); fs.readSync(f, o, 0, 16, ou); return vraiType(o); }; let type, tmini = null; try { type = lire(mini); if (mini) tmini = lire(0); } finally { fs.closeSync(f); }
      if (type === 'programme' && !programmes) throw new Refus(422, REFUS_PROGRAMME);
      if (genre === 'image' && (!type.startsWith('image/') || (mini && !['image/webp', 'image/jpeg'].includes(tmini)))) throw new Refus(422, `« ${nom} » n’est pas une image lisible.`);
      if (film) { if (!['audio/mp4', 'audio/webm'].includes(type) || (mini && !['image/webp', 'image/jpeg'].includes(tmini))) throw new Refus(422, `« ${nom} » n’est pas une vidéo lisible.`); type = type.replace('audio', 'video'); }
      if (genre === 'voix' && !type.startsWith('audio/')) throw new Refus(422, 'Cet enregistrement n’est pas lisible.');
      fs.renameSync(tmp, chemin); return { id, chemin, texte, genre: film ? 'fichier' : genre, nom, taille, mini, tmini, type: genre === 'fichier' ? 'application/octet-stream' : type, vrai: type, duree: genre === 'voix' ? nb('duree', 360000) : film ? nb('duree', 1200000) || null : null, l: genre === 'image' || film ? nb('l', 20000) || null : null, h: genre === 'image' || film ? nb('h', 20000) || null : null, onde: genre === 'voix' && /^\d{1,60}$/.test(u('onde')) ? u('onde') : null };
    } catch (e) {
      fs.rmSync(tmp, { force: true }); if (e instanceof Refus) throw e; if (['ERR_STREAM_PREMATURE_CLOSE', 'ECONNRESET', 'ABORT_ERR'].includes(e.code)) throw new Refus(400, 'L’envoi a été coupé. Réessayez.'); throw e;
    } finally { const n = envois.get(k) - 1; if (n > 0) envois.set(k, n); else envois.delete(k); }
  }
  function placePour(g, taille) {
    const somme = (sql, ...x) => ['pieces', 'photos_infos', 'pieces_fiches'].reduce((t, n) => t + db.prepare(`SELECT COALESCE(SUM(taille),0) n FROM ${n} ${sql}`).get(...x).n, 0), disque = fs.statfsSync(dossier);
    if (somme('WHERE groupe=?', g.id) + taille > PAR_GROUPE) throw new Refus(507, 'Votre groupe a rempli son espace de 1 Go. Effacez d’anciens fichiers pour en envoyer d’autres.');
    if (somme('') + taille > EN_TOUT || disque.bavail * disque.bsize < (essai ? 50 : 15360) * MO) throw new Refus(507, 'Le site n’a plus de place pour les fichiers. Prévenez son administrateur.');
  }
  // ---- fichiers joints à une fiche : images et PDF, chacun avec sa description. Lisibles seulement par leur propriétaire et par les gestionnaires.
  const PAR_FICHE = 10, LOURD_FICHE = 5, lireFichiers = db.prepare('SELECT id, description, genre, nom, taille, mini, l, h FROM pieces_fiches WHERE fiche=? ORDER BY cree, id'), fichiersDe = (id) => lireFichiers.all(id).map((x) => ({ ...x, mini: !!x.mini }));
  const decrireFichier = (t) => { const d = nettoyerTexte(t).replace(/\n+/g, ' '); if (d.length > 200) throw new Refus(422, 'Cette description est trop longue : 200 caractères au plus.'); return d; };
  async function recevoirFichier(req, g, q, url) {
    if (!q.fiche) throw new Refus(403, 'Ajoutez votre fiche d’abord.'); const description = decrireFichier(url.searchParams.get('texte') || '');
    const x = await recueillir(req, url, `f${q.fiche.id}`, { d: path.join(PIECES, String(g.id)), genres: ['image', 'fichier'], lourd: LOURD_FICHE, serie: true, avant: (taille) => { if (lireFichiers.all(q.fiche.id).length >= PAR_FICHE) throw new Refus(422, `${PAR_FICHE} fichiers au plus par fiche. Effacez-en un pour ajouter celui-ci.`); placePour(g, taille); } });
    try {
      if (x.genre === 'fichier' && x.vrai !== 'application/pdf') throw new Refus(422, `« ${x.nom} » n’est ni une image ni un PDF.`);
      db.prepare('INSERT INTO pieces_fiches (id,fiche,groupe,description,genre,type,nom,taille,mini,tmini,l,h,cree) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(x.id, q.fiche.id, g.id, description, x.genre, x.vrai, x.nom, x.taille, x.mini, x.tmini, x.l, x.h, Date.now());
    } catch (e) { fs.rmSync(x.chemin, { force: true }); if (/FOREIGN KEY/.test(e.message)) throw new Refus(404, 'Cette fiche n’existe plus.'); throw e; }
    gensChanges(g.id); return { id: x.id, fichiers: fichiersDe(q.fiche.id) };
  }
  const effacerFichiers = (g, l) => { for (const x of l) { db.prepare('DELETE FROM pieces_fiches WHERE id=?').run(x.id); fs.rm(path.join(PIECES, String(g.id), x.id), { force: true }, () => {}); } };
  /** Photo d'une info : déposée avant la publication, rattachée quand l'info est enregistrée. Celles qui n'ont servi à rien partent au bout d'un jour. */
  async function recevoirPhotoInfo(req, g, q, site, url) {
    effacerPhotosInfo(db.prepare('SELECT id, groupe FROM photos_infos WHERE info IS NULL AND cree<?').all(Date.now() - 86400000)); if (db.prepare('SELECT COUNT(*) n FROM photos_infos WHERE groupe=? AND info IS NULL').get(g.id).n >= 60) throw new Refus(429, 'Trop de photos en attente. Publiez d’abord cette info.');
    const x = await recueillir(req, url, q.fiche ? `f${q.fiche.id}` : `g${site?.id ?? g.id}`, { d: path.join(PIECES, String(g.id)), genres: ['image'], lourd: 15, serie: true, avant: (taille) => placePour(g, taille) });
    try { db.prepare('INSERT INTO photos_infos (id,groupe,type,nom,taille,mini,tmini,l,h,cree) VALUES (?,?,?,?,?,?,?,?,?,?)').run(x.id, g.id, x.type, x.nom, x.taille, x.mini, x.tmini, x.l, x.h, Date.now()); } catch (e) { fs.rmSync(x.chemin, { force: true }); if (/FOREIGN KEY/.test(e.message)) throw new Refus(404, 'Ce groupe n’existe plus.'); throw e; }
    return { id: x.id, l: x.l, h: x.h, mini: !!x.mini, legende: '' };
  }
  async function recevoirPiece(req, g, q, site, url) {
    pourOctets(req); if (!q.fiche && !q.site) throw new Refus(403, 'Ajoutez votre fiche pour participer à la discussion.');
    const x = await recueillir(req, url, q.fiche ? `f${q.fiche.id}` : `s${site.id}`, { d: path.join(PIECES, String(g.id)), genres: ['image', 'voix', 'fichier', 'video'], lourd: 15, avant: (taille) => placePour(g, taille) });
    try {
      if (!db.prepare('SELECT 1 FROM groupes WHERE id=?').get(g.id)) throw new Refus(404, 'Ce groupe n’existe plus.');
      return transaction(() => {
        const n = Number(db.prepare('INSERT INTO messages (groupe,fiche,site,texte,cree) VALUES (?,(SELECT id FROM fiches WHERE id=?),?,?,?)').run(g.id, q.fiche?.id ?? null, q.fiche ? 0 : 1, x.texte, Date.now()).lastInsertRowid);
        db.prepare('INSERT INTO pieces (id,message,groupe,genre,type,nom,taille,mini,tmini,duree,l,h,onde) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(x.id, n, g.id, x.genre, x.type, x.nom, x.taille, x.mini, x.tmini, x.duree, x.l, x.h, x.onde); return n;
      });
    } catch (e) { fs.rmSync(x.chemin, { force: true }); throw e; }
  }
  function envoyerPiece(req, res, g, id, mini, url) {
    const x = db.prepare('SELECT * FROM pieces WHERE id=? AND groupe=?').get(id, g.id); if (!x) throw new Refus(404, 'Ce fichier a été effacé.'); servirPiece(req, res, x, path.join(PIECES, String(g.id), x.id), mini, url);
  }
  function servirPiece(req, res, x, chemin, mini, url, prive) {
    if (mini && !x.mini) throw new Refus(404, 'Ce fichier a été effacé.');
    const joint = !mini && ((x.genre === 'fichier' && !x.type.startsWith('video/')) || url.searchParams.has('telecharger')), sur = x.nom.normalize('NFD').replace(/[^\x20-\x7e]|["\\]/g, '');
    envoyerFichier(req, res, { chemin, debut: mini ? 0 : x.mini, taille: mini ? x.mini : x.taille - x.mini, type: mini ? x.tmini : x.type, etag: `"${x.id.slice(0, 16)}${mini ? 'm' : ''}"`, cache: prive ? 'private, no-store, no-transform' : 'private, max-age=604800, immutable, no-transform',
      plus: { 'Content-Security-Policy': x.type === 'application/pdf' ? "default-src 'none'; object-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'" : "default-src 'none'; sandbox", 'Content-Disposition': `${joint ? 'attachment' : 'inline'}; filename="${sur || 'fichier'}"; filename*=UTF-8''${encodeURIComponent(x.nom).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}` } });
  }
  const oterPiece = (g, message) => { const x = db.prepare('SELECT id FROM pieces WHERE message=? AND groupe=?').get(message, g.id); if (x) fs.rm(path.join(PIECES, String(g.id), x.id), { force: true }, () => {}); };
  const modele = page.corps.toString('utf8').split(/\{\{(\w+)\}\}/);         // texte, nom, texte, nom…
  /** Page selon l'adresse et la connexion : titre et données déjà en place. */
  function composer(chemin, req) {
    const carnet = lireCarnet(req), slug = /^\/g\/([a-z0-9-]{1,60})/.exec(chemin)?.[1], v = { titre: 'Annuaires de groupe', chapo: 'Les numéros et les e-mails de votre groupe, au même endroit.', page: 'accueil', h_patience: ' hidden', h_connexion: '', h_accueil: '', h_tutos: films.length ? '' : ' hidden' };
    let depart;
    if (/^\/admin/.test(chemin)) { const a = estSite(req); depart = a ? listeSite(a) : { acces: false }; Object.assign(v, { titre: 'Administration', chapo: 'Réservée à l’administrateur du site.', page: 'admin', h_patience: '', h_connexion: ' hidden', h_accueil: ' hidden' }); }
    else if (slug) {
      const g = parSlug.get(slug); depart = g ? etat(g, voirGroupe(g, carnet, estSite(req))) : { acces: false }; v.page = 'groupe'; v.h_accueil = ' hidden';
      if (depart.acces) Object.assign(v, { titre: g.nom, chapo: g.detail || 'Annuaire privé du groupe', h_patience: '', h_connexion: ' hidden' });
    } else depart = listeAccueil(carnet);
    v.depart = JSON.stringify(depart).replace(/</g, '\\u003c');
    return Buffer.from(modele.map((x, i) => (i % 2 ? (x === 'depart' ? v.depart : html(v[x])) : x)).join(''));
  }
  function preparer(f) {
    f.etag = `"${sha(f.corps).slice(0, 20)}"`;
    if (!/font|octet/.test(f.type)) { f.br = zlib.brotliCompressSync(f.corps, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }); f.gzip = zlib.gzipSync(f.corps, { level: 9 }); }
  }
  Object.values(fichiers).forEach(preparer); chargerFilms();

  const entetes = {
    'X-Robots-Tag': 'noindex, nofollow, noarchive', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
    'Strict-Transport-Security': 'max-age=31536000', 'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=()', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin', 'X-Permitted-Cross-Domain-Policies': 'none',
    'Content-Security-Policy': "default-src 'none'; script-src 'self' 'sha256-" + crypto.createHash('sha256').update(theme).digest('base64') + "'; style-src 'self'; font-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; require-trusted-types-for 'script'; trusted-types 'none'",
  };
  const cookies = (req) => Object.fromEntries(String(req.headers.cookie || '').split(/;\s*/).map((c) => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)]; }));
  const cookie = (n, v, jours, strict) => `${n}=${v}; Path=/; HttpOnly; SameSite=${strict ? 'Strict' : 'Lax'}; Max-Age=${Math.round(jours * 86400)}${essai ? '' : '; Secure'}`;
  const adresse = (req) => String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '-');

  class Refus extends Error { constructor(statut, message, plus) { super(message); this.statut = statut; this.plus = plus; } }
  function memeOrigine(req) { let h; try { h = new URL(req.headers.origin).host; } catch { h = ''; } if (h !== req.headers.host) throw new Refus(403, 'Demande refusée.'); }
  function lireCorps(req) {
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw new Refus(415, 'Demande refusée.');
    memeOrigine(req);
    return new Promise((ok, non) => {
      let t = ''; req.setEncoding('utf8'); const trop = setTimeout(() => { non(new Refus(408, 'Demande trop lente.')); req.destroy(); }, 15000); req.on('close', () => clearTimeout(trop));
      let plein = false;                                                // trop long : on répond, on jette la suite sans la garder, et on coupe après 2 s
      req.on('data', (d) => { if (plein) return; t += d; if (t.length > 4096) { plein = true; t = ''; non(new Refus(413, 'Demande trop longue.')); setTimeout(() => req.destroy(), 2000).unref(); } });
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
  /** Les fiches du groupe, telles que « q » a le droit de les voir. Numéros et e-mails masqués : seuls leur propriétaire et les gestionnaires les reçoivent. */
  function toutes(g, q) {
    const tout = !q || q.admin || q.nomme, tait = (f) => { const p1 = p.get(f); return !p1 || (p1.masque && !tout && f !== q.fiche?.id); };
    const p = new Map(db.prepare('SELECT f.id, f.nom, f.prenom, f.gestionnaire, f.masque, p.marque photo FROM fiches f LEFT JOIN photos p ON p.fiche=f.id WHERE f.groupe=?').all(g.id).map((x) => [x.id, { id: x.id, nom: x.nom, prenom: x.prenom, telephones: [], emails: [], ...(x.gestionnaire ? { gestionnaire: true } : {}), ...(x.masque ? { masque: true } : {}), ...(x.photo ? { photo: x.photo } : {}) }]));
    for (const j of db.prepare('SELECT * FROM coord WHERE groupe=? ORDER BY rang').all(g.id)) if (tait(j.fiche)) continue; else if (j.genre === 't') p.get(j.fiche).telephones.push({ numero: j.valeur, affiche: afficherTelephone(j.valeur) }); else p.get(j.fiche).emails.push(j.valeur);
    if (q && (tout || q.fiche)) for (const x of db.prepare('SELECT fiche, COUNT(*) n FROM pieces_fiches WHERE groupe=? GROUP BY fiche').all(g.id)) if ((tout || x.fiche === q.fiche?.id) && p.has(x.fiche)) p.get(x.fiche).fichiers = x.n;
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
  const sceau = (g) => crypto.createHash('sha256').update(`faible ${g.mot}`).digest('hex').slice(0, 16);     // change avec le mot de passe : l'avertissement s'en va tout seul
  /** Au démarrage, le site essaie sur ses groupes ce qu'un inconnu tenterait d'abord. Une fois par mot de passe ; rien d'autre que « facile ou non » n'est écrit. */
  async function auditer() {
    const an = new Date().getFullYear(), fins = ['', ...[-1, 0, 1, 2].map((x) => an + x), `${an - 1}${an}`, `${an}${an + 1}`, '1', '01', '12', '123', '1234', '12345', '123456'], vus = [];
    for (const g of db.prepare('SELECT * FROM groupes').all()) {
      const v = reg(`faible:${g.id}`); if (v === sceau(g) || v === `ok ${sceau(g)}`) continue;
      const mots = g.nom.split(/\s+/), noms = [...new Set([g.nom, g.nom.replace(/\d+/g, ''), sansAccent(g.nom), mots[0], mots.at(-1)].map(lisserMdp).filter((x) => x.length > 1))], essais = [...new Set(noms.flatMap((x) => fins.map((y) => x + y)).filter((x) => x.length > 3))].slice(0, 60);
      let trouve = false; for (const x of essais) if (await bonCode(x, g.mot)) { trouve = true; break; }
      const encore = db.prepare('SELECT * FROM groupes WHERE id=?').get(g.id); if (encore?.mot === g.mot) poserReg.run(`faible:${g.id}`, trouve ? sceau(g) : `ok ${sceau(g)}`); if (trouve) vus.push(g.slug);
    }
    return vus;
  }
  function etat(g, q) {
    if (!q.acces) return { acces: false };
    return { acces: true, groupe: { slug: g.slug, nom: g.nom, detail: g.detail }, admin: q.admin, ...(q.site ? { site: true } : {}), ...(q.createur ? { createur: true } : {}), ...(q.nomme ? { nomme: true } : {}), ...((q.admin || q.nomme) && reg(`faible:${g.id}`) === sceau(g) ? { motFaible: true } : {}),
      moi: q.fiche?.id ?? null, ...(q.fiche && autresFiches(q.fiche).length ? { ailleurs: autresFiches(q.fiche).length } : {}), ...(!q.fiche && q.ailleurs ? { reprise: q.ailleurs } : {}), contacts: toutes(g, q), infos: infos(g), evenements: evenements(g), lives: lives.liste(g, q), sondages: sondages.liste(g, q), invitation: cleInvitation(g) };
  }
  function nouvelleErreurNom(g, id = 0) { const x = parNom.get(cleNom(g.nom)); return x && x.id !== id ? 'Un groupe porte déjà ce nom. Ajoutez une précision, par exemple l’année.' : null; }
  function supprimerGroupe(g) { db.prepare('DELETE FROM groupes WHERE id=?').run(g.id); db.prepare('DELETE FROM reglages WHERE cle=?').run(`faible:${g.id}`); fs.rm(path.join(PIECES, String(g.id)), { recursive: true, force: true }, () => {}); }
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
    const t = groupes.flatMap((g) => toutes(g).map((f) => ({ g, ...f }))), nt = Math.max(1, ...t.map((f) => f.telephones.length)), ne = Math.max(1, ...t.map((f) => f.emails.length)), cache = t.some((f) => f.masque);
    const col = (titre, n) => Array.from({ length: n }, (_, i) => (n > 1 ? `${titre} ${i + 1}` : titre));
    const lignes = [[...(avecGroupe ? ['Groupe'] : []), 'Nom', 'Prénom', ...col('Téléphone', nt), ...col('E-mail', ne), ...(cache ? ['Visibilité'] : [])],
      ...t.map((f) => [...(avecGroupe ? [f.g.nom] : []), f.nom, f.prenom, ...col('', nt).map((_, i) => f.telephones[i]?.affiche || ''), ...col('', ne).map((_, i) => f.emails[i] || ''), ...(cache ? [f.masque ? 'Gestionnaires seulement' : 'Tout le groupe'] : [])])];
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${nom}.csv"` });
    res.end('\ufeff' + lignes.map((l) => l.map(cel).join(';')).join('\r\n') + '\r\n');
  }

  const sondages = ouvrirSondages({ db, essai, Refus, limiteur, nettoyerTexte, diffuser });
  const lives = ouvrirLives({ db, dossier, essai, Refus, limiteur, nettoyerTexte, diffuser, envoyerFichier, recueillir, servirPiece, adresse, memeOrigine, voir: (req, slug) => { const g = parSlug.get(slug); return g ? { g, q: voirGroupe(g, lireCarnet(req), estSite(req)) } : null; } });

  async function api(req, res, url) {
    const json = (o, statut = 200, plus = {}) => { res.writeHead(statut, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...plus }); res.end(JSON.stringify(o)); };
    const m = req.method, p = url.pathname, ip = adresse(req), carnet = lireCarnet(req);
    if (!['GET', 'POST', 'PUT', 'DELETE'].includes(m)) throw new Refus(405, 'Demande refusée.');
    const corps = m === 'GET' || (m === 'POST' && /^\/api\/g\/[a-z0-9-]{1,60}(?:\/pieces|\/fichiers|\/infos\/photos|\/lives\/\d{1,12}\/(?:pieces|documents))$/.test(p)) || (m === 'PUT' && /^\/api\/g\/[a-z0-9-]{1,60}\/photo$/.test(p)) ? {} : await lireCorps(req);      // une pièce jointe est lue au fil de l'eau, plus loin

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
      if (r === 'm' && !corps.invitation) { const v = mdpPrevisible(corps.motdepasse, [g.nom]) ? sceau(g) : `ok ${sceau(g)}`; if (reg(`faible:${g.id}`) !== v) poserReg.run(`faible:${g.id}`, v); }     // seul moment où le site voit ce mot de passe : il ne garde que « facile ou non »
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
    if (m === 'GET' && a === '/export.csv') { exiger(q.acces); exiger(q.admin); return csv(res, `contacts-${g.slug}`, [g]); }          // les gestionnaires seulement : la liste contient aussi les infos masquées
    if (m === 'POST' && a === '/sortir') { const c = { ...carnet }; delete c[g.id]; return rendre(c); }

    exiger(q.acces);
    if (/^\/lives(\/|$)/.test(a)) return await lives.route({ m, a, g, q, corps, req, res, json, site, url });
    if (/^\/sondages(\/|$)/.test(a)) return await sondages.route({ m, a, g, q, corps, res, json });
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
      gensChanges(g.id); return rendre(avecFiche(carnet, g, parId.get(id, g.id)), 201);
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
        db.prepare('INSERT INTO photos (fiche,type,marque,corps) SELECT ?,type,marque,corps FROM photos WHERE fiche=?').run(lastInsertRowid, source.id); poserValeurs(g, lastInsertRowid, f); return lastInsertRowid;
      });
      gensChanges(g.id); return rendre(avecFiche(carnet, g, parId.get(id, g.id)), 201);
    }
    if (m === 'POST' && a === '/gerer') {                                // gestionnaire nommé : ouvre son rôle avec son code personnel
      if (!q.nomme) throw new Refus(403, 'Cette action est réservée.');
      await exigerCode(q.fiche, corps.codeActuel, ip, 'codeActuel');
      return rendre(avecGestion(carnet, g));
    }

    // ---- discussion : lire pour tous les membres, écrire avec sa fiche (le nom affiché est toujours le vrai)
    if (m === 'GET' && a === '/messages') { const avant = Number(/^\d{1,15}$/.exec(url.searchParams.get('avant') || '')?.[0]); return json({ ...messages(g, avant), ...(avant ? {} : { infos: infos(g), evenements: evenements(g), lives: lives.liste(g, q), sondages: sondages.liste(g, q), vus: vus(g) }) }); }
    if (m === 'GET' && a === '/infos') return json({ infos: infos(g) });
    if (m === 'GET' && a === '/evenements') return json({ evenements: evenements(g) });
    const ag = m === 'GET' && /^\/agenda\/(evenement|live)-([\w-]{1,40})\.ics$/.exec(a);
    if (ag) { const x = ag[1] === 'live' ? lives.liste(g, q).find((y) => String(y.id) === ag[2] && y.etat === 'prevu' && y.prevu) : evenements(g).find((y) => String(y.id) === ag[2]); if (!x) throw new Refus(404, 'Introuvable.'); return agenda(res, g, { ...x, uid: `${ag[1]}-${x.id}`, ...(ag[1] === 'live' ? { titre: `Live : ${x.titre}`, debut: x.prevu, fin: null, lieu: `https://${req.headers.host}/g/${g.slug}`, texte: '' } : {}) }); }
    if (m === 'GET' && a === '/gens') return json({ contacts: toutes(g, q) });
    if (m === 'POST' && a === '/infos/vues') {                         // qui a vu une info ; son auteur n'est pas compté
      if (!q.fiche) throw new Refus(403, 'Ajoutez votre fiche d’abord.');
      const vues = (Array.isArray(corps.infos) ? corps.infos : []).filter(Number.isSafeInteger).slice(0, 50).filter((id) => db.prepare('INSERT OR IGNORE INTO vus_infos (info,fiche,quand) SELECT id,?,? FROM infos WHERE id=? AND groupe=? AND fiche IS NOT ?').run(q.fiche.id, Date.now(), id, g.id, q.fiche.id).changes);
      if (vues.length) diffuser(g, 'infovues', { fiche: q.fiche.id, infos: vues }); return json({ ok: true });
    }
    const pr = m === 'PUT' && /^\/evenements\/(\d{1,9})\/moi$/.exec(a);        // « Je participe » : chacun pour soi
    if (pr) {
      if (!q.fiche) throw new Refus(403, 'Ajoutez d’abord votre fiche.'); if (typeof corps.la !== 'boolean') throw new Refus(422, 'Réponse attendue : oui ou non.');
      const x = db.prepare('SELECT * FROM evenements WHERE id=? AND groupe=?').get(Number(pr[1]), g.id); if (!x) throw new Refus(404, 'Cet événement n’existe plus.'); if ((x.fin || x.debut + JOUR / 2) < Date.now()) throw new Refus(422, 'Cet événement est passé.'); const k = `p${q.fiche.id}`; if (vite.bloque(k)) throw new Refus(429, 'Trop de changements d’un coup. Attendez quelques secondes.'); vite.noter(k);
      const n = corps.la ? db.prepare('INSERT OR IGNORE INTO participe (evenement,fiche,cree) VALUES (?,?,?)').run(x.id, q.fiche.id, Date.now()) : db.prepare('DELETE FROM participe WHERE evenement=? AND fiche=?').run(x.id, q.fiche.id); if (n.changes) diffuser(g, 'evenements', {}); return json({ evenements: evenements(g) });
    }
    if (m === 'PUT' && a === '/visibilite') {                          // chacun masque ou montre ses propres infos, personne ne le fait pour lui
      if (!q.fiche) throw new Refus(403, 'Ajoutez votre fiche d’abord.'); if (typeof corps.masque !== 'boolean') throw new Refus(422, 'Demande refusée.');
      const k = `p${q.fiche.id}`; if (vite.bloque(k)) throw new Refus(429, 'Trop de changements d’un coup. Attendez quelques secondes.'); vite.noter(k);
      db.prepare('UPDATE fiches SET masque=? WHERE id=?').run(corps.masque ? 1 : 0, q.fiche.id); gensChanges(g.id); return json({ contacts: toutes(g, q) });
    }
    if (m === 'PUT' && a === '/photo') {                               // sa photo de profil, la même dans tous ses groupes
      if (!q.fiche) throw new Refus(403, 'Ajoutez votre fiche d’abord.'); const k = `p${q.fiche.id}`; if (vite.bloque(k)) throw new Refus(429, 'Trop de changements d’un coup. Attendez quelques secondes.'); vite.noter(k);
      const x = await lirePortrait(req), marque = crypto.randomBytes(8).toString('hex'), siennes = [q.fiche, ...autresFiches(q.fiche)].filter((p1) => parId.get(p1.id, p1.groupe));
      transaction(() => { for (const p1 of siennes) db.prepare('INSERT INTO photos (fiche,type,marque,corps) VALUES (?,?,?,?) ON CONFLICT(fiche) DO UPDATE SET type=excluded.type, marque=excluded.marque, corps=excluded.corps').run(p1.id, x.type, marque, x.corps); }); siennes.forEach((p1) => gensChanges(p1.groupe)); return json({ contacts: toutes(g, q) });
    }
    const po = /^\/photo\/(\d{1,15})$/.exec(a), sujet = po && parId.get(Number(po[1]), g.id);
    if (po && m === 'GET') {
      const x = sujet && db.prepare('SELECT * FROM photos WHERE fiche=?').get(sujet.id); if (!x) throw new Refus(404, 'Pas de photo.');
      res.writeHead(200, { 'Content-Type': x.type, 'Content-Length': x.corps.length, 'Cache-Control': url.searchParams.get('v') === x.marque ? 'private, max-age=31536000, immutable, no-transform' : 'private, no-store', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Content-Disposition': 'inline' }); return res.end(x.corps);
    }
    if (po && m === 'DELETE') {                                          // la sienne partout ; un gestionnaire peut retirer celle d'un membre de son groupe
      if (!sujet) throw new Refus(404, 'Cette fiche n’existe plus.'); const mienne = q.fiche?.id === sujet.id; if (!mienne && !q.admin) throw new Refus(403, 'Cette action est réservée.');
      const l = mienne ? [sujet, ...autresFiches(sujet)] : [sujet]; for (const p1 of l) { db.prepare('DELETE FROM photos WHERE fiche=?').run(p1.id); gensChanges(p1.groupe); } return json({ contacts: toutes(g, q) });
    }
    if (m === 'GET' && a === '/direct') return relier(req, res, g, ip);
    if (m === 'POST' && a === '/messages') {
      if (!q.fiche && !q.site) throw new Refus(403, 'Ajoutez votre fiche pour participer à la discussion.');
      const t = nettoyerTexte(corps.texte), k = q.fiche ? `f${q.fiche.id}` : `s${site.id}`;
      if (!t) throw new Refus(422, 'Écrivez un message.');
      if (t.length > LONG) throw new Refus(422, `Ce message est trop long : ${LONG} caractères au plus.`);
      if (vite.bloque(k) || beaucoup.bloque(k)) throw new Refus(429, 'Trop de messages d’un coup. Attendez quelques secondes.');
      vite.noter(k); beaucoup.noter(k);
      const id = Number(db.prepare('INSERT INTO messages (groupe,fiche,site,texte,cree) VALUES (?,?,?,?,?)').run(g.id, q.fiche?.id ?? null, q.fiche ? 0 : 1, t, Date.now()).lastInsertRowid);
      db.prepare('DELETE FROM messages WHERE groupe=? AND id<=(SELECT id FROM messages WHERE groupe=? ORDER BY id DESC LIMIT 1 OFFSET ?) AND id NOT IN (SELECT message FROM pieces WHERE groupe=?)').run(g.id, g.id, GARDES, g.id);
      const o = enMessage(db.prepare(`${LIRE} AND m.id=?`).get(g.id, id)); diffuser(g, 'message', o); if (q.fiche) noterVu(g, q.fiche.id, id); return json(o, 201);
    }
    if (m === 'POST' && a === '/pieces') {
      const id = await recevoirPiece(req, g, q, site, url), o = enMessage(db.prepare(`${LIRE} AND m.id=?`).get(g.id, id)); diffuser(g, 'message', o); if (q.fiche) noterVu(g, q.fiche.id, id); return json(o, 201);
    }
    if (m === 'GET' && a === '/pieces') {                              // onglet « Fichiers » : tout ce qui a été envoyé, le plus récent d'abord
      const u = url.searchParams, entier = (n) => Number(/^\d{1,15}$/.exec(u.get(n) || '')?.[0]) || 0, genre = u.get('genre'), de = entier('de'), mots = simplifier(String(u.get('q') || '').slice(0, 80)).split(/\s+/).filter(Boolean).slice(0, 6);
      const ou = [], v = []; if (de) { ou.push('m.fiche=?'); v.push(de); } for (const x of mots) { ou.push("simple(p.nom || ' ' || COALESCE(m.texte,'')) LIKE ? ESCAPE '!'"); v.push(`%${x.replace(/[!%_]/g, '!$&')}%`); }
      const cond = ou.map((x) => ` AND ${x}`).join(''), un = ['image', 'voix', 'fichier', 'video'].includes(genre), SORTE = "CASE WHEN p.type LIKE 'video/%' THEN 'video' ELSE p.genre END";
      const l = db.prepare(`${LIRE} AND p.id IS NOT NULL AND m.id<?${cond}${un ? ` AND ${SORTE}=?` : ''} ORDER BY m.id DESC LIMIT ?`).all(g.id, entier('avant') || Number.MAX_SAFE_INTEGER, ...v, ...(un ? [genre] : []), PAGE + 1);
      const combien = Object.fromEntries(db.prepare(`SELECT ${SORTE} genre, COUNT(*) n FROM pieces p JOIN messages m ON m.id=p.message WHERE p.groupe=?${cond} GROUP BY 1`).all(g.id, ...v).map((x) => [x.genre, x.n]));
      const auteurs = db.prepare('SELECT f.id, f.nom, f.prenom, COUNT(*) n FROM pieces p JOIN messages m ON m.id=p.message JOIN fiches f ON f.id=m.fiche WHERE p.groupe=? GROUP BY f.id ORDER BY f.nom, f.prenom').all(g.id);
      return json({ pieces: l.slice(0, PAGE).map(enMessage), reste: l.length > PAGE, combien, auteurs });
    }
    const pi = /^\/infos\/photos\/([0-9a-f]{32})(\/mini)?$/.exec(a); if (pi && m === 'GET') { const x = db.prepare('SELECT * FROM photos_infos WHERE id=? AND groupe=?').get(pi[1], g.id); if (!x) throw new Refus(404, 'Cette photo a été effacée.'); return servirPiece(req, res, { ...x, genre: 'image' }, path.join(PIECES, String(g.id), x.id), !!pi[2], url); }
    const pj = /^\/pieces\/([0-9a-f]{32})(\/mini)?$/.exec(a); if (pj && m === 'GET') return envoyerPiece(req, res, g, pj[1], !!pj[2], url);
    if (m === 'POST' && a === '/vu') {                                 // seul un message qui existe dans ce groupe peut être marqué
      const o = q.fiche && Number.isSafeInteger(corps.message) && db.prepare('SELECT MAX(id) id FROM messages WHERE groupe=? AND id<=?').get(g.id, corps.message);
      if (o?.id) noterVu(g, q.fiche.id, o.id); return json({ ok: !!o?.id });
    }
    if (m === 'POST' && a === '/ecrit') {                              // « Soa écrit… » : transmis aux pages ouvertes, jamais enregistré
      const k = q.fiche && `f${q.fiche.id}`, autres = [...liaisons].filter((l) => l.groupe === g.id && l.req.headers.cookie !== req.headers.cookie).length;
      if (k && !signes.bloque(k)) { signes.noter(k); diffuser(g, 'ecrit', { fiche: q.fiche.id, prenom: q.fiche.prenom, ...(corps.voix === true ? { voix: true } : {}) }); }
      return json({ autres });
    }
    const re = /^\/messages\/(\d{1,15})\/reaction$/.exec(a);
    if (re && m === 'PUT') {
      if (!q.fiche) throw new Refus(403, 'Enregistrez-vous dans le groupe pour réagir.');
      const id = db.prepare('SELECT id FROM messages WHERE id=? AND groupe=?').get(Number(re[1]), g.id)?.id, k = `r${q.fiche.id}`; if (!id) throw new Refus(404, 'Ce message a été effacé.');
      if (corps.genre && !REACTIONS.includes(corps.genre)) throw new Refus(422, 'Cette réaction n’existe pas.'); if (reagir.bloque(k)) throw new Refus(429, 'Trop de réactions d’un coup. Attendez une minute.'); reagir.noter(k);
      if (corps.genre) db.prepare('INSERT INTO reactions (message,fiche,genre,cree) VALUES (?,?,?,?) ON CONFLICT(message,fiche) DO UPDATE SET genre=excluded.genre').run(id, q.fiche.id, corps.genre, Date.now()); else db.prepare('DELETE FROM reactions WHERE message=? AND fiche=?').run(id, q.fiche.id);
      const o = { id, reactions: reactions(id) }; diffuser(g, 'reaction', o); return json(o);
    }
    const w = /^\/messages\/(\d{1,15})$/.exec(a);
    if (w && (m === 'DELETE' || m === 'PUT')) {                          // chacun modifie ou efface ses propres messages ; personne ne touche à ceux des autres, pas même un gestionnaire
      const o = db.prepare('SELECT * FROM messages WHERE id=? AND groupe=?').get(Number(w[1]), g.id), sien = o && (o.site ? !!q.site : !!q.fiche && o.fiche === q.fiche.id);
      if (o && !sien) throw new Refus(403, `Vous pouvez ${m === 'PUT' ? 'modifier' : 'effacer'} seulement vos messages.`);
      if (m === 'DELETE') { if (o) { oterPiece(g, o.id); db.prepare('DELETE FROM messages WHERE id=?').run(o.id); diffuser(g, 'efface', { id: o.id }); } return json({ ok: true }); }
      if (!o) throw new Refus(404, 'Ce message a été effacé.');
      const t = nettoyerTexte(corps.texte), k = `m${o.fiche || 's'}`; if (!t && !db.prepare('SELECT 1 FROM pieces WHERE message=?').get(o.id)) throw new Refus(422, 'Écrivez un message.');
      if (t.length > LONG) throw new Refus(422, `Ce message est trop long : ${LONG} caractères au plus.`); if (vite.bloque(k)) throw new Refus(429, 'Trop de changements d’un coup. Attendez quelques secondes.'); vite.noter(k);
      if (t !== o.texte) db.prepare('UPDATE messages SET texte=?, modifie=? WHERE id=?').run(t, Date.now(), o.id);
      const n = enMessage(db.prepare(`${LIRE} AND m.id=?`).get(g.id, o.id)); if (t !== o.texte) diffuser(g, 'modifie', n); return json(n);
    }

    if (m === 'POST' && a === '/fichiers') return json(await recevoirFichier(req, g, q, url), 201);
    const fl = /^\/fiche\/(\d{1,9})\/fichiers$/.exec(a); if (fl && m === 'GET') { const p1 = parId.get(Number(fl[1]), g.id); if (!p1 || (q.fiche?.id !== p1.id && !q.admin)) throw new Refus(403, 'Ces fichiers sont réservés aux gestionnaires.'); return json({ fichiers: fichiersDe(p1.id) }); }
    const fi = /^\/fichiers\/([0-9a-f]{32})(\/mini)?$/.exec(a);
    if (fi) {                                                          // propriétaire ou gestionnaire ; pour les autres, comme s'il n'existait pas
      const y = db.prepare('SELECT * FROM pieces_fiches WHERE id=? AND groupe=?').get(fi[1], g.id); if (!y || (q.fiche?.id !== y.fiche && !q.admin)) throw new Refus(404, 'Ce fichier n’est pas disponible.');
      if (m === 'GET') return servirPiece(req, res, { ...y, genre: 'image' }, path.join(PIECES, String(g.id), y.id), !!fi[2], url, true); if (fi[2] || !['PUT', 'DELETE'].includes(m)) throw new Refus(404, 'Introuvable.');
      if (m === 'PUT') db.prepare('UPDATE pieces_fiches SET description=? WHERE id=?').run(decrireFichier(corps.description), y.id); else { effacerFichiers(g, [y]); gensChanges(g.id); } return json({ fichiers: fichiersDe(y.fiche) });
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
        effacerFichiers(g, lireFichiers.all(p0.id)); db.prepare('DELETE FROM fiches WHERE id=?').run(p0.id); gensChanges(g.id);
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
      transaction(() => { for (const p1 of [p0, ...autres]) { db.prepare('UPDATE fiches SET nom=?,prenom=?,modifie=? WHERE id=?').run(f.nom, f.prenom, Date.now(), p1.id); poserValeurs({ id: p1.groupe }, p1.id, f); gensChanges(p1.groupe); } });
      return rendre(mienne ? avecFiche(carnet, g, parId.get(p0.id, g.id)) : carnet);
    }

    // ---- gestion du groupe -------------------------------------------------------------
    exiger(q.admin);
    const y = /^\/gestionnaires\/(\d{1,9})$/.exec(a);
    if (y && ['PUT', 'DELETE'].includes(m)) {
      const p1 = parId.get(Number(y[1]), g.id); if (!p1) throw new Refus(404, 'Cette fiche n’existe plus.');
      db.prepare('UPDATE fiches SET gestionnaire=? WHERE id=?').run(m === 'PUT' ? 1 : 0, p1.id); gensChanges(g.id);
      return rendre(carnet);
    }
    if (m === 'POST' && a === '/infos/photos') return json(await recevoirPhotoInfo(req, g, q, site, url), 201);
    const z = /^\/infos(?:\/(\d{1,9}))?$/.exec(a);                      // infos importantes : ici, l'accès de gestionnaire est déjà exigé
    if (z) {
      const ancienne = z[1] && db.prepare('SELECT * FROM infos WHERE id=? AND groupe=?').get(Number(z[1]), g.id);
      if (z[1] ? !['PUT', 'DELETE'].includes(m) : m !== 'POST') throw new Refus(404, 'Introuvable.');
      if (z[1] && !ancienne) throw new Refus(404, 'Cette information n’existe plus.');
      const photosDe = () => db.prepare('SELECT id, groupe, legende FROM photos_infos WHERE info=? ORDER BY rang, id').all(ancienne.id);
      if (m === 'DELETE') { effacerPhotosInfo(photosDe()); db.prepare('DELETE FROM infos WHERE id=?').run(ancienne.id); }
      else {
        const voulues = photosVoulues(g, corps, ancienne?.id), i = verifierInfo(corps, voulues.length > 0), t = Date.now(), poser = (info) => voulues.forEach((p, k) => db.prepare('UPDATE photos_infos SET info=?, rang=?, legende=? WHERE id=?').run(info, k, p.legende, p.id));
        if (ancienne) { const avant = photosDe(), gardees = new Set(voulues.map((p) => p.id)); effacerPhotosInfo(avant.filter((p) => !gardees.has(p.id))); poser(ancienne.id); if (voulues.some((p) => !avant.some((x) => x.id === p.id))) db.prepare('DELETE FROM vus_infos WHERE info=?').run(ancienne.id); }
        if (ancienne) { db.prepare('UPDATE infos SET titre=?, texte=?, modifie=? WHERE id=?').run(i.titre, i.texte, t, ancienne.id); if (i.titre !== ancienne.titre || i.texte !== ancienne.texte) db.prepare('DELETE FROM vus_infos WHERE info=?').run(ancienne.id); }      // texte changé : à relire par tous
        else {
          if (infos(g).length >= 50) throw new Refus(422, 'Il y a déjà 50 informations. Supprimez les plus anciennes.');
          poser(Number(db.prepare('INSERT INTO infos (groupe,fiche,titre,texte,cree,modifie) VALUES (?,?,?,?,?,?)').run(g.id, q.fiche?.id ?? null, i.titre, i.texte, t, t).lastInsertRowid));
        }
      }
      diffuser(g, 'infos', {}); return rendre(carnet, m === 'POST' ? 201 : 200);
    }
    const ev = /^\/evenements(?:\/(\d{1,9}))?$/.exec(a);                 // programme : écrit par les gestionnaires
    if (ev) {
      const ancien = ev[1] && db.prepare('SELECT * FROM evenements WHERE id=? AND groupe=?').get(Number(ev[1]), g.id);
      if (ev[1] ? !['PUT', 'DELETE'].includes(m) : m !== 'POST') throw new Refus(404, 'Introuvable.');
      if (ev[1] && !ancien) throw new Refus(404, 'Cet événement n’existe plus.');
      if (m === 'DELETE') db.prepare('DELETE FROM evenements WHERE id=?').run(ancien.id);
      else {
        const v = verifierEvenement(corps, ancien), t = Date.now(), x = [v.titre, v.lieu, v.texte, v.debut, v.fin, v.journee];
        if (ancien) db.prepare('UPDATE evenements SET titre=?, lieu=?, texte=?, debut=?, fin=?, journee=?, modifie=? WHERE id=?').run(...x, t, ancien.id);
        else {
          if (db.prepare('SELECT count(*) n FROM evenements WHERE groupe=? AND debut>?').get(g.id, t - JOUR).n >= 100) throw new Refus(422, 'Il y a déjà 100 événements à venir. Supprimez-en pour en ajouter.');
          db.prepare('INSERT INTO evenements (groupe,fiche,titre,lieu,texte,debut,fin,journee,cree,modifie) VALUES (?,?,?,?,?,?,?,?,?,?)').run(g.id, q.fiche?.id ?? null, ...x, t, t);
        }
      }
      diffuser(g, 'evenements', {}); return rendre(carnet, m === 'POST' ? 201 : 200);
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
        const ip = adresse(req), limite = /\/(ecrit|vu|pieces\/\w+(\/mini)?)$/.test(url.pathname) ? debitSignes : debit; if (limite.bloque(ip)) throw new Refus(429, 'Trop de demandes. Attendez une minute.');     // une classe entière partage souvent la même adresse
        limite.noter(ip); return await api(req, res, url);
      }
      if (!['GET', 'HEAD'].includes(req.method)) throw new Refus(405, 'Demande refusée.');
      if (url.pathname === '/robots.txt') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('User-agent: *\nDisallow: /\n'); }
      if (url.pathname === '/sante') { db.prepare('SELECT 1').get(); res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); return res.end(url.searchParams.has('qui') ? `ok ${process.env.NOEUD || 'a'}` : 'ok'); }
      chargerFilms();
      const accepte = String(req.headers['accept-encoding'] || ''), gardee = (e) => String(req.headers['if-none-match'] || '').replace(/^W\//, '') === e;
      if (['/', '/admin', '/admin/'].includes(url.pathname) || /^\/g\/[a-z0-9-]{1,60}\/?$/.test(url.pathname)) {
        const ip = adresse(req); if (debit.bloque(ip)) throw new Refus(429, 'Trop de demandes. Attendez une minute.'); debit.noter(ip);
        const corps = composer(url.pathname, req), etag = `"${sha(corps).slice(0, 20)}"`, br = /\bbr\b/.test(accepte), cache = { ETag: etag, Vary: 'Accept-Encoding, Cookie', 'Cache-Control': 'private, no-cache, no-transform' };
        if (gardee(etag)) { res.writeHead(304, cache); return res.end(); }
        const envoi = br ? zlib.brotliCompressSync(corps, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }) : corps;
        res.writeHead(200, { ...cache, 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': envoi.length, ...(br ? { 'Content-Encoding': 'br' } : {}) });
        return res.end(req.method === 'HEAD' ? undefined : envoi);
      }
      if (Object.hasOwn(videos, url.pathname)) return envoyerFichier(req, res, { ...videos[url.pathname], cache: url.searchParams.has('v') ? 'public, max-age=31536000, immutable, no-transform' : 'no-cache, no-transform' });
      const f = Object.hasOwn(fichiers, url.pathname) ? fichiers[url.pathname] : null;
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

  /** Fichiers envoyés : un second nom sur le même disque, sans place en plus. Un fichier effacé du site y reste 30 jours, comme les copies de la base. */
  function sauvegarderFichiers(vers) {
    const lire = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
    for (const g of lire(PIECES).filter((x) => x.isDirectory())) for (const f of lire(path.join(PIECES, g.name)).filter((x) => x.isFile() && !x.name.endsWith('.tmp'))) { const a = path.join(PIECES, g.name, f.name), b = path.join(vers, g.name, f.name); if (fs.existsSync(b)) continue; fs.mkdirSync(path.dirname(b), { recursive: true, mode: 0o700 }); try { fs.linkSync(a, b); } catch (e) { process.stderr.write(`[sauvegarde] ${e.code}\n`); } }
    for (const g of lire(vers).filter((x) => x.isDirectory())) for (const f of lire(path.join(vers, g.name))) { const b = path.join(vers, g.name, f.name), i = fs.statSync(b); if (i.nlink === 1 && Date.now() - i.ctimeMs > 30 * JOUR) fs.rmSync(b); }
  }
  function sauvegarder() {                       // une copie par jour, 30 jours
    const d = path.join(dossier, 'sauvegardes'); fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    const f = path.join(d, `annuaire-${new Date().toISOString().slice(0, 10)}.db`);
    fs.rmSync(f, { force: true }); db.prepare('VACUUM INTO ?').run(f);
    for (const n of fs.readdirSync(d).filter((x) => /^annuaire-[\d-]+\.db$/.test(x)).sort().slice(0, -30)) fs.rmSync(path.join(d, n));
    sauvegarderFichiers(path.join(d, 'fichiers'));
    // un groupe resté sans aucune fiche pendant 30 jours est effacé (jamais le premier)
    db.prepare('DELETE FROM groupes WHERE cree<? AND id<>? AND NOT EXISTS (SELECT 1 FROM fiches WHERE groupe=groupes.id) AND NOT EXISTS (SELECT 1 FROM messages WHERE groupe=groupes.id)').run(Date.now() - 30 * JOUR, Number(reg('principal') || 0));
    return f;
  }
  return { lives, sondages, monter: lives.monter, fermer: () => { lives.fermer(); sondages.fermer(); ecrireVus(); arret = true; for (const l of liaisons) l.res.end(); }, ecrireVus, debloquer: () => { for (const l of [vite, beaucoup, parHeure, reagir]) l.vider(); lives.debloquer(); sondages.debloquer(); }, liaisons, poserSite: async (nom, mdp) => { const e = await empreinte(mdp); db.prepare('INSERT INTO admins (identifiant,mot,cree) VALUES (?,?,?) ON CONFLICT(identifiant) DO UPDATE SET mot=excluded.mot').run(nom.toLowerCase(), e, Date.now()); }, repondre, db, reg, sceau, auditer, sauvegarder, sauvegarderFichiers, poserMot: async (id, m) => db.prepare('UPDATE groupes SET mot=? WHERE id=?').run(await empreinte(lisserMdp(m)), id), principal, nouveauCode, poserGestion: async (g, c) => db.prepare('UPDATE groupes SET gestion=? WHERE id=?').run(await empreinte(lisserMdp(c)), g.id), choisirPrincipal: (slug) => poserReg.run('principal', String(parSlug.get(slug).id)) };
}

module.exports = { creer, telephone, afficherTelephone, verifier, refuserCode, mdpFaible, mdpPrevisible, verifierGroupe, slugDe };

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
  for (const h of ['127.0.0.1', '::1']) http.createServer({ requestTimeout: 900000, headersTimeout: 10000, keepAliveTimeout: 125000 }, app.repondre).on('upgrade', app.monter).listen(port, h);
  const copie = () => { try { app.sauvegarder(); } catch (e) { process.stderr.write(`[sauvegarde] ${e.message}\n`); } };
  copie(); setInterval(copie, JOUR / 4); setTimeout(() => app.auditer().catch((e) => process.stderr.write(`[audit] ${e.message}\n`)), 20000).unref();
  process.on('SIGTERM', () => { app.fermer(); process.exit(0); });
  console.log(`annuaires de groupe : port ${port}`);
}
