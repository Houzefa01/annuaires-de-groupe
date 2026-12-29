'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert'), http = require('node:http'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), zlib = require('node:zlib');
const { creer, telephone, afficherTelephone, verifier, refuserCode, mdpFaible, mdpPrevisible, slugDe } = require('../serveur');
const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'annuaire-'));
// de fausses vidéos : 5000 octets connus d'avance
const tutoriels = path.join(dossier, 'tutoriels'), OCTETS = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251)); fs.mkdirSync(tutoriels); fs.writeFileSync(path.join(tutoriels, 'essai.mp4'), OCTETS); fs.writeFileSync(path.join(tutoriels, 'essai.webp'), OCTETS.subarray(0, 90));
fs.writeFileSync(path.join(tutoriels, 'films.json'), JSON.stringify([{ fichier: 'essai', titre: 'Titre <b>', resume: 'Résumé', duree: 62.4, etapes: [['Un', 'deux']] }, { fichier: 'absent', titre: 'Absent', resume: '', duree: 1, etapes: [] }]));
const app = creer({ dossier, essai: true, tutoriels });
let srv, base, ip = 0;
before(() => new Promise((ok) => { srv = http.createServer(app.repondre).on('upgrade', app.monter).listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${srv.address().port}`; ok(); }); }));
after(() => { app.fermer(); srv.close(); srv.closeAllConnections(); app.db.close(); fs.rmSync(dossier, { recursive: true, force: true }); });

// un « appareil » : garde ses cookies, a sa propre adresse internet
function appareil(b = () => base) {
  const c = {}, moi = `10.0.${Math.floor(++ip / 250)}.${ip % 250}`;
  return async (methode, url, corps, plus = {}) => {
    const r = await fetch(b() + url, { method: methode, redirect: 'manual', headers: { 'cf-connecting-ip': moi, cookie: Object.entries(c).map(([k, v]) => `${k}=${v}`).join('; '), ...(methode === 'GET' ? {} : { 'Content-Type': Buffer.isBuffer(corps) ? 'application/octet-stream' : 'application/json', Origin: b() }), ...plus }, body: methode === 'GET' ? undefined : Buffer.isBuffer(corps) ? corps : JSON.stringify(corps || {}) });
    for (const s of r.headers.getSetCookie()) { const [k, v] = s.split(';')[0].split('='); if (/Max-Age=0/.test(s)) delete c[k]; else c[k] = v; assert.match(s, /Path=\/; HttpOnly; SameSite=(Lax|Strict)/); }
    const t = await r.text(); let d = t; try { d = JSON.parse(t); } catch { /* texte */ }
    return { s: r.status, d, h: r.headers };
  };
}
const MDP = 'Soleil-Bleu-24', GEST = 'Montagne Rouge 9', P = 'baobab-77'; let n = 0;
const F = (i, x = {}) => ({ nom: 'Rakoto', prenom: 'Jean Noël', telephones: [`034 00 000 ${String(i).padStart(2, '0')}`], emails: [`essai${i}@exemple.mg`], nouveauCode: P, ...x });
const S = (i, x = {}) => ({ ...F(i), nouveauCode: undefined, codeActuel: P, ...x });
/** Crée un groupe ; renvoie son gestionnaire, son adresse et de quoi y faire entrer un membre. */
async function groupe(nom = `Groupe ${++n}`, x = {}) {
  const g = appareil(), r = await g('POST', '/api/groupes', { nom, detail: 'Essai', motdepasse: MDP, gestion: GEST, ...x }); assert.equal(r.s, 201, JSON.stringify(r.d));
  const { slug } = r.d.groupe, U = `/api/g/${slug}`;
  return { g, slug, nom, U, invitation: r.d.invitation, membre: async (m = MDP) => { const a = appareil(), e = await a('POST', '/api/entrer', { groupe: nom, motdepasse: m }); assert.equal(e.s, 200, JSON.stringify(e.d)); assert.equal(e.d.slug, slug); return a; } };
}

test('numéros : formes malgaches et étrangères', () => {
  for (const t of ['0341234567', '034 12 345 67', '+261 34 12 345 67', '00261341234567', '341234567', '261341234567']) assert.equal(telephone(t), '+261341234567', t);
  assert.equal(afficherTelephone('+261341234567'), '034 12 345 67'); assert.equal(telephone('+33 6 12 34 56 78'), '+33612345678');
  for (const t of ['', '034 12 345', '0441234567', 'abc', '+26134123456', '03412345678']) assert.equal(telephone(t), null, t);
});
test('fiche : erreurs claires, plusieurs valeurs, balises refusées', () => {
  assert.deepEqual(Object.keys(verifier({}).erreurs), ['nom', 'prenom', 'telephones.0', 'emails.0']);
  assert.equal(verifier(F(1, { nom: "d'Almeida-Noël" })).f.nom, 'D\'ALMEIDA-NOËL'); assert.ok(verifier(F(1, { nom: '<script>' })).erreurs.nom);
  for (const email of ['a', 'a@b', 'a b@c.mg', 'a"@c.mg', 'a@c.mg,b@c.mg']) assert.ok(verifier(F(1, { emails: [email] })).erreurs['emails.0'], email);
  const v = verifier(F(1, { telephones: ['034 00 000 01', '', '+261 34 00 000 01', '032 00 000 02'], emails: ['A@b.mg', 'c@d.mg'] }));
  assert.deepEqual(v.f.telephones, ['+261340000001', '+261320000002']); assert.deepEqual(v.f.emails, ['a@b.mg', 'c@d.mg']);
});
test('mots de passe et codes trop faibles refusés, noms de groupe lisibles dans l’adresse', () => {
  const f = verifier(F(1)).f; for (const c of ['', 'abc', '123456', '000000', 'azerty', '0340000001', 'essai1@exemple.mg']) assert.ok(refuserCode(c, f), c);
  assert.equal(refuserCode('mangue42', f), null);
  for (const m of ['', 'court', '12345678', 'aaaaaaaa', 'password1', 'a-b-c-d', 'Chorale2026X']) assert.ok(mdpFaible(m, ['chorale2026x']), m);
  for (const m of ['Classe_Verte_2026', 'école du soir 7', 'K7QH-MNPA-RSTW']) assert.equal(mdpFaible(m, ['Chorale2026']), null, m);
  assert.equal(slugDe('Équipe de Foot  « A » !'), 'equipe-de-foot-a'); assert.match(slugDe('日本語'), /^groupe-[a-z0-9]{5}$/);
});
test('tout le monde peut créer un groupe ; nom unique ; erreurs par champ', async () => {
  const a = appareil(); assert.deepEqual(Object.keys((await a('POST', '/api/groupes/verifier', {})).d.erreurs), ['nom', 'motdepasse', 'gestion']);
  assert.ok((await a('POST', '/api/groupes/verifier', { nom: 'Classe 5', motdepasse: MDP, gestion: MDP })).d.erreurs.gestion);
  const { slug, g } = await groupe('Chorale 2026'); assert.equal(slug, 'chorale-2026'); const e = (await g('GET', `/api/g/${slug}/etat`)).d; assert.equal(e.admin, true); assert.deepEqual(e.contacts, []);
  assert.match((await a('POST', '/api/groupes', { nom: 'chorale-2026', motdepasse: MDP, gestion: GEST })).d.erreurs.nom, /porte déjà ce nom/);
  assert.deepEqual((await g('GET', '/api/accueil')).d.groupes.map((x) => [x.nom, x.gestion]), [['Chorale 2026', true]]); assert.deepEqual((await a('GET', '/api/accueil')).d.groupes, []);
});
test('connexion : nom et mot de passe souples, même réponse si le groupe n’existe pas', async () => {
  const { slug, U } = await groupe('Équipe Rouge');
  for (const [groupe, motdepasse] of [['Équipe Rouge', MDP], ['equipe rouge', 'soleil bleu 24'], ['EQUIPE-ROUGE', 'SOLEILBLEU24'], [slug, MDP]]) assert.equal((await appareil()('POST', '/api/entrer', { groupe, motdepasse })).s, 200, groupe);
  const v = appareil(), a = await v('POST', '/api/entrer', { groupe: 'Équipe Rouge', motdepasse: 'mauvais-mdp' }), b = await v('POST', '/api/entrer', { groupe: 'Inconnu', motdepasse: 'mauvais-mdp' });
  assert.equal(a.s, 403); assert.deepEqual([a.s, a.d], [b.s, b.d]);
  assert.deepEqual((await v('GET', `${U}/etat`)).d, (await v('GET', '/api/g/inconnu/etat')).d); assert.deepEqual((await v('POST', `${U}/fiche`, F(1))).d, (await v('POST', '/api/g/inconnu/fiche', F(1))).d);
  assert.deepEqual(Object.keys((await v('POST', '/api/entrer', { groupe: '', motdepasse: '' })).d.erreurs), ['groupe', 'motdepasse']);
});
test('sans connexion : aucune donnée, aucune action', async () => {
  const { U, membre } = await groupe(), m = await membre(); await m('POST', `${U}/fiche`, F(10)); const v = appareil();
  assert.deepEqual((await v('GET', `${U}/etat`)).d, { acces: false });
  for (const [me, u] of [['POST', '/fiche'], ['POST', '/verifier'], ['PUT', '/fiche/1'], ['DELETE', '/fiche/1'], ['POST', '/fiche/1/code'], ['POST', '/retrouver'], ['POST', '/gerer'], ['PUT', '/gestionnaires/1'], ['GET', '/export.csv'], ['PUT', '/reglages'], ['PUT', '/gestion'], ['DELETE', '']]) assert.equal((await v(me, U + u, F(11))).s, 401, u);
  for (const [me, u] of [['GET', ''], ['GET', '/export.csv'], ['PUT', '/compte'], ['POST', '/admins'], ['DELETE', '/admins/1'], ['DELETE', '/g/x'], ['POST', '/g/x/gestion']]) { assert.equal((await v(me, `/api/admin${u}`)).s, 401, u); assert.equal((await m(me, `/api/admin${u}`)).s, 401, u); }
});
test('groupes étanches : ni lecture, ni action, ni doublon entre deux groupes', async () => {
  const A = await groupe(), B = await groupe(), a = await A.membre(), b = await B.membre();
  const fa = (await a('POST', `${A.U}/fiche`, F(12))).d, fb = await b('POST', `${B.U}/fiche`, F(12)); assert.equal(fb.s, 201); assert.equal(fb.d.contacts.length, 1);     // même numéro permis dans un autre groupe
  assert.deepEqual((await b('GET', `${A.U}/etat`)).d, { acces: false });
  for (const [me, u, c] of [['PUT', `/fiche/${fa.moi}`, S(13)], ['DELETE', `/fiche/${fa.moi}`, { codeActuel: P }], ['POST', `/fiche/${fa.moi}/code`]]) { assert.equal((await b(me, A.U + u, c)).s, 401); assert.equal((await B.g(me, A.U + u, c)).s, 401); assert.equal((await B.g(me, B.U + u, c)).s, 404); }     // fiche d'un autre groupe : introuvable
  assert.equal((await a('GET', `${A.U}/etat`)).d.contacts.length, 1);
  await a('POST', '/api/entrer', { groupe: B.nom, motdepasse: MDP }); assert.equal((await a('GET', '/api/accueil')).d.groupes.length, 2); await a('POST', `${B.U}/sortir`); assert.deepEqual((await a('GET', '/api/accueil')).d.groupes.map((x) => x.slug), [A.slug]);
});
test('une fiche ne change qu’avec son code personnel, même depuis son propre appareil', async () => {
  const { U, membre } = await groupe(), a = await membre(), b = await membre();
  const ra = await a('POST', `${U}/fiche`, F(20, { telephones: ['034 00 000 20', '032 00 000 20'] })), id = ra.d.moi, rb = await b('POST', `${U}/fiche`, F(21, { nouveauCode: 'tortue-55' }));
  for (const r of [ra, rb]) assert.doesNotMatch(JSON.stringify(r.d), /baobab|tortue|"code"|marque|"lien"|gestion"|"mot"/);
  for (const codeActuel of [undefined, '', 'faux-code', 'tortue-55']) { const r = await b('PUT', `${U}/fiche/${id}`, S(22, { codeActuel })); assert.ok([403, 422].includes(r.s)); assert.ok(r.d.erreurs.codeActuel); }
  assert.equal((await a('PUT', `${U}/fiche/${id}`, S(20, { codeActuel: '' }))).s, 422); assert.equal((await a('DELETE', `${U}/fiche/${id}`, { codeActuel: 'faux-code' })).s, 403);
  for (const [me, u] of [['PUT', '/reglages'], ['PUT', '/gestion'], ['DELETE', ''], ['POST', `/fiche/${id}/code`]]) assert.equal((await b(me, U + u, {})).s, 403, u);
  assert.equal((await a('PUT', `${U}/fiche/${id}`, S(20, { prenom: 'Paul' }))).d.contacts.find((x) => x.id === id).prenom, 'Paul');
  assert.deepEqual(Object.keys((await b('PUT', `${U}/fiche/${rb.d.moi}`, S(21, { codeActuel: 'tortue-55', telephones: ['034 00 000 21', '034 00 000 20'] }))).d.erreurs), ['telephones.1']);
  const v = await a('POST', `${U}/verifier`, F(20)); assert.equal(v.d.doublon, true); assert.equal((await a('GET', `${U}/etat`)).d.contacts.length, 2);
  const x = await a('DELETE', `${U}/fiche/${id}`, { codeActuel: P }); assert.equal(x.d.moi, null); assert.equal(x.d.acces, true);
});
test('retrouver sa fiche ailleurs, changer son code personnel, code oublié', async () => {
  const { U, g, membre } = await groupe(), a = await membre(), id = (await a('POST', `${U}/fiche`, F(30))).d.moi, tel = await membre();
  assert.equal((await tel('POST', `${U}/retrouver`, { identifiant: '034 00 000 30', codeActuel: 'faux-code' })).s, 403); assert.match((await tel('POST', `${U}/retrouver`, { identifiant: 'inconnu@exemple.mg', codeActuel: P })).d.message, /Aucune fiche ne correspond/);
  assert.equal((await tel('POST', `${U}/retrouver`, { identifiant: 'ESSAI30@exemple.mg', codeActuel: P })).d.moi, id);
  const C = `${U}/fiche/${id}/code`; assert.ok((await tel('PUT', C, { codeActuel: P, nouveauCode: '123456' })).d.erreurs.nouveauCode); assert.ok((await tel('PUT', C, { codeActuel: P, nouveauCode: '0340000030' })).d.erreurs.nouveauCode); assert.ok((await tel('PUT', C, { codeActuel: 'faux-code', nouveauCode: 'jacaranda9' })).d.erreurs.codeActuel);
  const autre = await membre(); await autre('POST', `${U}/fiche`, F(31, { nouveauCode: 'tortue-55' })); assert.equal((await autre('PUT', C, { codeActuel: 'tortue-55', nouveauCode: 'jacaranda9' })).s, 403); assert.equal((await appareil()('PUT', C, { codeActuel: P, nouveauCode: 'jacaranda9' })).s, 401);
  assert.equal((await tel('PUT', C, { codeActuel: P, nouveauCode: 'jacaranda9' })).d.moi, id);
  assert.equal((await a('GET', `${U}/etat`)).d.moi, null); assert.equal((await a('PUT', `${U}/fiche/${id}`, S(30))).s, 403);
  const { code } = (await g('POST', `${U}/fiche/${id}/code`)).d; assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/); assert.equal((await a('POST', `${U}/retrouver`, { identifiant: '0340000030', codeActuel: code })).d.moi, id);
});
test('le gestionnaire modifie et efface toutes les fiches, règle le groupe, le supprime', async () => {
  const { U, g, nom, membre, invitation } = await groupe(), a = await membre(), b = await membre(), id = (await a('POST', `${U}/fiche`, F(40, { telephones: ['+33612345678', '034 00 000 40'], emails: ['=cmd@exemple.mg'] }))).d.moi, id2 = (await b('POST', `${U}/fiche`, F(41))).d.moi;
  assert.equal((await b('GET', `${U}/export.csv`)).s, 403); const c = await g('GET', `${U}/export.csv`); assert.equal(c.s, 200);          // les gestionnaires seulement
  assert.match(c.d, /"\(\+33612345678\)";"034 00 000 40";"\(=cmd@exemple\.mg\)"/); assert.doesNotMatch(c.d, /"[=+@-]/);
  assert.equal((await g('PUT', `${U}/fiche/${id}`, S(42, { codeActuel: undefined, prenom: 'Corrigé' }))).s, 200); assert.equal((await g('DELETE', `${U}/fiche/${id}`)).s, 200); assert.equal((await a('GET', `${U}/etat`)).d.moi, null);
  const simple = await membre(), r = await g('PUT', `${U}/reglages`, { nom: `${nom} bis`, detail: 'Neuf', motdepasse: 'Nouvelle-Lune-3' }); assert.equal(r.d.groupe.nom, `${nom} bis`); assert.notEqual(r.d.invitation, invitation);
  assert.equal((await simple('GET', `${U}/etat`)).d.acces, false); assert.equal((await b('GET', `${U}/etat`)).d.acces, true);            // les inscrits gardent leur accès
  assert.equal((await appareil()('POST', '/api/entrer', { groupe: nom, motdepasse: MDP })).s, 403); assert.equal((await appareil()('POST', '/api/entrer', { groupe: `${nom} bis`, invitation })).s, 403); assert.equal((await appareil()('POST', '/api/entrer', { groupe: `${nom} bis`, invitation: r.d.invitation })).s, 200);
  assert.equal((await g('PUT', `${U}/reglages`, { nom: `${nom} bis`, detail: '' })).d.invitation, r.d.invitation);                               // sans nouveau mot de passe, rien ne change
  const g2 = await membreDe(`${nom} bis`, GEST); assert.equal((await g2('GET', `${U}/etat`)).d.admin, true);
  assert.equal((await g('PUT', `${U}/gestion`, { actuel: 'faux-mdp-1', nouveau: 'Riviere-Verte-8' })).s, 403); assert.equal((await g('PUT', `${U}/gestion`, { actuel: GEST, nouveau: 'Nouvelle-Lune-3' })).s, 422); assert.equal((await g('PUT', `${U}/gestion`, { actuel: GEST, nouveau: 'Riviere-Verte-8' })).d.admin, true);
  assert.equal((await g2('GET', `${U}/etat`)).d.acces, false);                                                                                    // les autres appareils du gestionnaire sont déconnectés
  assert.equal((await g('DELETE', U, { actuel: GEST })).s, 403); assert.equal((await g('DELETE', U, { actuel: 'Riviere-Verte-8' })).s, 200); assert.equal((await b('GET', `${U}/etat`)).d.acces, false);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM coord WHERE fiche=?').get(id2).n, 0);
  async function membreDe(groupe, motdepasse) { const x = appareil(); assert.equal((await x('POST', '/api/entrer', { groupe, motdepasse })).s, 200); return x; }
});
test('plusieurs gestionnaires : nommés par un gestionnaire, actifs avec leur code personnel, retirés aussitôt', async () => {
  const { U, g, membre } = await groupe(), a = await membre(), b = await membre(), c = await membre(), ia = (await a('POST', `${U}/fiche`, F(43))).d.moi, ib = (await b('POST', `${U}/fiche`, F(44, { nouveauCode: 'tortue-55' }))).d.moi, ic = (await c('POST', `${U}/fiche`, F(45))).d.moi;
  assert.equal((await b('PUT', `${U}/gestionnaires/${ia}`)).s, 403); assert.equal((await a('POST', `${U}/gerer`, { codeActuel: P })).s, 403);
  assert.equal((await g('PUT', `${U}/gestionnaires/${ia}`)).d.contacts.find((x) => x.id === ia).gestionnaire, true);
  let e = (await a('GET', `${U}/etat`)).d; assert.equal(e.nomme, true); assert.equal(e.admin, false); assert.equal((await a('DELETE', `${U}/fiche/${ic}`, {})).s, 422);      // rien avant son code
  assert.equal((await a('POST', `${U}/gerer`, { codeActuel: 'faux-code' })).s, 403); e = (await a('POST', `${U}/gerer`, { codeActuel: P })).d; assert.equal(e.admin, true); assert.equal(e.createur, undefined);
  assert.equal((await a('PUT', `${U}/fiche/${ic}`, S(45, { codeActuel: undefined, prenom: 'Corrigé' }))).s, 200); assert.equal((await a('PUT', `${U}/gestionnaires/${ib}`)).s, 200);          // il nomme un autre gestionnaire
  assert.equal((await a('PUT', `${U}/reglages`, { nom: `Groupe géré ${n}`, detail: '', motdepasse: 'Nouvelle-Lune-3' })).s, 200); assert.equal((await b('POST', `${U}/gerer`, { codeActuel: 'tortue-55' })).d.admin, true);
  assert.equal((await b('DELETE', `${U}/gestionnaires/${ia}`)).s, 200); e = (await a('GET', `${U}/etat`)).d; assert.equal(e.admin, false); assert.equal(e.nomme, undefined); assert.equal((await a('PUT', `${U}/gestionnaires/${ia}`)).s, 403); assert.equal((await a('DELETE', U, { actuel: GEST })).s, 403);
  assert.equal((await c('GET', `${U}/etat`)).d.invitation.length, 24);                                                                // tout membre peut inviter
});
test('une fiche pour plusieurs groupes : reprise avec le code personnel, mise à jour partout au choix', async () => {
  const A = await groupe(), B = await groupe(), C = await groupe(), a = await A.membre(), ia = (await a('POST', `${A.U}/fiche`, F(61, { emails: ['x61@exemple.mg', 'y61@exemple.mg'] }))).d.moi, lire = async (ap, g) => (await ap('GET', `${g.U}/etat`)).d;
  await a('POST', '/api/entrer', { groupe: B.nom, motdepasse: MDP }); assert.deepEqual((await lire(a, B)).reprise, { groupe: A.nom, identifiant: '034 00 000 61' });
  const v = await B.membre(), faux = await v('POST', `${B.U}/retrouver`, { identifiant: '0340000061', codeActuel: 'faux-code' }), rien = await v('POST', `${B.U}/retrouver`, { identifiant: '0340000099', codeActuel: 'faux-code' }); assert.deepEqual([faux.s, faux.d], [rien.s, rien.d]); assert.equal(faux.s, 403);
  const r = await a('POST', `${B.U}/retrouver`, { identifiant: 'Y61@exemple.mg', codeActuel: P }); assert.equal(r.s, 201); const ib = r.d.moi, mienne = r.d.contacts.find((x) => x.id === ib); assert.equal(mienne.prenom, 'Jean Noël'); assert.equal(mienne.emails.length, 2); assert.equal(r.d.ailleurs, 1);
  const neuf = await C.membre(); await neuf('POST', `${C.U}/retrouver`, { identifiant: '0340000061', codeActuel: P }); assert.equal((await lire(neuf, C)).ailleurs, 2);                            // autre appareil, troisième groupe
  await a('PUT', `${B.U}/fiche/${ib}`, S(61, { prenom: 'Partout', partout: true })); for (const [ap, g] of [[a, A], [a, B], [neuf, C]]) assert.equal((await lire(ap, g)).contacts[0].prenom, 'Partout');
  await a('PUT', `${B.U}/fiche/${ib}`, S(61, { prenom: 'Ici' })); assert.equal((await lire(a, A)).contacts[0].prenom, 'Partout');
  await B.g('PUT', `${B.U}/fiche/${ib}`, S(61, { codeActuel: undefined, prenom: 'Gestion', partout: true })); assert.equal((await lire(a, B)).contacts[0].prenom, 'Gestion'); assert.equal((await lire(a, A)).contacts[0].prenom, 'Partout');     // un gestionnaire n'agit que dans son groupe
  assert.equal((await a('PUT', `${A.U}/fiche/${ia}/code`, { codeActuel: P, nouveauCode: 'jacaranda9' })).d.moi, ia); assert.equal((await lire(a, B)).moi, ib); assert.equal((await a('PUT', `${B.U}/fiche/${ib}`, S(61, { codeActuel: 'jacaranda9' }))).s, 200);       // un seul code partout
  const { code } = (await B.g('POST', `${B.U}/fiche/${ib}/code`)).d, w = await B.membre(), z = (await w('POST', `${B.U}/retrouver`, { identifiant: '0340000061', codeActuel: code })).d; assert.equal(z.moi, ib); assert.equal(z.ailleurs, undefined);           // un code redonné par un gestionnaire n'ouvre pas les autres groupes
  await w('PUT', `${B.U}/fiche/${ib}`, S(61, { codeActuel: code, prenom: 'Pirate', partout: true })); assert.equal((await lire(a, A)).contacts[0].prenom, 'Partout'); await w('PUT', `${B.U}/fiche/${ib}/code`, { codeActuel: code, nouveauCode: 'pirate-99' }); assert.equal((await a('PUT', `${A.U}/fiche/${ia}`, S(61, { codeActuel: 'jacaranda9' }))).s, 200);
  const D = await groupe(), d = await D.membre(); await d('POST', `${D.U}/fiche`, F(61, { nouveauCode: 'tortue-55', emails: ['autre@exemple.mg'] })); assert.equal((await D.g('POST', `${D.U}/retrouver`, { identifiant: 'essai61@exemple.mg', codeActuel: 'jacaranda9' })).s, 409);
});
test('rien en clair dans la base, ni mots de passe ni codes', () => {
  const brut = JSON.stringify([...app.db.prepare('SELECT * FROM groupes').all(), ...app.db.prepare('SELECT * FROM fiches').all()]).toLowerCase();
  assert.doesNotMatch(brut, /soleil|bleu|montagne|rouge ?9|baobab|jacaranda|tortue|lune|riviere/); assert.match(brut, /"mot":"s2:/);
});
test('essais au hasard : bloqués, sans gêner les autres', async () => {
  const { U, nom, membre } = await groupe(), v = appareil(); for (let i = 0; i < 10; i++) assert.equal((await v('POST', '/api/entrer', { groupe: nom, motdepasse: `faux-mdp-${i}` })).s, 403);
  assert.equal((await v('POST', '/api/entrer', { groupe: nom, motdepasse: MDP })).s, 429); const a = await membre(), id = (await a('POST', `${U}/fiche`, F(50))).d.moi, w = await membre();
  for (let i = 0; i < 8; i++) assert.equal((await w('PUT', `${U}/fiche/${id}`, S(50, { codeActuel: `essai-${i}` }))).s, 403);
  assert.equal((await w('PUT', `${U}/fiche/${id}`, S(50))).s, 429); assert.equal((await a('PUT', `${U}/fiche/${id}`, S(50))).s, 200);
  const u = appareil(); for (let i = 0; i < 10; i++) await u('POST', '/api/entrer', { groupe: `Rien ${i}`, motdepasse: 'faux-mdp-1' }); assert.equal((await u('POST', '/api/entrer', { groupe: 'Rien', motdepasse: 'faux-mdp-1' })).s, 429);
  const x = appareil(); let s; for (let i = 0; i < 301; i++) s = (await x('GET', '/api/accueil')).s; assert.equal(s, 429);
});
test('page servie avec son contenu : rien sans connexion, textes neutralisés', async () => {
  const { slug, membre, U } = await groupe('Page & Cie', { detail: 'Essai (page)' }), a = await membre(); await a('POST', `${U}/fiche`, F(75)); app.db.prepare('UPDATE groupes SET detail=? WHERE slug=?').run('</script><b>x</b>', slug);
  const p = (await a('GET', `/g/${slug}`)).d; assert.match(p, /<h1 id="titre">Page &amp; Cie<\/h1>/); assert.match(p, /essai75@exemple\.mg/); assert.doesNotMatch(p, /<\/script><b>/);
  const v = (await appareil()('GET', `/g/${slug}`)).d; assert.doesNotMatch(v, /exemple\.mg|Page|RAKOTO/); assert.equal(v, (await appareil()('GET', '/g/nexiste-pas')).d); assert.match(v, /id="depart">\{"acces":false\}</);
  assert.doesNotMatch((await a('GET', '/admin')).d, /page-cie/);
});
test('jamais en clair : http renvoie vers https, une connexion en http est refusée', () => new Promise((ok, non) => {
  const demander = (method, path, host, suite) => http.request({ port: srv.address().port, host: '127.0.0.1', method, path, headers: { host, 'x-forwarded-proto': 'http', 'content-type': 'application/json', origin: `http://${host}` } }, (r) => { r.resume(); suite(r); }).on('error', non).end(method === 'GET' ? undefined : '{}');
  demander('GET', '/g/chorale2026?a=1', 'duel.enset.work', (r) => { try { assert.equal(r.statusCode, 301); assert.equal(r.headers.location, 'https://duel.enset.work/g/chorale2026?a=1'); } catch (e) { return non(e); }
    demander('POST', '/api/entrer', 'duel.enset.work', (r2) => { try { assert.equal(r2.statusCode, 403); } catch (e) { return non(e); } demander('GET', '/', 'pirate.example', (r3) => { try { assert.equal(r3.statusCode, 403); ok(); } catch (e) { non(e); } }); }); });
}));
test('créations limitées par adresse internet', async () => {
  const a = appareil(); let s; for (let i = 0; i < 11; i++) s = (await a('POST', '/api/groupes', { nom: `Série ${i}`, motdepasse: MDP, gestion: GEST })).s; assert.equal(s, 429);
});
test('autre site, cookies falsifiés, chemins étranges et corps énormes refusés', async () => {
  const { U, membre } = await groupe(), a = await membre();
  assert.equal((await a('POST', `${U}/fiche`, F(60), { Origin: 'https://pirate.example' })).s, 403); assert.equal((await a('POST', `${U}/fiche`, F(60), { 'Content-Type': 'text/plain' })).s, 415);
  const avant = app.db.prepare('SELECT COUNT(*) n FROM fiches').get().n; assert.equal((await a('POST', `${U}/fiche`, { nom: 'x'.repeat(9000) })).s, 413); assert.equal(app.db.prepare('SELECT COUNT(*) n FROM fiches').get().n, avant);
  const faux = Buffer.from(JSON.stringify({ 1: { r: 'a', k: 'x', e: Date.now() + 1e9 } })).toString('base64url'); assert.deepEqual((await appareil()('GET', '/api/accueil', null, { cookie: `carnet=${faux}.abc` })).d.groupes, []);
  for (const u of ['/../serveur.js', '/annuaire.db', '/%2e%2e/serveur.js', '/.env', '/theme.js', '/g/../../x']) { const r = await a('GET', u); assert.ok([302, 404].includes(r.s), u); }
});
test('en-têtes de protection, cache, pas d’indexation, sauvegarde lisible, groupes vides effacés', async () => {
  const r = await appareil()('GET', '/g/nimporte'); assert.equal(r.s, 200); const csp = r.h.get('content-security-policy');
  assert.match(csp, /script-src 'self' 'sha256-[^']+';/); assert.doesNotMatch(csp, /unsafe/); assert.match(csp, /require-trusted-types-for 'script'/); assert.match(r.h.get('x-robots-tag'), /noindex/); assert.doesNotMatch(r.d, /\{\{/);
  const acc = await appareil()('GET', '/'); assert.equal((await appareil()('GET', '/', null, { 'if-none-match': acc.h.get('etag') })).s, 304); assert.match(acc.h.get('cache-control'), /private, no-cache, no-transform/); const js = /\/app\.js\?v=\w+/.exec(r.d)[0]; assert.match((await appareil()('GET', js)).h.get('cache-control'), /immutable/);
  const vieux = await groupe('Vieux vide'), plein = await groupe('Vieux plein'); await (await plein.membre())('POST', `${plein.U}/fiche`, F(70)); app.db.prepare('UPDATE groupes SET cree=? WHERE slug IN (?,?)').run(Date.now() - 40 * 86400000, vieux.slug, plein.slug);
  const { DatabaseSync } = require('node:sqlite'), b = new DatabaseSync(app.sauvegarder(), { readOnly: true }); assert.ok(b.prepare('SELECT COUNT(*) n FROM fiches').get().n > 0); b.close();
  assert.equal(app.db.prepare('SELECT 1 x FROM groupes WHERE slug=?').get(vieux.slug), undefined); assert.ok(app.db.prepare('SELECT 1 x FROM groupes WHERE slug=?').get(plein.slug));
});
test('lien direct sans nom de groupe : ouvre le groupe principal', async () => {
  const { slug, U } = await groupe('Principal'); app.choisirPrincipal(slug); const a = appareil(); assert.equal((await a('POST', '/api/entrer', { motdepasse: MDP })).d.slug, slug); assert.equal((await a('GET', `${U}/etat`)).d.acces, true);
});
test('administrateur du site : voit, corrige et supprime tous les groupes ; compte protégé', async () => {
  const S0 = 'Phare?Nuit7', v = appareil(); assert.equal((await v('POST', '/api/admin/entrer', { identifiant: 'moi', motdepasse: S0 })).s, 403); await app.poserSite('Moi', S0);
  const A1 = await groupe('Admin un'), a = await A1.membre(), id = (await a('POST', `${A1.U}/fiche`, F(90))).d.moi, m = appareil();
  for (const [identifiant, motdepasse] of [['moi', 'phare?nuit7'], ['autre', S0], ['moi', '']]) { const r = await m('POST', '/api/admin/entrer', { identifiant, motdepasse }); assert.equal(r.s, 403); assert.match(r.d.message, /identifiant ou le mot de passe/); }
  const r = await fetch(`${base}/api/admin/entrer`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, 'cf-connecting-ip': '10.9.9.9' }, body: JSON.stringify({ identifiant: 'MOI', motdepasse: S0 }) }); assert.equal(r.status, 200); const ck = r.headers.getSetCookie()[0]; assert.match(ck, /HttpOnly; SameSite=Strict; Max-Age=28800/);
  const cookie = ck.split(';')[0], x = appareil(), adm = (me, u, c) => x(me, u, c, { cookie });
  const l = (await adm('GET', '/api/admin')).d.groupes, g1 = l.find((g) => g.slug === A1.slug); assert.equal(g1.personnes, 1); assert.ok(l.length > 5); assert.doesNotMatch(JSON.stringify(l), /s2:|"mot"|"gestion"/);
  const e = (await adm('GET', `${A1.U}/etat`)).d; assert.equal(e.site, true); assert.equal(e.contacts.length, 1); assert.equal((await adm('PUT', `${A1.U}/fiche/${id}`, S(91, { codeActuel: undefined }))).s, 200); assert.equal((await adm('PUT', `${A1.U}/reglages`, { nom: 'Admin un', detail: 'Corrigé' })).d.groupe.detail, 'Corrigé');
  assert.match((await adm('GET', '/api/admin/export.csv')).d, /"Admin un";"RAKOTO"/); const { code } = (await adm('POST', `/api/admin/g/${A1.slug}/gestion`)).d; assert.equal((await A1.g('GET', `${A1.U}/etat`)).d.acces, false); assert.equal((await appareil()('POST', '/api/entrer', { groupe: 'Admin un', motdepasse: code })).s, 200);
  assert.ok(!(await adm('DELETE', `/api/admin/g/${A1.slug}`)).d.groupes.some((g) => g.slug === A1.slug)); assert.equal((await a('GET', `${A1.U}/etat`)).d.acces, false);
  assert.equal((await adm('PUT', '/api/admin/compte', { identifiant: 'moi', actuel: 'faux', nouveau: 'Voile-Blanche-6' })).s, 403);
  // un autre administrateur, puis changement de compte, puis retrait
  assert.deepEqual(Object.keys((await adm('POST', '/api/admin/admins', { identifiant: 'MOI', motdepasse: 'court', actuel: S0 })).d.erreurs), ['identifiant', 'motdepasse']); assert.equal((await adm('POST', '/api/admin/admins', { identifiant: 'soa', motdepasse: 'Riviere-Verte-8', actuel: 'faux' })).s, 403);
  assert.deepEqual((await adm('POST', '/api/admin/admins', { identifiant: 'Soa', motdepasse: 'Riviere-Verte-8', actuel: S0 })).d.admins.map((z) => z.identifiant), ['moi', 'soa']);
  const deux = appareil(); await deux('POST', '/api/admin/entrer', { identifiant: 'soa', motdepasse: 'Riviere-Verte-8' }); const vue = (await deux('GET', '/api/admin')).d; assert.equal(vue.moi.identifiant, 'soa'); assert.equal((await deux('DELETE', `/api/admin/admins/${vue.moi.id}`)).s, 403); assert.doesNotMatch(JSON.stringify(vue), /s2:/);
  assert.equal((await deux('PUT', '/api/admin/compte', { identifiant: 'soa.r', actuel: 'Riviere-Verte-8' })).d.moi.identifiant, 'soa.r'); assert.equal((await deux('GET', '/api/admin')).s, 200);
  assert.equal((await adm('DELETE', `/api/admin/admins/${vue.moi.id}`)).d.admins.length, 1); assert.equal((await deux('GET', '/api/admin')).s, 401);
  assert.equal((await adm('PUT', '/api/admin/compte', { identifiant: 'moi', actuel: S0, nouveau: 'Voile-Blanche-6' })).s, 200); assert.equal((await adm('GET', '/api/admin')).s, 401);
  for (let i = 0; i < 5; i++) await m('POST', '/api/admin/entrer', { identifiant: 'moi', motdepasse: `faux-${i}` }); assert.equal((await m('POST', '/api/admin/entrer', { identifiant: 'moi', motdepasse: 'Voile-Blanche-6' })).s, 429);
  assert.equal((await appareil()('GET', '/api/admin', null, { cookie: `admin=${Buffer.from(JSON.stringify({ k: 'x', e: Date.now() + 1e9 })).toString('base64url')}.abc` })).s, 401);
});

// ---- discussion ------------------------------------------------------------------------
const attendre = (ms) => new Promise((ok) => setTimeout(ok, ms));
/** Écoute les messages en direct avec les cookies d'un appareil. */
function ecouter(U, cookie) {
  const recu = []; let fini = false, statut = 0;
  const r = http.get(base + U + '/direct', { headers: { cookie, 'cf-connecting-ip': '10.9.9.9' } }, (res) => { statut = res.statusCode; res.setEncoding('utf8'); res.on('data', (d) => recu.push(d)); res.on('close', () => { fini = true; }); }); r.on('error', () => {});
  return { texte: () => recu.join(''), fini: () => fini, statut: () => statut, fermer: () => r.destroy() };
}
async function membreAvecCookie(g, i) {        // même parcours qu'un appareil, en gardant le cookie à la main
  const poster = (u, c, k = '') => fetch(base + u, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, cookie: k, 'cf-connecting-ip': `10.8.${i}.1` }, body: JSON.stringify(c) }), prendre = (r) => r.headers.getSetCookie()[0].split(';')[0];
  const k = prendre(await poster('/api/entrer', { groupe: g.nom, motdepasse: MDP })); return prendre(await poster(`${g.U}/fiche`, F(i), k));
}
test('discussion : réservée au groupe, écrite avec sa fiche, effacée par son auteur seulement', async () => {
  const A = await groupe(), B = await groupe(), a = await A.membre(), b = await A.membre(), lecteur = await A.membre(), dehors = appareil(), voisin = await B.membre(), M = `${A.U}/messages`;
  for (const x of [dehors, voisin]) { assert.equal((await x('GET', M)).s, 401); assert.equal((await x('POST', M, { texte: 'coucou' })).s, 401); assert.equal((await x('GET', `${A.U}/direct`)).s, 401); }
  assert.deepEqual((await lecteur('GET', M)).d, { messages: [], reste: false, vus: [], infos: [], evenements: [], lives: [], sondages: [] }); assert.equal((await lecteur('POST', M, { texte: 'sans fiche' })).s, 403);
  await a('POST', `${A.U}/fiche`, F(1)); await b('POST', `${A.U}/fiche`, F(2, { nom: 'Rabe', prenom: 'Soa' }));
  const m1 = await a('POST', M, { texte: '  Bonjour <b>à tous</b>\r\n\n\n\nà demain\u0007  ', nom: 'Un autre', fiche: 999 }); assert.equal(m1.s, 201);
  assert.equal(m1.d.texte, 'Bonjour <b>à tous</b>\n\nà demain'); assert.equal(m1.d.nom, 'RAKOTO');           // texte gardé tel quel, nom jamais choisi par l'expéditeur
  for (const t of ['', '   ', '\n\n', undefined]) assert.equal((await a('POST', M, { texte: t })).s, 422); assert.equal((await a('POST', M, { texte: 'x'.repeat(1001) })).s, 422);
  const m2 = (await b('POST', M, { texte: 'Salut' })).d, l = (await lecteur('GET', M)).d.messages; assert.deepEqual(l.map((x) => x.nom), ['RAKOTO', 'RABE']); assert.ok(!('code' in l[0]) && !('telephones' in l[0]));
  assert.equal((await a('DELETE', `${M}/${m2.id}`)).s, 403); assert.equal((await lecteur('DELETE', `${M}/${m2.id}`)).s, 403); assert.equal((await voisin('DELETE', `${B.U}/messages/${m2.id}`)).s, 200); assert.equal((await lecteur('GET', M)).d.messages.length, 2);     // l'autre groupe n'atteint rien
  assert.equal((await b('DELETE', `${M}/${m2.id}`)).s, 200); assert.equal((await A.g('DELETE', `${M}/${m1.d.id}`)).s, 403); assert.equal((await A.g('PUT', `${M}/${m1.d.id}`, { texte: 'x' })).s, 403); assert.equal((await a('DELETE', `${M}/${m1.d.id}`)).s, 200);     // pas même le gestionnaire
  assert.equal((await a('GET', M)).d.messages.length, 0);
  await b('POST', M, { texte: 'Je pars' }); const moi = (await b('GET', `${A.U}/etat`)).d.moi; assert.equal((await b('DELETE', `${A.U}/fiche/${moi}`, { codeActuel: P })).s, 200);
  const reste = (await a('GET', M)).d.messages; assert.equal(reste[0].nom, 'Ancien membre'); assert.equal(reste[0].fiche, null);
  assert.equal((await a('POST', M, { texte: 'autre site' }, { Origin: 'https://exemple.org' })).s, 403);
});
test('discussion : en direct, coupée dès que l’accès est retiré', async () => {
  const G = await groupe(), k = await membreAvecCookie(G, 71), k2 = await membreAvecCookie(G, 72), e = ecouter(G.U, k), autre = await groupe(), k3 = await membreAvecCookie(autre, 73), f = ecouter(autre.U, k3); await attendre(150); assert.equal(e.statut(), 200);
  const dire = (t) => fetch(`${base}${G.U}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, cookie: k2 }, body: JSON.stringify({ texte: t }) }).then((r) => r.json());
  const m = await dire('En direct'); await attendre(80); assert.match(e.texte(), /event: message\ndata: .*En direct/); assert.ok(!f.texte().includes('En direct'));
  assert.equal((await G.g('DELETE', `${G.U}/messages/${m.id}`)).s, 403); await fetch(`${base}${G.U}/messages/${m.id}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json', Origin: base, cookie: k2 }, body: '{}' }); await attendre(80); assert.match(e.texte(), new RegExp(`event: efface\\ndata: \\{"id":${m.id}\\}`));
  const moi = app.db.prepare("SELECT fiche FROM coord WHERE valeur='+261340000071'").get().fiche, id = Number(moi);
  await G.g('DELETE', `${G.U}/fiche/${id}`); await G.g('PUT', `${G.U}/reglages`, { nom: G.nom, detail: '', motdepasse: 'Riviere-Neuve-31' });     // fiche retirée et mot de passe changé : plus d'accès
  await dire('Secret'); await attendre(120); assert.ok(e.fini()); assert.ok(!e.texte().includes('Secret')); f.fermer(); await attendre(60); assert.equal(app.liaisons.size, 0);
});
test('discussion : « écrit… » transmis au groupe seulement, jamais enregistré, freiné', async () => {
  const G = await groupe(), k = await membreAvecCookie(G, 74), k2 = await membreAvecCookie(G, 75), lecteur = await G.membre(), dehors = appareil(), e = ecouter(G.U, k); await attendre(120);
  const signe = () => fetch(`${base}${G.U}/ecrit`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, cookie: k2, 'cf-connecting-ip': '10.8.75.1' }, body: '{"prenom":"Faux"}' }).then((r) => r.json());
  assert.deepEqual(await signe(), { autres: 1 }); await attendre(60); assert.match(e.texte(), /event: ecrit\ndata: \{"fiche":\d+,"prenom":"Jean Noël"\}/);
  await lecteur('POST', `${G.U}/ecrit`); assert.equal((await dehors('POST', `${G.U}/ecrit`)).s, 401); for (let i = 0; i < 40; i++) await signe(); await attendre(60);
  assert.equal(e.texte().split('event: ecrit').length - 1, 25); assert.equal((await lecteur('GET', `${G.U}/messages`)).d.messages.length, 0); e.fermer();
});
test('discussion : pages de 50, envois en rafale freinés, anciens messages effacés', async () => {
  const G = await groupe(), a = await G.membre(), M = `${G.U}/messages`; await a('POST', `${G.U}/fiche`, F(81)); const g = app.db.prepare('SELECT id FROM groupes WHERE slug=?').get(G.slug).id, fi = (await a('GET', `${G.U}/etat`)).d.moi;
  const p = app.db.prepare('INSERT INTO messages (groupe,fiche,texte,cree) VALUES (?,?,?,?)'); app.db.exec('BEGIN'); for (let i = 1; i <= 50005; i++) p.run(g, fi, `n${i}`, i); app.db.exec('COMMIT');
  const l1 = (await a('GET', M)).d; assert.equal(l1.messages.length, 50); assert.ok(l1.reste); assert.equal(l1.messages.at(-1).texte, 'n50005'); const l2 = (await a('GET', `${M}?avant=${l1.messages[0].id}`)).d; assert.equal(l2.messages.at(-1).texte, 'n49955');
  const s = []; for (let i = 0; i < 10; i++) s.push((await a('POST', M, { texte: `r${i}` })).s); assert.deepEqual([...new Set(s)], [201, 429]); assert.equal(s.filter((x) => x === 201).length, 8);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM messages WHERE groupe=?').get(g).n, 50000); assert.equal((await a('GET', `${M}?avant=1%20OR%201`)).s, 200);
  assert.equal((await G.g('DELETE', G.U, { actuel: GEST })).s, 200); assert.equal(app.db.prepare('SELECT COUNT(*) n FROM messages WHERE groupe=?').get(g).n, 0);
});
test('infos importantes : lues par tous, écrites, modifiées et supprimées par les gestionnaires seulement', async () => {
  const G = await groupe(), B = await groupe(), a = await G.membre(), lecteur = await G.membre(), dehors = appareil(), I = `${G.U}/infos`, info = { titre: 'Examen <b>déplacé</b>', texte: 'Le 12 janvier\n\n\n\nsalle 4' };
  await a('POST', `${G.U}/fiche`, F(91)); for (const x of [a, lecteur]) assert.equal((await x('POST', I, info)).s, 403); assert.equal((await dehors('POST', I, info)).s, 401); assert.equal((await dehors('GET', I)).s, 401); assert.equal((await B.g('GET', I)).s, 401);
  assert.deepEqual(Object.keys((await G.g('POST', I, { titre: ' ', texte: '' })).d.erreurs), ['titre', 'texte']); assert.equal((await G.g('POST', I, { titre: 't'.repeat(101), texte: 'x'.repeat(2001) })).s, 422);
  const r = await G.g('POST', I, info); assert.equal(r.s, 201); const i = r.d.infos[0]; assert.equal(i.titre, info.titre); assert.equal(i.texte, 'Le 12 janvier\n\nsalle 4');
  assert.equal((await lecteur('GET', `${G.U}/etat`)).d.infos.length, 1); assert.equal((await a('GET', `${G.U}/messages`)).d.infos.length, 1);
  for (const x of [a, lecteur]) { assert.equal((await x('PUT', `${I}/${i.id}`, info)).s, 403); assert.equal((await x('DELETE', `${I}/${i.id}`)).s, 403); } assert.equal((await dehors('DELETE', `${I}/${i.id}`)).s, 401);
  assert.equal((await B.g('DELETE', `${B.U}/infos/${i.id}`)).s, 404); assert.equal((await B.g('PUT', `${B.U}/infos/${i.id}`, info)).s, 404);                        // le gestionnaire d'un autre groupe non plus
  // un membre nommé gestionnaire peut publier après son code personnel, et plus du tout quand on lui retire ce rôle
  const moi = (await a('GET', `${G.U}/etat`)).d.moi; await G.g('PUT', `${G.U}/gestionnaires/${moi}`); assert.equal((await a('POST', I, info)).s, 403); assert.equal((await a('POST', `${G.U}/gerer`, { codeActuel: P })).s, 200);
  const r2 = await a('POST', I, { titre: 'Deuxième', texte: 'ok' }); assert.equal(r2.s, 201); assert.equal(r2.d.infos[0].par, 'Jean Noël RAKOTO'); assert.equal((await a('PUT', `${I}/${i.id}`, { titre: 'Corrigé', texte: 'neuf' })).d.infos[1].titre, 'Corrigé');
  await G.g('DELETE', `${G.U}/gestionnaires/${moi}`); assert.equal((await a('DELETE', `${I}/${i.id}`)).s, 403); await G.g('DELETE', `${G.U}/fiche/${moi}`); assert.equal((await lecteur('GET', I)).d.infos[0].par, 'le gestionnaire');
  assert.equal((await G.g('DELETE', `${I}/${i.id}`)).d.infos.length, 1); assert.equal((await G.g('DELETE', `${I}/${i.id}`)).s, 404); assert.ok(!('infos' in (await dehors('GET', `${G.U}/etat`)).d));
});
test('tutoriels : page sans script, vidéos envoyées par morceaux, rien d’autre du disque', async () => {
  const a = appareil(), p = await a('GET', '/tutoriels'); assert.equal(p.s, 200); assert.match(p.d, /Titre &lt;b&gt;/); assert.match(p.d, /1 min 02 s/); assert.ok(!p.d.includes('Absent')); assert.ok(!/\{\{|<script src/.test(p.d)); assert.match(p.h.get('content-security-policy'), /media-src 'self'/);
  assert.match((await a('GET', '/')).d, /href="\/tutoriels">Tutoriels/); const V = /src="([^"]+\.mp4\?v=\w+)"/.exec(p.d)[1], lire = async (h = {}, m = 'GET', u = V) => { const r = await fetch(base + u, { method: m, redirect: 'manual', headers: h }); return { s: r.status, h: r.headers, c: Buffer.from(await r.arrayBuffer()) }; };
  let r = await lire(); assert.equal(r.s, 200); assert.ok(r.c.equals(OCTETS)); assert.equal(r.h.get('accept-ranges'), 'bytes'); assert.match(r.h.get('cache-control'), /immutable/); assert.equal((await lire({ 'If-None-Match': r.h.get('etag') })).s, 304);
  for (const [plage, d, f] of [['bytes=0-1', 0, 2], ['bytes=100-', 100, 5000], ['bytes=-50', 4950, 5000], ['bytes=4990-9999', 4990, 5000]]) { r = await lire({ Range: plage }); assert.equal(r.s, 206, plage); assert.ok(r.c.equals(OCTETS.subarray(d, f)), plage); assert.equal(r.h.get('content-range'), `bytes ${d}-${f - 1}/5000`); }
  for (const plage of ['bytes=5000-', 'bytes=9-2', 'bytes=-0']) assert.equal((await lire({ Range: plage })).s, 416, plage); assert.equal((await lire({ Range: 'bytes=0-1,5-6' })).s, 200); assert.equal((await lire({ Range: 'bytes=0-1', 'If-Range': '"vieux"' })).s, 200);
  r = await lire({}, 'HEAD'); assert.equal(r.c.length, 0); assert.equal(r.h.get('content-length'), '5000'); assert.equal((await lire({}, 'POST')).s, 405);
  for (const u of ['/tutoriels/films.json', '/tutoriels/absent.mp4', '/tutoriels/..%2fserveur.js', '/tutoriels/', '/__proto__', '/constructor', '/tutoriels.html']) assert.equal((await lire({}, 'GET', u)).s, 302, u);
});
test('discussion : « vu » avec les noms, par lots, jamais en arrière, jamais pour un autre groupe', async () => {
  const G = await groupe(), B = await groupe(), k1 = await membreAvecCookie(G, 61), k2 = await membreAvecCookie(G, 62), lecteur = await G.membre(), dehors = appareil(), autre = await B.membre(), M = `${G.U}/messages`;
  const vu = (k, message) => fetch(`${base}${G.U}/vu`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, cookie: k, 'cf-connecting-ip': '10.8.61.1' }, body: JSON.stringify({ message }) }).then((r) => r.json());
  const ecrire = (k, texte) => fetch(base + M, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, cookie: k, 'cf-connecting-ip': '10.8.61.2' }, body: JSON.stringify({ texte }) }).then((r) => r.json());
  const un = (await ecrire(k1, 'un')).id, deux = (await ecrire(k1, 'deux')).id, vus = async () => { app.ecrireVus(); return (await lecteur('GET', M)).d.vus; };
  let l = await vus(); assert.equal(l.length, 1); assert.equal(l[0].message, deux);                              // l'auteur a vu ses propres messages
  const e = ecouter(G.U, k1); await attendre(150); for (const x of [un, deux, un]) assert.deepEqual(await vu(k2, x), { ok: true }); await attendre(1150);
  assert.equal(e.texte().split('event: vu').length - 1, 1); assert.match(e.texte(), new RegExp(`event: vu\\ndata: \\[\\{"fiche":\\d+,"message":${deux},"nom":"RAKOTO","prenom":"Jean Noël"\\}\\]`)); await vu(k2, un); await attendre(1150); assert.equal(e.texte().split('event: vu').length - 1, 1); e.fermer();
  l = await vus(); assert.equal(l.length, 2); assert.ok(l.every((x) => x.message === deux)); assert.deepEqual(Object.keys(l[0]).sort(), ['fiche', 'message', 'nom', 'prenom']);
  await vu(k2, 9e15); assert.ok((await vus()).every((x) => x.message === deux)); for (const x of ['1', null, -1, 1.5, 0]) assert.deepEqual(await vu(k2, x), { ok: false });       // jamais un message qui n'existe pas
  assert.deepEqual((await lecteur('POST', `${G.U}/vu`, { message: deux })).d, { ok: false }); assert.equal((await dehors('POST', `${G.U}/vu`, { message: deux })).s, 401); assert.equal((await autre('POST', `${G.U}/vu`, { message: deux })).s, 401); assert.equal((await vus()).length, 2);
  await G.g('DELETE', `${G.U}/fiche/${l[1].fiche}`); assert.equal((await vus()).length, 1);
});

// ---- pièces jointes et membres en ligne
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3000, 7)]), WEBP = Buffer.concat([Buffer.from('RIFF....WEBPVP8 '), Buffer.alloc(200, 5)]), WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(900, 3)]);
const joindre = (G, k, p, corps, h = {}) => fetch(`${base}${G.U}/pieces?${new URLSearchParams(p)}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Origin: base, cookie: k, 'cf-connecting-ip': '10.8.91.1', ...h }, body: corps }).then(async (r) => ({ s: r.status, d: await r.json() }));
const lirePiece = (U, k, id, h = {}) => fetch(`${base}${U}/pieces/${id}`, { headers: { cookie: k, 'cf-connecting-ip': '10.8.91.2', ...h } }).then(async (r) => ({ s: r.status, h: r.headers, c: Buffer.from(await r.arrayBuffer()) }));
test('pièces jointes : photo, vocal et fichier, lus par les membres seulement', async () => {
  const G = await groupe(), B = await groupe(), k = await membreAvecCookie(G, 31), k2 = await membreAvecCookie(B, 32), e = ecouter(G.U, k); await attendre(120);
  let r = await joindre(G, k, { genre: 'image', nom: 'été.webp', mini: WEBP.length, l: 1600, h: 1200, texte: 'Voici  <b>' }, Buffer.concat([WEBP, JPG])); assert.equal(r.s, 201, JSON.stringify(r.d)); const p = r.d.piece;
  assert.deepEqual([r.d.texte, p.genre, p.nom, p.taille, p.l, p.h, p.mini], ['Voici <b>', 'image', 'été.webp', JPG.length, 1600, 1200, true]); await attendre(60); assert.ok(e.texte().includes(p.id)); e.fermer();
  let x = await lirePiece(G.U, k, p.id); assert.equal(x.s, 200); assert.ok(x.c.equals(JPG)); assert.equal(x.h.get('content-type'), 'image/jpeg'); assert.match(x.h.get('content-security-policy'), /sandbox/); assert.match(x.h.get('cache-control'), /private/); assert.match(x.h.get('content-disposition'), /^inline/);
  x = await lirePiece(G.U, k, `${p.id}/mini`); assert.ok(x.c.equals(WEBP)); assert.equal(x.h.get('content-type'), 'image/webp'); assert.match((await lirePiece(G.U, k, `${p.id}?telecharger`)).h.get('content-disposition'), /^attachment; filename="ete.webp"; filename\*=UTF-8''%C3%A9t%C3%A9.webp$/);
  assert.equal((await lirePiece(G.U, '', p.id)).s, 401); assert.equal((await lirePiece(G.U, k2, p.id)).s, 401); assert.equal((await lirePiece(B.U, k2, p.id)).s, 404); assert.equal((await lirePiece(G.U, k, 'f'.repeat(32))).s, 404);
  r = await joindre(G, k, { genre: 'voix', nom: 'v.webm', duree: 4200, onde: '0123456789' }, WEBM); assert.equal(r.s, 201); assert.deepEqual([r.d.piece.duree, r.d.piece.onde], [4200, '0123456789']); x = await lirePiece(G.U, k, r.d.piece.id, { Range: 'bytes=4-9' }); assert.equal(x.s, 206); assert.ok(x.c.equals(WEBM.subarray(4, 10))); assert.equal(x.h.get('content-type'), 'audio/webm');
  r = await joindre(G, k, { genre: 'fichier', nom: '../../a\\b<c>.html' }, '<script>alert(1)</script>'); assert.equal(r.s, 201); assert.equal(r.d.piece.nom, 'a b c .html'); x = await lirePiece(G.U, k, r.d.piece.id); assert.equal(x.h.get('content-type'), 'application/octet-stream'); assert.match(x.h.get('content-disposition'), /^attachment/);
  const l = (await fetch(`${base}${G.U}/messages`, { headers: { cookie: k } }).then((y) => y.json())).messages; assert.deepEqual(l.map((m) => m.piece?.genre), ['image', 'voix', 'fichier']); const ou = path.join(dossier, 'pieces'), id = app.db.prepare('SELECT id FROM groupes WHERE slug=?').get(G.slug).id;
  assert.equal(fs.readdirSync(path.join(ou, String(id))).length, 3); assert.equal((await G.g('DELETE', `${G.U}/messages/${l[2].id}`)).s, 403); assert.equal((await fetch(`${base}${G.U}/messages/${l[2].id}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json', Origin: base, cookie: k }, body: '{}' })).status, 200); await attendre(60); assert.equal(fs.readdirSync(path.join(ou, String(id))).length, 2); assert.equal((await lirePiece(G.U, k, l[2].piece.id)).s, 404);
  assert.equal((await G.g('DELETE', G.U, { actuel: GEST })).s, 200); await attendre(80); assert.ok(!fs.existsSync(path.join(ou, String(id)))); assert.equal(app.db.prepare('SELECT COUNT(*) n FROM pieces WHERE groupe=?').get(id).n, 0);
});
test('pièces jointes : refus clairs, rien ne reste sur le disque', async () => {
  const G = await groupe(), k = await membreAvecCookie(G, 41), lecteur = await G.membre(), id = app.db.prepare('SELECT id FROM groupes WHERE slug=?').get(G.slug).id;
  const f = (p, c, h) => joindre(G, k, { genre: 'fichier', nom: 'x.pdf', ...p }, c, h).then((r) => r.s); const attente = () => app.debloquer();
  assert.equal(await f({ genre: 'image' }, '<svg onload=alert(1)>'), 422); assert.equal(await f({ genre: 'voix' }, JPG), 422); assert.equal(await f({ nom: 'jeu.exe' }, 'rien'), 422); assert.equal(await f({ nom: 'cours.pdf' }, Buffer.concat([Buffer.from('MZ'), Buffer.alloc(50)])), 422); attente();
  assert.equal(await f({ genre: 'autre' }, 'x'), 422); assert.equal(await f({}, ''), 422); assert.equal(await f({ genre: 'image', mini: 90 }, Buffer.concat([Buffer.alloc(90), JPG])), 422); assert.equal(await f({}, 'x', { Origin: 'https://ailleurs.mg' }), 403); assert.equal(await f({}, 'x', { 'Content-Type': 'text/plain' }), 415);
  assert.equal((await lecteur('POST', `${G.U}/pieces?genre=fichier&nom=a.pdf`)).s, 415); assert.equal((await joindre(G, '', { genre: 'fichier', nom: 'a.pdf' }, 'x')).s, 401); attente();
  assert.equal((await joindre(G, k, { genre: 'fichier', nom: 'gros.zip' }, Buffer.alloc(15 * 1048576 + 1)).catch(() => ({ s: 413 }))).s, 413); assert.equal(await f({ nom: 'limite.zip' }, Buffer.alloc(15 * 1048576)), 201);
  app.db.prepare('UPDATE pieces SET taille=? WHERE groupe=?').run(1024 * 1048576, id); const r = await joindre(G, k, { genre: 'fichier', nom: 'a.pdf' }, 'x'); assert.equal(r.s, 507); assert.match(r.d.message, /1 Go/); assert.equal(fs.readdirSync(path.join(dossier, 'pieces', String(id))).length, 1); attente();
  // un envoi coupé en route ne laisse rien
  const net = require('node:net'), u = new URL(base), s = net.connect(u.port, u.hostname); app.db.prepare('DELETE FROM pieces WHERE groupe=?').run(id); s.write(`POST ${G.U}/pieces?genre=fichier&nom=c.pdf HTTP/1.1\r\nHost: ${u.host}\r\nOrigin: ${base}\r\nCookie: ${k}\r\nContent-Type: application/octet-stream\r\nContent-Length: 5000\r\n\r\nabc`); await attendre(150); assert.ok(fs.readdirSync(path.join(dossier, 'pieces', String(id))).some((n) => n.endsWith('.tmp'))); s.destroy(); await attendre(200); assert.ok(!fs.readdirSync(path.join(dossier, 'pieces', String(id))).some((n) => n.endsWith('.tmp')));
});
test('membres en ligne : annoncés au groupe, une courte coupure ne compte pas', async () => {
  const G = await groupe(), k1 = await membreAvecCookie(G, 51), k2 = await membreAvecCookie(G, 52), lecteur = await membreAvecCookie(await groupe(), 53), a = ecouter(G.U, k1), dernier = () => JSON.parse([...a.texte().matchAll(/event: presents\ndata: (.*)/g)].at(-1)[1]); await attendre(600);
  assert.equal(dernier().length, 1); let b = ecouter(G.U, k2); await attendre(700); assert.equal(dernier().length, 2); b.fermer(); await attendre(300); b = ecouter(G.U, k2); await attendre(1600); assert.equal(dernier().length, 2);
  b.fermer(); await attendre(1700); assert.equal(dernier().length, 1); assert.equal((await fetch(`${base}${G.U}/direct`, { headers: { cookie: lecteur } })).status, 401); a.fermer();
});
test('discussion : chacun modifie ses messages, jamais ceux des autres', async () => {
  const G = await groupe(), a = await G.membre(), b = await G.membre(), lecteur = await G.membre(), dehors = appareil(), M = `${G.U}/messages`; await a('POST', `${G.U}/fiche`, F(21)); await b('POST', `${G.U}/fiche`, F(22)); const m = (await a('POST', M, { texte: 'Bonjour' })).d; assert.ok(!m.modifie);
  for (const x of [b, G.g, lecteur]) assert.equal((await x('PUT', `${M}/${m.id}`, { texte: 'faux' })).s, 403); assert.equal((await dehors('PUT', `${M}/${m.id}`, { texte: 'faux' })).s, 401);
  const k = await membreAvecCookie(G, 23), e = ecouter(G.U, k); await attendre(120); let r = await a('PUT', `${M}/${m.id}`, { texte: ' Bonsoir <i> ' }); assert.equal(r.s, 200); assert.deepEqual([r.d.texte, r.d.modifie, r.d.date, r.d.id], ['Bonsoir <i>', true, m.date, m.id]); await attendre(60); assert.match(e.texte(), /event: modifie\ndata: .*Bonsoir/);
  assert.equal((await a('PUT', `${M}/${m.id}`, { texte: '  ' })).s, 422); assert.equal((await a('PUT', `${M}/${m.id}`, { texte: 'x'.repeat(1001) })).s, 422); assert.equal((await a('PUT', `${M}/${m.id}`, { texte: 'Bonsoir <i>' })).s, 200); await attendre(60); assert.equal(e.texte().split('event: modifie').length - 1, 1); e.fermer();
  const p = (await joindre(G, k, { genre: 'image', nom: 'p.jpg', texte: 'légende' }, JPG)).d, ch = (texte) => fetch(`${base}${M}/${p.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base, cookie: k }, body: JSON.stringify({ texte }) }).then((x) => x.json()); r = await ch(''); assert.equal(r.texte, ''); assert.equal(r.piece.id, p.piece.id);      // la légende d'une photo peut être retirée
  assert.equal((await lecteur('GET', M)).d.messages[0].texte, 'Bonsoir <i>'); await a('DELETE', `${M}/${m.id}`); assert.equal((await a('PUT', `${M}/${m.id}`, { texte: 'trop tard' })).s, 404);
});
test('fichiers : liste complète du groupe, par type, par pages, jamais ceux d’un autre groupe', async () => {
  const G = await groupe(), B = await groupe(), k = await membreAvecCookie(G, 11), lecteur = await G.membre(), voisin = await B.membre(), P = `${G.U}/pieces`; app.debloquer();
  assert.deepEqual((await lecteur('GET', P)).d, { pieces: [], reste: false, combien: {}, auteurs: [] }); assert.equal((await appareil()('GET', P)).s, 401); assert.equal((await voisin('GET', P)).s, 401);
  await joindre(G, k, { genre: 'fichier', nom: 'un.pdf' }, 'abc'); await joindre(G, k, { genre: 'image', nom: 'deux.jpg' }, JPG); await joindre(G, k, { genre: 'voix', nom: 'v.webm', duree: 3000 }, WEBM); const d = (await lecteur('GET', P)).d;
  assert.deepEqual(d.pieces.map((m) => m.piece.nom), ['v.webm', 'deux.jpg', 'un.pdf']); assert.deepEqual(d.combien, { fichier: 1, image: 1, voix: 1 }); assert.equal(d.pieces[2].nom, 'RAKOTO'); assert.deepEqual((await lecteur('GET', `${P}?genre=image`)).d.pieces.map((m) => m.piece.nom), ['deux.jpg']);
  const k2 = await membreAvecCookie(G, 12); await joindre(G, k2, { genre: 'fichier', nom: 'Résumé 100%.docx', texte: 'chapitre Électricité' }, 'x'); const noms = async (q) => (await lecteur('GET', `${P}?${new URLSearchParams(q)}`)).d.pieces.map((m) => m.piece.nom), r = (await lecteur('GET', P)).d;      // filtres : nom sans accent, légende, personne, type
  assert.equal(r.auteurs.length, 2); assert.deepEqual(await noms({ q: 'RESUME' }), ['Résumé 100%.docx']); assert.deepEqual(await noms({ q: 'electricite chap' }), ['Résumé 100%.docx']); assert.deepEqual(await noms({ q: '%' }), ['Résumé 100%.docx']); assert.deepEqual(await noms({ q: '_' }), []); assert.deepEqual(await noms({ q: "' OR 1=1 --" }), []);
  const un = r.pieces.at(-1).fiche; assert.deepEqual(await noms({ de: un, genre: 'fichier' }), ['un.pdf']); assert.equal((await noms({ de: un })).length, 3); assert.deepEqual(await noms({ de: 999999 }), []); assert.deepEqual((await lecteur('GET', `${P}?de=${un}`)).d.combien, { fichier: 1, image: 1, voix: 1 }); await app.db.prepare("DELETE FROM pieces WHERE nom LIKE 'Résumé%'").run();
  const id = app.db.prepare('SELECT id FROM groupes WHERE slug=?').get(G.slug).id, a = app.db.prepare("INSERT INTO messages (groupe,texte,cree) VALUES (?,'',1)"), b = app.db.prepare("INSERT INTO pieces (id,message,groupe,genre,type,nom,taille) VALUES (?,?,?,'fichier','application/octet-stream',?,1)"); for (let i = 0; i < 60; i++) b.run(String(i).padStart(32, 'a'), Number(a.run(id).lastInsertRowid), id, `n${i}`);
  const p1 = (await lecteur('GET', P)).d; assert.equal(p1.pieces.length, 50); assert.ok(p1.reste); const p2 = (await lecteur('GET', `${P}?avant=${p1.pieces.at(-1).id}`)).d; assert.equal(p2.pieces.length, 13); assert.ok(!p2.reste); assert.equal((await voisin('GET', `${B.U}/pieces`)).d.pieces.length, 0);
});
test('réactions : une par personne, visibles de tous en direct, jamais depuis un autre groupe', async () => {
  const G = await groupe(), B = await groupe(), a = await G.membre(), b = await G.membre(), lecteur = await G.membre(), voisin = await B.membre(), M = `${G.U}/messages`; app.debloquer(); await a('POST', `${G.U}/fiche`, F(61)); await b('POST', `${G.U}/fiche`, F(62)); await voisin('POST', `${B.U}/fiche`, F(63));
  const m = (await a('POST', M, { texte: 'Réussi' })).d, R = `${M}/${m.id}/reaction`; assert.deepEqual(m.reactions, []); const k = await membreAvecCookie(G, 64), e = ecouter(G.U, k); await attendre(120);
  let r = await b('PUT', R, { genre: 'flamme' }); assert.equal(r.s, 200); assert.deepEqual(r.d.reactions.map((x) => x.genre), ['flamme']); assert.match(r.d.reactions[0].qui, /RAKOTO/); await attendre(60); assert.match(e.texte(), /event: reaction\ndata: .*flamme/); e.fermer();
  r = await b('PUT', R, { genre: 'coeur' }); assert.deepEqual(r.d.reactions.map((x) => x.genre), ['coeur']); r = await a('PUT', R, { genre: 'coeur' }); assert.equal(r.d.reactions.length, 2); assert.equal((await lecteur('GET', M)).d.messages[0].reactions.length, 2);
  assert.equal((await a('PUT', R, { genre: '<b>' })).s, 422); assert.equal((await a('PUT', R, { genre: 5 })).s, 422); assert.equal((await lecteur('PUT', R, { genre: 'rire' })).s, 403); assert.equal((await voisin('PUT', R, { genre: 'rire' })).s, 401); assert.equal((await voisin('PUT', `${B.U}/messages/${m.id}/reaction`, { genre: 'rire' })).s, 404); assert.equal((await a('PUT', R, { genre: 'rire' }, { Origin: 'https://exemple.org' })).s, 403);
  assert.equal((await b('PUT', R, { genre: '' })).d.reactions.length, 1); assert.equal((await a('PUT', `${M}/${m.id}`, { texte: 'Réussi !' })).d.reactions.length, 1);      // corriger un message garde ses réactions
  await a('DELETE', `${M}/${m.id}`); assert.equal(app.db.prepare('SELECT COUNT(*) n FROM reactions WHERE message=?').get(m.id).n, 0); assert.equal((await a('PUT', R, { genre: 'rire' })).s, 404);
});
test('photo de profil : la sienne seulement, vue par les membres, retirée par un gestionnaire, suit dans ses groupes', async () => {
  const G = await groupe(), B = await groupe(), k = await membreAvecCookie(G, 81), k2 = await membreAvecCookie(G, 82), lecteur = await G.membre(), voisin = await B.membre(), P = `${G.U}/photo`; app.debloquer();
  const poser = (c, corps, h = {}) => fetch(`${base}${P}`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream', Origin: base, cookie: c, ...h }, body: corps }).then(async (r) => ({ s: r.status, d: await r.json() })), e = ecouter(G.U, k2); await attendre(120);
  const moi = Number(app.db.prepare("SELECT fiche FROM coord WHERE valeur='+261340000081'").get().fiche); let r = await poser(k, WEBP); assert.equal(r.s, 200, JSON.stringify(r.d)); const c = r.d.contacts.find((x) => x.id === moi); assert.match(c.photo, /^[0-9a-f]{16}$/); await attendre(120); assert.match(e.texte(), /event: gens/); e.fermer();
  const voir = (ck, v = c.photo) => fetch(`${base}${P}/${moi}?v=${v}`, { headers: { cookie: ck } }); let x = await voir(k2); assert.equal(x.status, 200); assert.ok(Buffer.from(await x.arrayBuffer()).equals(WEBP)); assert.equal(x.headers.get('content-type'), 'image/webp'); assert.match(x.headers.get('cache-control'), /private.*immutable/); assert.match((await voir(k2, 'vieux')).headers.get('cache-control'), /no-store/); assert.equal((await voir('')).status, 401);
  assert.equal((await poser(k, '<svg onload=alert(1)>'.padEnd(200))).s, 422); assert.equal((await poser(k, Buffer.concat([JPG, Buffer.alloc(150000)]))).s, 413); assert.equal((await poser(k, WEBP, { Origin: 'https://ailleurs.mg' })).s, 403); assert.equal((await poser('', WEBP)).s, 401); app.debloquer();
  assert.equal((await fetch(`${base}${P}/${moi}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json', Origin: base, cookie: k2 }, body: '{}' })).status, 403); assert.equal((await lecteur('DELETE', `${P}/${moi}`)).s, 403); assert.equal((await voisin('GET', `${B.U}/photo/${moi}`)).s, 404); assert.equal((await voisin('GET', `${G.U}/gens`)).s, 401);
  // la fiche reprise dans un autre groupe garde la photo ; un gestionnaire ne retire que celle de son groupe
  const autre = await B.membre(); r = await autre('POST', `${B.U}/retrouver`, { identifiant: '034 00 000 81', codeActuel: F(81).nouveauCode }); assert.equal(r.s, 201, JSON.stringify(r.d)); assert.equal(r.d.contacts.find((y) => y.id === r.d.moi).photo, c.photo);
  assert.equal((await G.g('DELETE', `${P}/${moi}`)).s, 200); assert.equal((await voir(k2)).status, 404); assert.ok((await autre('GET', `${B.U}/gens`)).d.contacts.find((y) => y.id === r.d.moi).photo);
});
test('infos importantes : qui les a vues, sans compter l’auteur, remis à zéro si le texte change', async () => {
  const G = await groupe(), B = await groupe(), a = await G.membre(), b = await G.membre(), lecteur = await G.membre(), voisin = await B.membre(); await a('POST', `${G.U}/fiche`, F(91)); await b('POST', `${G.U}/fiche`, F(92)); await voisin('POST', `${B.U}/fiche`, F(93)); const I = `${G.U}/infos`, l = async () => (await lecteur('GET', I)).d.infos[0];
  await G.g('POST', I, { titre: 'Examen', texte: 'Le 14 janvier' }); const i = await l(); assert.deepEqual(i.vus, []); const k = await membreAvecCookie(G, 94), e = ecouter(G.U, k); await attendre(120);
  assert.equal((await a('POST', `${I}/vues`, { infos: [i.id, 'x', -1, 99999] })).s, 200); await attendre(60); assert.match(e.texte(), new RegExp(`event: infovues\\ndata: .*"infos":\\[${i.id}\\]`)); await a('POST', `${I}/vues`, { infos: [i.id] }); await b('POST', `${I}/vues`, { infos: [i.id] }); await attendre(60); assert.equal(e.texte().split('event: infovues').length - 1, 2); e.fermer(); assert.equal((await l()).vus.length, 2);
  assert.equal((await lecteur('POST', `${I}/vues`, { infos: [i.id] })).s, 403); await voisin('POST', `${B.U}/infos/vues`, { infos: [i.id] }); assert.equal((await l()).vus.length, 2); assert.equal((await a('POST', `${I}/vues`, {})).s, 200);
  await G.g('PUT', `${I}/${i.id}`, { titre: 'Examen', texte: 'Le 14 janvier' }); assert.equal((await l()).vus.length, 2); await G.g('PUT', `${I}/${i.id}`, { titre: 'Examen', texte: 'Le 15 janvier' }); assert.equal((await l()).vus.length, 0); assert.equal((await G.g('DELETE', `${I}/${i.id}`)).s, 200);
});
test('infos importantes : photos déposées puis publiées ensemble, dans l’ordre voulu, avec légendes, effacées avec l’info', async () => {
  const G = await groupe(), B = await groupe(), lecteur = await G.membre(), voisin = await B.membre(), I = `${G.U}/infos`; const jpg = Buffer.concat([Buffer.from('ffd8ffe000104a464946', 'hex'), Buffer.alloc(400, 7)]), id = app.db.prepare('SELECT id FROM groupes WHERE slug=?').get(G.slug).id, range = path.join(dossier, 'pieces', String(id)), sur = () => (fs.existsSync(range) ? fs.readdirSync(range).length : 0);
  const poser = (q, U, corps, p = {}) => q('POST', `${U}/infos/photos?${new URLSearchParams({ genre: 'image', nom: 'a.jpg', l: 800, h: 600, ...p })}`, corps);
  const l = []; for (let k = 0; k < 10; k++) { const r = await poser(G.g, G.U, jpg); assert.equal(r.s, 201, JSON.stringify(r.d)); l.push(r.d.id); }                             // dix de suite, sans être freiné
  assert.equal((await poser(lecteur, G.U, jpg)).s, 403); assert.equal((await poser(G.g, G.U, Buffer.from('<svg onload=alert(1)>'))).s, 422); assert.equal((await poser(G.g, G.U, Buffer.from('MZ programme'))).s, 422); assert.equal((await lecteur('GET', I)).d.infos.length, 0);
  assert.equal((await G.g('POST', I, { titre: 'Sans rien', texte: '' })).s, 422); assert.equal((await G.g('POST', I, { titre: 'x', texte: 'y', photos: [...l, l[0]].map((x) => ({ id: x })) })).s, 422); assert.equal((await G.g('POST', I, { titre: 'x', texte: 'y', photos: [{ id: l[0] }, { id: l[0] }] })).s, 422);
  const vole = (await poser(B.g, B.U, jpg)).d.id; assert.equal((await G.g('POST', I, { titre: 'x', texte: 'y', photos: [{ id: vole }] })).s, 422); assert.equal((await G.g('POST', I, { titre: 'x', texte: 'y', photos: [{ id: l[0], legende: 'a'.repeat(201) }] })).s, 422);
  const r = await G.g('POST', I, { titre: 'Sortie au port', texte: '', photos: [l[2], l[0], l[1]].map((x, k) => ({ id: x, legende: k ? '' : 'Le <b>quai</b>' })) }); assert.equal(r.s, 201, JSON.stringify(r.d)); const i = (await lecteur('GET', I)).d.infos[0]; assert.deepEqual(i.photos.map((p) => p.id), [l[2], l[0], l[1]]); assert.equal(i.photos[0].legende, 'Le <b>quai</b>'); assert.equal(i.photos[0].l, 800);
  let x = await lecteur('GET', `${I}/photos/${l[0]}`); assert.equal(x.s, 200); assert.equal(x.h.get('content-type'), 'image/jpeg'); assert.match(x.h.get('content-security-policy'), /default-src 'none'/); assert.equal((await voisin('GET', `${I}/photos/${l[0]}`)).s >= 400, true); assert.equal((await voisin('GET', `${B.U}/infos/photos/${l[0]}`)).s, 404); assert.equal((await appareil()('GET', `${I}/photos/${l[0]}`)).s >= 400, true);
  const avant = sur(); await G.g('PUT', `${I}/${i.id}`, { titre: 'Sortie au port', texte: 'Samedi' }); assert.equal((await lecteur('GET', I)).d.infos[0].photos.length, 3);                       // une ancienne page ne parle pas des photos : elles restent
  await G.g('PUT', `${I}/${i.id}`, { titre: 'Sortie au port', texte: 'Samedi', photos: [{ id: l[1], legende: 'Départ' }, { id: l[5] }] }); const j = (await lecteur('GET', I)).d.infos[0]; assert.deepEqual(j.photos.map((p) => [p.id, p.legende]), [[l[1], 'Départ'], [l[5], '']]); await attendre(80); assert.equal(sur(), avant - 2);
  const autre = await G.g('POST', I, { titre: 'Autre', texte: '', photos: [{ id: l[1] }] }); assert.equal(autre.s, 422);                       // une photo déjà publiée ne passe pas d'une info à l'autre
  await G.g('DELETE', `${I}/${i.id}`); await attendre(80); assert.equal(sur(), avant - 4); app.db.prepare('UPDATE photos_infos SET cree=1 WHERE groupe=? AND info IS NULL').run(id); await poser(G.g, G.U, jpg); await attendre(80); assert.equal(sur(), 1);      // les dépôts oubliés partent au bout d'un jour
});
test('fichiers d’une fiche : images et PDF avec description, lus par le propriétaire et les gestionnaires seulement', async () => {
  const G = await groupe(), B = await groupe(), a = await G.membre(), b = await G.membre(), lecteur = await G.membre(), dehors = appareil(); await a('POST', `${G.U}/fiche`, F(71)); await b('POST', `${G.U}/fiche`, F(72)); const etat = async (q) => (await q('GET', `${G.U}/etat`)).d, moi = (await etat(a)).moi;
  const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(3000, 65)]), jpg = Buffer.concat([Buffer.from('ffd8ffe000104a464946', 'hex'), Buffer.alloc(400, 7)]), id = app.db.prepare('SELECT id FROM groupes WHERE slug=?').get(G.slug).id, range = path.join(dossier, 'pieces', String(id)), sur = () => (fs.existsSync(range) ? fs.readdirSync(range).length : 0);
  const poser = (q, corps, p) => q('POST', `${G.U}/fichiers?${new URLSearchParams(p)}`, corps), F1 = { genre: 'fichier', nom: 'diplôme.pdf', texte: 'Licence, 2025' };
  assert.equal((await poser(lecteur, pdf, F1)).s, 403); assert.ok((await poser(dehors, pdf, F1)).s >= 401); for (const [c, p] of [[Buffer.from('<html><script>'), F1], [Buffer.from('MZ....'), F1], [Buffer.concat([Buffer.from('PK'), Buffer.alloc(50)]), { ...F1, nom: 'x.docx' }], [Buffer.from('%PDF-1.4'), { genre: 'image', nom: 'x.png' }], [jpg, { genre: 'voix', nom: 'x' }], [pdf, { ...F1, texte: 'a'.repeat(201) }]]) assert.equal((await poser(a, c, p)).s, 422); assert.equal((await poser(a, Buffer.concat([pdf, Buffer.alloc(5 * 1048576)]), F1)).s, 413); assert.equal(sur(), 0);
  let r = await poser(a, pdf, F1); assert.equal(r.s, 201, JSON.stringify(r.d)); const f = r.d.fichiers[0]; assert.equal(f.description, 'Licence, 2025'); r = await poser(a, jpg, { genre: 'image', nom: 'carte.jpg', l: 80, h: 60 }); assert.equal(r.d.fichiers.length, 2); assert.equal(r.d.fichiers[1].description, '');
  const vu = async (q) => (await etat(q)).contacts.find((c) => c.id === moi).fichiers; assert.equal(await vu(a), 2); assert.equal(await vu(G.g), 2); assert.equal(await vu(b), undefined); assert.equal(await vu(lecteur), undefined);        // les autres ne savent même pas qu'il y en a
  const L = `${G.U}/fiche/${moi}/fichiers`, X = `${G.U}/fichiers/${f.id}`; assert.equal((await a('GET', L)).d.fichiers.length, 2); assert.equal((await G.g('GET', L)).d.fichiers.length, 2); assert.equal((await b('GET', L)).s, 403); assert.equal((await lecteur('GET', L)).s, 403); assert.ok((await dehors('GET', L)).s >= 401); assert.ok((await B.g('GET', L)).s >= 401); assert.equal((await B.g('GET', `${B.U}/fichiers/${f.id}`)).s, 404);
  for (const q of [b, lecteur]) { assert.equal((await q('GET', X)).s, 404); assert.equal((await q('DELETE', X)).s, 404); assert.equal((await q('PUT', X, { description: 'x' })).s, 404); } let x = await G.g('GET', X); assert.equal(x.s, 200); assert.equal(x.h.get('content-type'), 'application/pdf'); assert.match(x.h.get('content-disposition'), /^inline/); assert.match(x.h.get('cache-control'), /no-store/); assert.equal(x.h.get('x-content-type-options'), 'nosniff'); assert.match((await a('GET', `${X}?telecharger`)).h.get('content-disposition'), /^attachment/);
  assert.equal((await a('PUT', X, { description: 'Licence de physique' })).d.fichiers[0].description, 'Licence de physique'); for (let k = 0; k < 8; k++) assert.equal((await poser(a, pdf, F1)).s, 201); assert.equal((await poser(a, pdf, F1)).s, 422); assert.equal(sur(), 10); assert.equal((await a('DELETE', X)).d.fichiers.length, 9); await attendre(60); assert.equal(sur(), 9);
  const moi2 = app.db.prepare('SELECT COUNT(*) n FROM pieces_fiches').get().n; await G.g('DELETE', `${G.U}/fiche/${moi}`); await attendre(80); assert.equal(sur(), 0); assert.equal(app.db.prepare('SELECT COUNT(*) n FROM pieces_fiches').get().n, moi2 - 9);      // la fiche effacée emporte ses fichiers
});
test('vidéos : envoyées réduites, lues sur place par morceaux, rangées à part des documents', async () => {
  const G = await groupe(), B = await groupe(), a = await G.membre(), b = await G.membre(), dehors = appareil(); await a('POST', `${G.U}/fiche`, F(91)); const P = `${G.U}/pieces`, poser = (q, c, p) => q('POST', `${P}?${new URLSearchParams({ genre: 'video', nom: 'sortie.mp4', ...p })}`, c);
  const mini = Buffer.concat([Buffer.from('RIFF0000WEBPVP8 '), Buffer.alloc(200, 3)]), film = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(9000, 5)]); let r = await poser(a, Buffer.concat([mini, film]), { mini: mini.length, l: 960, h: 540, duree: 12000, texte: 'Le port' }); assert.equal(r.s, 201, JSON.stringify(r.d));
  const x = r.d.piece; assert.deepEqual([x.genre, x.l, x.h, x.duree, x.mini, x.taille], ['video', 960, 540, 12000, true, film.length]); const l = (await b('GET', `${G.U}/messages`)).d.messages.at(-1); assert.equal(l.piece.genre, 'video'); assert.equal(l.texte, 'Le port');
  const v = await b('GET', `${P}/${x.id}`); assert.equal(v.s, 200); assert.equal(v.h.get('content-type'), 'video/mp4'); assert.match(v.h.get('content-disposition'), /^inline/); assert.equal(v.h.get('content-security-policy'), "default-src 'none'; sandbox"); const m = await b('GET', `${P}/${x.id}`, undefined, { Range: 'bytes=0-9' }); assert.equal(m.s, 206); assert.equal(m.h.get('content-range'), `bytes 0-9/${film.length}`); assert.equal((await b('GET', `${P}/${x.id}/mini`)).h.get('content-type'), 'image/webp'); assert.match((await b('GET', `${P}/${x.id}?telecharger`)).h.get('content-disposition'), /^attachment/);
  assert.ok((await dehors('GET', `${P}/${x.id}`)).s >= 401); assert.equal((await B.g('GET', `${B.U}/pieces/${x.id}`)).s, 404); await a('POST', `${P}?${new URLSearchParams({ genre: 'fichier', nom: 'cours.pdf' })}`, Buffer.from('%PDF-1.4 essai')); const L = (await b('GET', `${P}?genre=video`)).d; assert.equal(L.pieces.length, 1); assert.deepEqual(L.combien, { fichier: 1, video: 1 }); assert.equal((await b('GET', `${P}?genre=fichier`)).d.pieces[0].piece.nom, 'cours.pdf');
  for (const c of [Buffer.from('<html><script>alert(1)</script>'), Buffer.from('MZ' + 'a'.repeat(90)), mini]) assert.equal((await poser(a, c, {})).s, 422); app.debloquer(); assert.equal((await poser(a, Buffer.concat([film, Buffer.alloc(25 * 1048576)]), {})).s, 413); assert.equal((await poser(b, film, {})).s, 403); await a('DELETE', `${G.U}/messages/${r.d.id}`); assert.equal((await a('GET', `${P}/${x.id}`)).s, 404);
});
test('mot de passe facile à deviner : refusé à la création, signalé aux seuls gestionnaires, oublié une fois changé', async () => {
  for (const [m, n] of [['Chorale2026M2', 'Chorale2026'], ['chorale-2026-2027', 'Chorale2026'], ['Promo Chorale 2026', 'Chorale2026'], ['clubphoto123', 'Club Photo'], ['Bonjour2026', 'Chorale'], ['Photo Club 99', 'Club Photo']]) { assert.ok(mdpPrevisible(m, [n]), m); assert.ok(mdpFaible(m, [n]), m); }
  for (const [m, n] of [['Classe_Verte_2026', 'Chorale2026'], ['Soleil-Bleu-24', 'Club Photo'], ['K7QH-MNPA-RSTW', 'Chorale2026'], ['Riviere-Verte-8', 'Équipe de foot'], ['83947261', 'Chorale']]) assert.equal(mdpPrevisible(m, [n]), false, m);
  const G = await groupe(), a = await G.membre(), { slug } = (await a('GET', `${G.U}/etat`)).d.groupe, g = app.db.prepare('SELECT id, nom FROM groupes WHERE slug=?').get(slug), facile = `${g.nom} 2026`; assert.ok(!('motFaible' in (await G.g('GET', `${G.U}/etat`)).d));
  const avant = app.db.prepare('SELECT mot FROM groupes WHERE id=?').get(g.id).mot; await app.poserMot(g.id, facile); const n = appareil(); assert.equal((await n('POST', '/api/entrer', { groupe: g.nom, motdepasse: facile })).s, 200); assert.notEqual(avant, app.db.prepare('SELECT mot FROM groupes WHERE id=?').get(g.id).mot);
  assert.equal((await G.g('GET', `${G.U}/etat`)).d.motFaible, true); assert.ok(!('motFaible' in (await n('GET', `${G.U}/etat`)).d)); assert.ok(!JSON.stringify(app.db.prepare('SELECT * FROM reglages').all()).toLowerCase().includes('2026'));
  assert.equal((await G.g('PUT', `${G.U}/reglages`, { nom: g.nom, detail: '', motdepasse: `${g.nom} 2027` })).s, 422); const r = await G.g('PUT', `${G.U}/reglages`, { nom: g.nom, detail: '', motdepasse: 'Tortue-Orange-58' }); assert.equal(r.s, 200); assert.ok(!('motFaible' in r.d));
});
test('contrôle au démarrage : un ancien mot de passe évident est signalé, une seule fois', async () => {
  const G = await groupe(), { slug } = (await G.g('GET', `${G.U}/etat`)).d.groupe, g = app.db.prepare('SELECT id, nom FROM groupes WHERE slug=?').get(slug); await app.poserMot(g.id, `${g.nom}${new Date().getFullYear()}`); app.db.prepare("DELETE FROM reglages WHERE cle LIKE 'faible:%' AND cle<>?").run(`faible:${g.id}`);
  for (const x of app.db.prepare('SELECT id FROM groupes WHERE id<>?').all(g.id)) app.db.prepare('INSERT OR REPLACE INTO reglages VALUES (?,?)').run(`faible:${x.id}`, app.sceau(app.db.prepare('SELECT * FROM groupes WHERE id=?').get(x.id)));
  assert.deepEqual(await app.auditer(), [slug]); assert.equal((await G.g('GET', `${G.U}/etat`)).d.motFaible, true); assert.deepEqual(await app.auditer(), []);
  await app.poserMot(g.id, 'Tortue-Orange-58'); assert.ok(!('motFaible' in (await G.g('GET', `${G.U}/etat`)).d)); assert.deepEqual(await app.auditer(), []); assert.match(app.reg(`faible:${g.id}`), /^ok /);
});
test('sauvegarde des fichiers : copiés sans place en plus, gardés 30 jours après leur effacement', async () => {
  const G = await groupe(), a = await G.membre(); await a('POST', `${G.U}/fiche`, F(92)); const r = await a('POST', `${G.U}/pieces?${new URLSearchParams({ genre: 'fichier', nom: 'cours.pdf' })}`, Buffer.from('%PDF-1.4 sauvegarde')); assert.equal(r.s, 201); const id = r.d.piece.id, g = String(app.db.prepare('SELECT groupe FROM pieces WHERE id=?').get(id).groupe), ici = path.join(dossier, 'pieces', g, id), la = path.join(dossier, 'sauvegardes', 'fichiers', g, id);
  app.sauvegarder(); assert.equal(fs.statSync(ici).ino, fs.statSync(la).ino); await a('DELETE', `${G.U}/messages/${r.d.id}`); app.sauvegarder(); for (let i = 0; i < 40 && fs.existsSync(ici); i++) await new Promise((ok) => setTimeout(ok, 25)); assert.ok(!fs.existsSync(ici)); assert.equal(fs.readFileSync(la, 'utf8'), '%PDF-1.4 sauvegarde');
  const vrai = Date.now; Date.now = () => vrai() + 31 * 86400000; try { app.sauvegarderFichiers(path.join(dossier, 'sauvegardes', 'fichiers')); } finally { Date.now = vrai; } assert.ok(!fs.existsSync(la)); assert.equal((await a('GET', `${G.U}/pieces/${id}`)).s, 404);
});
test('sondages et votes : demande, accord, réponse ou ignorer, clôture ; résultat selon les droits', async () => {
  const G = await groupe(), B = await groupe(), a = await G.membre(), b = await G.membre(), c = await G.membre(), lecteur = await G.membre(), dehors = appareil(), S = `${G.U}/sondages`; let i = 75; for (const q of [a, b, c, G.g]) await q('POST', `${G.U}/fiche`, F(i++));
  const base = { question: 'Quel jour ?', choix: ['Samedi', 'Dimanche'], anonyme: false }, un = async (q, id) => (await q('GET', S)).d.sondages.find((x) => x.id === id);
  assert.ok((await dehors('GET', S)).s >= 401); assert.ok((await B.g('GET', S)).s >= 401); assert.equal((await lecteur('POST', S, base)).s, 403);
  for (const x of [{ question: '' }, { choix: ['Oui'] }, { choix: ['Oui', 'oui '] }, { choix: Array.from({ length: 11 }, (_, k) => `r${k}`) }, { question: 'a'.repeat(201) }, { choix: ['a'.repeat(121), 'b'] }]) assert.equal((await a('POST', S, { ...base, ...x })).s, 422, JSON.stringify(x));
  let r = await a('POST', S, base); assert.equal(r.s, 201, JSON.stringify(r.d)); const id = r.d.sondages[0].id, X = `${S}/${id}`; assert.equal(r.d.sondages[0].etat, 'demande');
  assert.equal(await un(b, id), undefined); assert.equal(await un(lecteur, id), undefined); assert.equal((await un(G.g, id)).etat, 'demande'); assert.equal((await b('PUT', `${X}/reponse`, { choix: [0] })).s, 404); assert.equal((await a('PUT', X, { etat: 'ouvert' })).s, 403); assert.equal((await a('PUT', `${X}/reponse`, { choix: [0] })).s, 409);      // personne ne s'autorise soi-même
  assert.equal((await G.g('PUT', X, { etat: 'ouvert' })).s, 200); let x = await un(b, id); assert.equal(x.etat, 'ouvert'); assert.equal(x.comptes, undefined); assert.equal(x.noms, undefined); assert.equal(x.repondu, false);
  for (const y of [{}, { choix: [] }, { choix: [2] }, { choix: [-1] }, { choix: ['0'] }, { choix: [0, 1] }]) assert.equal((await b('PUT', `${X}/reponse`, y)).s, 422, JSON.stringify(y)); assert.equal((await lecteur('PUT', `${X}/reponse`, { choix: [0] })).s, 403);
  x = (await b('PUT', `${X}/reponse`, { choix: [0] })).d.sondages.find((y) => y.id === id); assert.deepEqual(x.comptes, [1, 0]); assert.deepEqual(x.moi, [0]); x = (await b('PUT', `${X}/reponse`, { choix: [1] })).d.sondages.find((y) => y.id === id); assert.deepEqual(x.comptes, [0, 1]); assert.equal(x.n, 1); assert.equal(x.noms[1].length, 1);      // réponse changée, pas doublée
  x = (await c('PUT', `${X}/reponse`, { ignorer: true })).d.sondages.find((y) => y.id === id); assert.equal(x.ignore, true); assert.equal(x.comptes, undefined); assert.equal(x.n, 1); assert.equal((await un(a, id)).n, 1); assert.deepEqual((await c('PUT', `${X}/reponse`, { choix: [1] })).d.sondages.find((y) => y.id === id).comptes, [0, 2]); await c('PUT', `${X}/reponse`, { ignorer: true }); assert.equal((await un(a, id)).n, 2);      // ignorer puis répondre ; une réponse donnée reste
  for (const f of ['csv', 'docx', 'pdf']) { for (const q of [b, G.g, lecteur]) assert.equal((await q('GET', `${X}/resultat.${f}`)).s, 403); r = await a('GET', `${X}/resultat.${f}`); assert.equal(r.s, 200); assert.match(r.h.get('content-disposition'), new RegExp(`^attachment; filename="sondage-quel-jour\\.${f}"$`)); assert.match(r.h.get('cache-control'), /no-store/); } assert.equal((await un(b, id)).exporter, undefined); assert.equal((await un(a, id)).exporter, true);
  assert.equal((await b('POST', `${X}/clore`)).s, 403); assert.equal((await b('DELETE', X)).s, 403); assert.equal((await B.g('DELETE', `${B.U}/sondages/${id}`)).s, 404); assert.equal((await a('POST', `${X}/clore`)).s, 200); assert.equal((await b('PUT', `${X}/reponse`, { choix: [0] })).s, 409); x = await un(lecteur, id); assert.equal(x.etat, 'clos'); assert.deepEqual(x.comptes, [0, 2]);
  await G.g('DELETE', `${G.U}/fiche/${(await b('GET', `${G.U}/etat`)).d.moi}`); x = await un(a, id); assert.deepEqual(x.comptes, [0, 2]); assert.equal(x.n, 2);      // un départ ne change pas un résultat terminé
  // vote anonyme, plusieurs réponses, avec une fin : caché à tous jusqu'au bout, et rien ne relie une voix à une personne
  r = await G.g('POST', S, { genre: 'vote', question: '=Délégué ?', choix: ['Soa', 'Hery', 'Zoé'], multiple: true, jours: 1 }); const v = r.d.sondages[0].id, V = `${S}/${v}`; assert.equal(r.d.sondages[0].etat, 'ouvert'); assert.ok(r.d.sondages[0].fin > Date.now() + 80000000); x = (await a('PUT', `${V}/reponse`, { choix: [0, 2, 0] })).d.sondages.find((y) => y.id === v); assert.equal(x.repondu, true); assert.equal(x.comptes, undefined); assert.equal(x.moi, undefined); assert.equal((await a('PUT', `${V}/reponse`, { choix: [1] })).s, 409); await c('PUT', `${V}/reponse`, { choix: [0] });
  x = await un(G.g, v); assert.equal(x.comptes, undefined); assert.equal(x.n, 2); assert.equal((await G.g('GET', `${V}/resultat.pdf`)).s, 409); assert.ok(app.db.prepare('SELECT * FROM voix WHERE sondage=?').all(v).every((y) => y.fiche === null)); app.db.prepare('UPDATE sondages SET fin=? WHERE id=?').run(Date.now() - 5, v); x = await un(a, v); assert.equal(x.etat, 'clos'); assert.deepEqual(x.comptes, [2, 0, 1]); assert.equal(x.noms, undefined); await attendre(450); assert.equal(app.db.prepare('SELECT etat FROM sondages WHERE id=?').get(v).etat, 'clos');
  const csv = (await G.g('GET', `${V}/resultat.csv`)).d; assert.match(csv, /"\(=Délégué \?\)"/); assert.match(csv, /"Soa";"2";"100"/); assert.ok(!csv.includes('Nom"')); assert.equal((await a('GET', `${V}/resultat.csv`)).s, 403);
  // refus : seul l'auteur en garde la trace
  const id3 = (await c('POST', S, base)).d.sondages[0].id; await G.g('PUT', `${S}/${id3}`, { etat: 'refuse' }); assert.equal((await un(c, id3)).etat, 'refuse'); assert.equal(await un(G.g, id3), undefined); assert.equal((await c('DELETE', `${S}/${id3}`)).s, 200); for (let k = 0; k < 5; k++) assert.equal((await c('POST', S, base)).s, 201); assert.equal((await c('POST', S, base)).s, 429);
});
test('comptes rendus : Word et PDF bien formés, texte étranger ou balises sans danger', () => {
  const r = require('../rapport'), t = '</w:t><script>&"\u0001 𝕏 😀 Tsimanampetsotsa', o = { titre: 'Résultat', question: t, texte: t, auteur: t, pied: t, infos: [[t, t]], note: t, choix: [{ t, n: 0, voix: '0 voix', part: 0 }, { t: 'm'.repeat(400), n: 3, voix: '3 voix', part: 100, tete: true }], noms: Array.from({ length: 200 }, () => [t, t]) };
  const d = r.docx(o); assert.equal(d.readUInt32LE(0), 0x04034b50); let p = 0, n = 0; while (d.readUInt32LE(p) === 0x04034b50) { const z = d.readUInt32LE(p + 18), nom = d.readUInt16LE(p + 26), x = zlib.inflateRawSync(d.subarray(p + 30 + nom, p + 30 + nom + z)); assert.equal(zlib.crc32(x), d.readUInt32LE(p + 14)); assert.ok(!x.includes('<script>') && !x.includes('\u0001')); p += 30 + nom + z; n++; } assert.equal(n, 7);
  const f = r.pdf(o), s = f.toString('latin1'), ou = Number(/startxref\n(\d+)/.exec(s)[1]); assert.ok(s.startsWith('%PDF-1.4')); assert.ok(s.startsWith('xref', ou)); [...s.slice(ou).matchAll(/^(\d{10}) 00000 n/gm)].forEach((m, k) => assert.ok(s.startsWith(`${k + 1} 0 obj`, Number(m[1])))); assert.ok(!s.includes('<script>'));
});
test('page : aucun nom de fonction ni identifiant en double (le second effacerait le premier sans rien dire)', () => {
  const lire = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), doubles = (l) => l.filter((x, i) => l.indexOf(x) !== i);
  for (const f of ['public/app.js', 'serveur.js']) assert.deepEqual(doubles([...lire(f).matchAll(/^  (?:async )?function (\w+)/gm)].map((x) => x[1])), [], f); assert.deepEqual(doubles([...lire('public/index.html').matchAll(/ id="([^"]+)"/g)].map((x) => x[1])), []);
  const ids = new Set([...lire('public/index.html').matchAll(/ id="([^"]+)"/g)].map((x) => x[1])); assert.deepEqual([...new Set([...lire('public/app.js').matchAll(/pictogramme\('((?:i|r)-[\w-]+)'\)/g)].map((x) => x[1]))].filter((x) => !ids.has(x)), []);
});
test('demande trop longue : refus clair (413), même très grosse, et le site continue', async () => {
  const a = appareil(); for (const n of [5000, 400000, 6000000]) { const r = await a('POST', '/api/entrer', { groupe: 'x'.repeat(n), motdepasse: 'y' }); assert.equal(r.s, 413, String(n)); assert.match(r.d.message, /trop longue/); }
  assert.equal((await a('GET', '/api/mes-groupes')).s < 500, true);
});

test('programme : événements écrits par les gestionnaires, lus par tous, et fichier pour l’agenda', async () => {
  const G = await groupe(), B = await groupe(), a = await G.membre(), E = `${G.U}/evenements`, t = Date.now(), bon = { titre: ' Soutenance\nblanche ', lieu: 'Salle 12, bâtiment B', texte: 'Venez avec vos diapos ; 15 min chacun.', debut: t + 2 * 864e5, fin: t + 2 * 864e5 + 7200000 };
  assert.equal((await a('POST', E, bon)).s, 403); assert.equal((await appareil()('GET', E)).s, 401); const r = await G.g('POST', E, bon), e = r.d.evenements[0]; assert.equal(r.s, 201); assert.equal(e.titre, 'Soutenance blanche'); assert.equal(e.journee, false);
  for (const [x, champ] of [[{ titre: '' }, 'titre'], [{ titre: 'a'.repeat(101) }, 'titre'], [{ debut: t - 864e5, fin: null }, 'quand'], [{ debut: 'demain' }, 'quand'], [{ debut: t + 900 * 864e5, fin: null }, 'quand'], [{ fin: bon.debut - 1 }, 'quand'], [{ fin: bon.debut + 2 * 864e5 }, 'quand'], [{ lieu: 'x'.repeat(161) }, 'lieu'], [{ texte: 'x'.repeat(1001) }, 'texte']]) { const z = await G.g('POST', E, { ...bon, ...x }); assert.equal(z.s, 422, champ); assert.ok(z.d.erreurs[champ], champ); }
  assert.equal((await G.g('POST', E, { titre: 'Rentrée', debut: t + 864e5, journee: true, fin: 5 })).s, 201); const l = (await a('GET', E)).d.evenements; assert.deepEqual(l.map((x) => x.titre), ['Rentrée', 'Soutenance blanche']); assert.equal(l[0].fin, null); assert.deepEqual((await a('GET', `${G.U}/etat`)).d.evenements, l); assert.deepEqual((await a('GET', `${G.U}/messages`)).d.evenements, l);
  assert.equal((await B.g('PUT', `${B.U}/evenements/${e.id}`, bon)).s, 404); assert.equal((await B.g('DELETE', `${B.U}/evenements/${e.id}`)).s, 404); assert.equal((await a('DELETE', `${E}/${e.id}`)).s, 403); assert.equal((await G.g('PUT', `${E}/${e.id}`, { ...bon, titre: 'Soutenance' })).d.evenements[1].titre, 'Soutenance');
  const q = await a('GET', `${G.U}/agenda/evenement-${e.id}.ics`), x = q.d; assert.match(q.h.get('content-type'), /text\/calendar/); assert.match(x, /^BEGIN:VCALENDAR\r\n/); assert.match(x, /LOCATION:Salle 12\\, bâtiment B/); assert.ok(x.split('\r\n').every((y) => Buffer.byteLength(y) <= 75)); assert.equal((await B.g('GET', `${B.U}/agenda/evenement-${e.id}.ics`)).s, 404);
  assert.equal((await G.g('DELETE', `${E}/${e.id}`)).d.evenements.length, 1);
});

test('infos masquées : numéros et e-mails envoyés aux seuls gestionnaires, export réservé', async () => {
  const G = await groupe(), a = await G.membre(), b = await G.membre(), lecteur = await G.membre(), V = `${G.U}/visibilite`, dit = async (x, id) => { const r = (await x('GET', `${G.U}/etat`)).d.contacts.find((c) => c.id === id); return [r.telephones.length, r.emails.length, !!r.masque]; };
  const moi = (await a('POST', `${G.U}/fiche`, F(61))).d.moi; await b('POST', `${G.U}/fiche`, F(62)); assert.deepEqual(await dit(b, moi), [1, 1, false]); assert.equal((await lecteur('PUT', V, { masque: true })).s, 403); assert.equal((await a('PUT', V, { masque: 'oui' })).s, 422); assert.equal((await appareil()('PUT', V, { masque: true })).s, 401);
  assert.equal((await a('PUT', V, { masque: true })).s, 200); assert.deepEqual(await dit(a, moi), [1, 1, true]); assert.deepEqual(await dit(b, moi), [0, 0, true]); assert.deepEqual(await dit(lecteur, moi), [0, 0, true]); assert.deepEqual(await dit(G.g, moi), [1, 1, true]);
  for (const u of ['/etat', '/gens', '/messages', '/infos', '/lives', '/evenements', '/pieces']) assert.doesNotMatch(JSON.stringify((await b('GET', `${G.U}${u}`)).d), /000 61|00000061|essai61@/, u);        // aucune réponse ne les laisse passer
  assert.equal((await b('GET', `${G.U}/export.csv`)).s, 403); assert.match((await G.g('GET', `${G.U}/export.csv`)).d, /essai61@exemple\.mg";"Gestionnaires seulement"/); const autre = (await b('GET', `${G.U}/etat`)).d.moi; await G.g('PUT', `${G.U}/gestionnaires/${autre}`); assert.deepEqual(await dit(b, moi), [1, 1, true]);
  await G.g('DELETE', `${G.U}/gestionnaires/${autre}`); await a('PUT', V, { masque: false }); assert.deepEqual(await dit(b, moi), [1, 1, false]);
});

test('je participe : chacun pour soi, liste commune, rien sur un événement passé ou d’un autre groupe', async () => {
  const G = await groupe(), A = await groupe(), a = await G.membre(), b = await G.membre(), x = await A.membre(), demain = Date.now() + 864e5; const moi = (await a('POST', `${G.U}/fiche`, F(71))).d.moi, lui = (await b('POST', `${G.U}/fiche`, F(72))).d.moi; await x('POST', `${A.U}/fiche`, F(73));
  const id = (await G.g('POST', `${G.U}/evenements`, { titre: 'Sortie', lieu: '', texte: '', debut: demain, fin: null, journee: false })).d.evenements[0].id, V = `${G.U}/evenements/${id}/moi`, la = async (q) => (await q('GET', `${G.U}/evenements`)).d.evenements[0].la;
  assert.deepEqual((await a('PUT', V, { la: true })).d.evenements[0].la, [moi]); await a('PUT', V, { la: true }); await b('PUT', V, { la: true }); assert.deepEqual((await la(G.g)).sort(), [moi, lui].sort()); assert.equal((await a('PUT', V, { la: 'non' })).s, 422); assert.equal((await (await G.membre())('PUT', V, { la: true })).s, 403); assert.equal((await x('PUT', `${A.U}/evenements/${id}/moi`, { la: true })).s, 404); assert.ok([401, 403].includes((await x('PUT', V, { la: true })).s));
  await a('PUT', V, { la: false }); assert.deepEqual(await la(b), [lui]); await b('DELETE', `${G.U}/fiche`); await G.g('DELETE', `${G.U}/evenements/${id}`); assert.equal((await a('PUT', V, { la: true })).s, 404);
});
