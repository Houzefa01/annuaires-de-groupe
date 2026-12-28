'use strict';
// Sondages et votes du groupe : un membre propose, un gestionnaire autorise, chacun répond ou ignore, l'auteur exporte le résultat.
// Sondage : le résultat se voit dès qu'on a répondu. Vote : il reste caché à tous, auteur compris, jusqu'à la clôture.
// Réponses anonymes : la voix est rangée sans nom ni heure, sous un numéro tiré au hasard ; on sait seulement qui a déjà répondu.
const crypto = require('node:crypto'), rapport = require('./rapport');
const JOUR = 86400000, DUREES = [0, 1, 3, 7, 14, 30], MAX_CHOIX = 10, ZONE = 'Indian/Antananarivo';

module.exports = function ouvrirSondages({ db, essai, Refus, limiteur, nettoyerTexte, diffuser }) {
  db.exec(`CREATE TABLE IF NOT EXISTS sondages (id INTEGER PRIMARY KEY AUTOINCREMENT, groupe INTEGER NOT NULL REFERENCES groupes(id) ON DELETE CASCADE, fiche INTEGER REFERENCES fiches(id) ON DELETE SET NULL, auteur TEXT NOT NULL,
      genre TEXT NOT NULL CHECK (genre IN ('sondage','vote')), etat TEXT NOT NULL CHECK (etat IN ('demande','refuse','ouvert','clos')), question TEXT NOT NULL, texte TEXT NOT NULL, choix TEXT NOT NULL, multiple INTEGER NOT NULL, anonyme INTEGER NOT NULL,
      jours INTEGER NOT NULL, cree INTEGER NOT NULL, debut INTEGER, fin INTEGER, clos INTEGER, resultat TEXT);
    CREATE INDEX IF NOT EXISTS sondages_groupe ON sondages (groupe, id); CREATE INDEX IF NOT EXISTS sondages_fiche ON sondages (fiche); CREATE INDEX IF NOT EXISTS sondages_fin ON sondages (etat, fin);
    CREATE TABLE IF NOT EXISTS voix (id TEXT PRIMARY KEY, sondage INTEGER NOT NULL REFERENCES sondages(id) ON DELETE CASCADE, fiche INTEGER REFERENCES fiches(id) ON DELETE CASCADE, choix INTEGER NOT NULL) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS voix_sondage ON voix (sondage, choix); CREATE INDEX IF NOT EXISTS voix_fiche ON voix (fiche);
    CREATE TABLE IF NOT EXISTS votants (sondage INTEGER NOT NULL REFERENCES sondages(id) ON DELETE CASCADE, fiche INTEGER NOT NULL, repondu INTEGER NOT NULL, PRIMARY KEY (sondage, fiche)) WITHOUT ROWID`);      // fiche sans renvoi : une personne partie a quand même répondu
  const un = db.prepare('SELECT * FROM sondages WHERE id=? AND groupe=?'), sien = db.prepare('SELECT repondu FROM votants WHERE sondage=? AND fiche=?'), miens = db.prepare('SELECT choix FROM voix WHERE sondage=? AND fiche=? ORDER BY choix'), parChoix = db.prepare('SELECT choix, COUNT(*) n FROM voix WHERE sondage=? GROUP BY choix'), membres = db.prepare('SELECT COUNT(*) n FROM fiches WHERE groupe=?');
  const nommes = db.prepare('SELECT v.choix, v.fiche, f.nom, f.prenom FROM voix v JOIN fiches f ON f.id=v.fiche WHERE v.sondage=? ORDER BY f.nom, f.prenom, v.fiche, v.choix'), anonymes = db.prepare('SELECT COUNT(*) n FROM votants WHERE sondage=? AND repondu=1'), nominatifs = db.prepare('SELECT COUNT(DISTINCT fiche) n FROM voix WHERE sondage=?');
  const demandes = limiteur(essai ? 1000 : 12, 3600000), gestes = limiteur(essai ? 1000 : 30, 60000), exports = limiteur(essai ? 1000 : 20, 60000), gerant = (q) => !!(q.admin || q.nomme), jeton = () => crypto.randomBytes(12).toString('hex');
  const transaction = (f) => { db.exec('BEGIN IMMEDIATE'); try { const r = f(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  const enCours = new Map(); function changer(id) { if (!enCours.has(id)) enCours.set(id, setTimeout(() => { enCours.delete(id); diffuser({ id }, 'sondages', {}); }, essai ? 20 : 300).unref()); }

  /** Voix par réponse, nombre de personnes qui ont répondu, membres du groupe. Figé à la clôture : un départ ne change plus un résultat. */
  function compter(x) {
    if (x.resultat) return JSON.parse(x.resultat); const comptes = JSON.parse(x.choix).map(() => 0); for (const v of parChoix.all(x.id)) if (v.choix in comptes) comptes[v.choix] = v.n;
    const n = (x.anonyme ? anonymes : nominatifs).get(x.id).n; return { n, membres: Math.max(n, membres.get(x.groupe).n), comptes };
  }
  const finie = (x) => x.etat === 'clos' || (x.etat === 'ouvert' && x.fin && x.fin <= Date.now());
  function clore(x, quand = Date.now()) { const r = compter(x); return db.prepare("UPDATE sondages SET etat='clos', clos=?, resultat=? WHERE id=? AND etat='ouvert'").run(quand, JSON.stringify(r), x.id).changes; }
  const exportable = (x, q) => (!!x.fiche && x.fiche === q.fiche?.id) || (!x.fiche && q.admin);                 // pour qui l'a lancé ; s'il a quitté le groupe, pour les gestionnaires

  function enSondage(x, q) {
    const moi = q.fiche?.id, v = moi ? sien.get(x.id, moi)?.repondu : undefined, mien = !!moi && x.fiche === moi, clos = finie(x), voit = clos || (x.genre === 'sondage' && x.etat === 'ouvert' && (v === 1 || mien)), r = ['ouvert', 'clos'].includes(x.etat) ? compter(x) : null;
    const o = { id: x.id, genre: x.genre, etat: clos ? 'clos' : x.etat, question: x.question, texte: x.texte, choix: JSON.parse(x.choix), multiple: !!x.multiple, anonyme: !!x.anonyme, jours: x.jours, cree: x.cree, debut: x.debut, fin: x.fin, clos: x.clos ?? (clos ? x.fin : null), fiche: x.fiche, qui: x.auteur, mien, repondu: v === 1, ignore: v === 0 };
    if (r) { o.n = r.n; o.membres = r.membres; } if (v === 1 && !x.anonyme) o.moi = miens.all(x.id, moi).map((y) => y.choix); if (voit) o.comptes = r.comptes;
    if (voit && !x.anonyme) { o.noms = o.choix.map(() => []); for (const y of nommes.all(x.id)) o.noms[y.choix]?.push(y.fiche); } if (exportable(x, q) && (clos || (x.genre === 'sondage' && x.etat === 'ouvert'))) o.exporter = true; return o;
  }
  /** Ce que cette personne a le droit de voir : les sondages ouverts et clos ; les demandes, pour leur auteur et les gestionnaires. */
  function liste(g, q) {
    return db.prepare("SELECT * FROM (SELECT * FROM sondages WHERE groupe=? ORDER BY CASE etat WHEN 'clos' THEN 1 ELSE 0 END, id DESC LIMIT 80) ORDER BY id DESC").all(g.id).filter((x) => ['ouvert', 'clos'].includes(x.etat) || (!!x.fiche && x.fiche === q.fiche?.id) || (x.etat === 'demande' && gerant(q))).map((x) => enSondage(x, q));
  }
  function verifier(c) {
    const ligne = (t) => nettoyerTexte(t).replace(/\n+/g, ' '), e = {}, v = { genre: c.genre === 'vote' ? 'vote' : 'sondage', question: ligne(c.question), texte: nettoyerTexte(c.texte), choix: [], multiple: c.multiple === true ? 1 : 0, anonyme: c.anonyme === false ? 0 : 1, jours: DUREES.includes(c.jours) ? c.jours : 0 };
    if (!v.question) e.question = 'Écrivez votre question.'; else if (v.question.length > 200) e.question = 'Cette question est trop longue : 200 caractères au plus.'; if (v.texte.length > 1000) e.texte = 'Ce texte est trop long : 1 000 caractères au plus.';
    const vus = new Set(); for (const t of (Array.isArray(c.choix) ? c.choix : []).slice(0, 50).map(ligne)) { const k = t.toLowerCase(); if (!t) continue; if (t.length > 120) e.choix = 'Une réponse est trop longue : 120 caractères au plus.'; else if (vus.has(k)) e.choix = `La réponse « ${t} » est écrite deux fois.`; vus.add(k); v.choix.push(t); }
    if (!e.choix && v.choix.length < 2) e.choix = 'Écrivez au moins deux réponses.'; if (v.choix.length > MAX_CHOIX) e.choix = `${MAX_CHOIX} réponses au plus.`; if (Object.keys(e).length) throw new Refus(422, 'Vérifiez les champs indiqués.', { erreurs: e }); return v;
  }

  // ---- compte rendu
  const quand = new Intl.DateTimeFormat('fr', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: ZONE }), court = new Intl.DateTimeFormat('fr', { day: 'numeric', month: 'long', year: 'numeric', timeZone: ZONE }), voixDe = (n) => `${n} voix`, parts = (r) => r.comptes.map((n) => (r.n ? Math.round(n / r.n * 100) : 0));
  function decrire(x, g) {
    const r = compter(x), choix = JSON.parse(x.choix), p = parts(r), haut = Math.max(...r.comptes), tetes = haut ? choix.filter((_, i) => r.comptes[i] === haut) : [], clos = finie(x), nom = x.genre === 'vote' ? 'vote' : 'sondage', par = new Map();
    if (!x.anonyme) for (const v of nommes.all(x.id)) { if (!par.has(v.fiche)) par.set(v.fiche, [`${v.nom} ${v.prenom}`, []]); par.get(v.fiche)[1].push(choix[v.choix]); }
    return { titre: clos ? `Résultat du ${nom}` : `Résultat provisoire du ${nom}`, question: x.question, texte: x.texte, auteur: x.auteur, pied: `${g.nom}, exporté le ${court.format(Date.now())}`,
      infos: [['Groupe', g.detail ? `${g.nom}, ${g.detail}` : g.nom], ['Proposé par', x.auteur], ['Ouvert le', quand.format(x.debut)], clos ? ['Terminé le', quand.format(x.clos ?? x.fin)] : ['État', x.fin ? `En cours, se termine le ${quand.format(x.fin)}` : 'En cours'], ['Participation', `${r.n} ${r.n > 1 ? 'personnes' : 'personne'} sur ${r.membres} (${r.membres ? Math.round(r.n / r.membres * 100) : 0} %)`], ['Réponses', `${x.multiple ? 'Plusieurs réponses possibles' : 'Une seule réponse par personne'}, ${x.anonyme ? 'anonymes' : 'avec les noms'}`]],
      choix: choix.map((t, i) => ({ t, n: r.comptes[i], voix: voixDe(r.comptes[i]), part: p[i], tete: haut > 0 && r.comptes[i] === haut })),
      note: (!haut ? 'Personne n’a encore répondu.' : tetes.length === 1 ? `Réponse la plus choisie : « ${tetes[0]} ».` : `Égalité entre ${tetes.map((t) => `« ${t} »`).join(' et ')}.`) + (x.multiple && haut ? ' Chaque part est calculée sur le nombre de personnes : le total peut dépasser 100 %.' : ''),
      noms: x.anonyme || !par.size ? null : [...par.values()].map(([n, v]) => [n, v.join(', ')]) };
  }
  function exporter(res, x, g, format) {
    const b = rapport[format](decrire(x, g)), nom = `${x.genre}-${x.question.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '') || x.id}.${format}`;
    res.writeHead(200, { 'Content-Type': rapport.TYPES[format], 'Content-Length': b.length, 'Cache-Control': 'no-store', 'Content-Disposition': `attachment; filename="${nom}"` }); res.end(b);
  }

  async function route({ m, a, g, q, corps, res, json }) {
    const rendre = (s = 200) => json({ sondages: liste(g, q) }, s), exiger = (ok, t) => { if (!ok) throw new Refus(403, t); }, moi = q.fiche?.id, avecFiche = () => exiger(moi, 'Ajoutez votre fiche d’abord.');
    if (a === '/sondages') {
      if (m === 'GET') return rendre(); if (m !== 'POST') throw new Refus(404, 'Introuvable.'); avecFiche(); const v = verifier(corps), n = Date.now(), direct = gerant(q), k = `s${moi}`;
      const la = db.prepare("SELECT COUNT(*) n, SUM(fiche IS ?) moi FROM sondages WHERE groupe=? AND etat IN ('demande','ouvert')").get(moi, g.id); if (demandes.bloque(k) || la.n >= 30 || (!direct && (la.moi || 0) >= 5)) throw new Refus(429, 'Trop de sondages en cours. Terminez-en un, ou réessayez plus tard.'); demandes.noter(k);
      db.prepare('INSERT INTO sondages (groupe,fiche,auteur,genre,etat,question,texte,choix,multiple,anonyme,jours,cree,debut,fin) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(g.id, moi, `${q.fiche.prenom} ${q.fiche.nom}`, v.genre, direct ? 'ouvert' : 'demande', v.question, v.texte, JSON.stringify(v.choix), v.multiple, v.anonyme, v.jours, n, direct ? n : null, direct && v.jours ? n + v.jours * JOUR : null);
      changer(g.id); return rendre(201);
    }
    const r = /^\/sondages\/(\d{1,9})(?:\/(reponse|clore|resultat\.(csv|docx|pdf)))?$/.exec(a), x = r && un.get(Number(r[1]), g.id), mien = !!x && !!moi && x.fiche === moi; if (!r) throw new Refus(404, 'Introuvable.');
    if (!x || (x.etat === 'demande' && !gerant(q) && !mien) || (x.etat === 'refuse' && !mien)) throw new Refus(404, 'Ce sondage n’existe plus.'); const clos = finie(x), nom = x.genre === 'vote' ? 'vote' : 'sondage';
    if (r[3]) {
      if (m !== 'GET') throw new Refus(404, 'Introuvable.'); exiger(exportable(x, q), 'Seule la personne qui a lancé ce sondage peut exporter son résultat.'); if (!clos && (x.genre === 'vote' || x.etat !== 'ouvert')) throw new Refus(409, 'Le résultat d’un vote s’exporte une fois le vote terminé.');
      const k = `s${moi || g.id}`; if (exports.bloque(k)) throw new Refus(429, 'Trop d’exports d’un coup. Attendez une minute.'); exports.noter(k); return exporter(res, x, g, r[3]);
    }
    if (r[2] === 'reponse' && m === 'PUT') {
      avecFiche(); const k = `s${moi}`; if (gestes.bloque(k)) throw new Refus(429, 'Trop de changements d’un coup. Attendez une minute.'); gestes.noter(k); if (clos || x.etat !== 'ouvert') throw new Refus(409, `Ce ${nom} est terminé.`);
      const avant = sien.get(x.id, moi)?.repondu, noter = db.prepare('INSERT INTO votants (sondage,fiche,repondu) VALUES (?,?,?) ON CONFLICT DO UPDATE SET repondu=excluded.repondu');
      if (corps.ignorer === true) { if (avant !== 1) noter.run(x.id, moi, 0); return rendre(); }                  // ignorer ne se dit à personne : rien n'est diffusé
      const l = [...new Set(Array.isArray(corps.choix) ? corps.choix : [])].slice(0, MAX_CHOIX + 1), nb = JSON.parse(x.choix).length; if (!l.length || l.some((i) => !Number.isInteger(i) || i < 0 || i >= nb) || (!x.multiple && l.length > 1)) throw new Refus(422, x.multiple ? 'Choisissez au moins une réponse.' : 'Choisissez une réponse.');
      if (avant === 1 && x.anonyme) throw new Refus(409, 'Votre réponse anonyme est déjà comptée : elle ne peut plus être retrouvée, ni changée.');
      transaction(() => { if (!x.anonyme) db.prepare('DELETE FROM voix WHERE sondage=? AND fiche=?').run(x.id, moi); noter.run(x.id, moi, 1); for (const i of l) db.prepare('INSERT INTO voix (id,sondage,fiche,choix) VALUES (?,?,?,?)').run(jeton(), x.id, x.anonyme ? null : moi, i); }); changer(g.id); return rendre();
    }
    if (r[2] === 'clore' && m === 'POST') { exiger(mien || q.admin, 'Cette action est réservée.'); if (x.etat !== 'ouvert') throw new Refus(409, `Ce ${nom} n’est pas ouvert.`); clore(x, clos ? x.fin : Date.now()); changer(g.id); return rendre(); }
    if (!r[2] && m === 'PUT') {
      exiger(q.admin, 'Cette action est réservée.'); if (!['ouvert', 'refuse'].includes(corps.etat)) throw new Refus(422, 'Demande refusée.'); if (x.etat !== 'demande') return rendre(); const n = Date.now();
      if (corps.etat === 'ouvert') db.prepare("UPDATE sondages SET etat='ouvert', debut=?, fin=? WHERE id=?").run(n, x.jours ? n + x.jours * JOUR : null, x.id); else db.prepare("UPDATE sondages SET etat='refuse', clos=? WHERE id=?").run(n, x.id); changer(g.id); return rendre();
    }
    if (!r[2] && m === 'DELETE') { exiger(mien || q.admin, 'Cette action est réservée.'); db.prepare('DELETE FROM sondages WHERE id=?').run(x.id); changer(g.id); return rendre(); }
    throw new Refus(404, 'Introuvable.');
  }
  /** Ferme à l'heure dite les sondages qui ont une fin, et oublie les demandes refusées depuis un mois. */
  function surveiller() {
    const n = Date.now(), l = db.prepare("SELECT * FROM sondages WHERE etat='ouvert' AND fin<=?").all(n); for (const x of l) if (clore(x, x.fin)) changer(x.groupe);
    const v = db.prepare("SELECT id, groupe FROM sondages WHERE etat='refuse' AND clos<?").all(n - 30 * JOUR); for (const x of v) { db.prepare('DELETE FROM sondages WHERE id=?').run(x.id); changer(x.groupe); }
  }
  const tic = setInterval(() => { try { surveiller(); } catch (e) { process.stderr.write(`[sondages] ${e.message}\n`); } }, essai ? 200 : 15000).unref();
  return { liste, route, surveiller, fermer: () => clearInterval(tic), debloquer: () => { for (const l of [demandes, gestes, exports]) l.vider(); } };
};
