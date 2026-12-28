'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert'), http = require('node:http'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { creer, telephone, afficherTelephone, verifier, refuserCode, mdpFaible, slugDe } = require('../serveur');
const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'annuaire-'));
const app = creer({ dossier, essai: true });
let srv, base, ip = 0;
before(() => new Promise((ok) => { srv = http.createServer(app.repondre).listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${srv.address().port}`; ok(); }); }));
after(() => { srv.close(); srv.closeAllConnections(); app.db.close(); fs.rmSync(dossier, { recursive: true, force: true }); });

// un « appareil » : garde ses cookies, a sa propre adresse internet
function appareil(b = () => base) {
  const c = {}, moi = `10.0.${Math.floor(++ip / 250)}.${ip % 250}`;
  return async (methode, url, corps, plus = {}) => {
    const r = await fetch(b() + url, { method: methode, redirect: 'manual', headers: { 'cf-connecting-ip': moi, cookie: Object.entries(c).map(([k, v]) => `${k}=${v}`).join('; '), ...(methode === 'GET' ? {} : { 'Content-Type': 'application/json', Origin: b() }), ...plus }, body: methode === 'GET' ? undefined : JSON.stringify(corps || {}) });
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
  for (const m of ['', 'court', '12345678', 'aaaaaaaa', 'password1', 'a-b-c-d', 'MSI2026X']) assert.ok(mdpFaible(m, ['msi2026x']), m);
  for (const m of ['Classe_Verte_2026', 'école du soir 7', 'K7QH-MNPA-RSTW']) assert.equal(mdpFaible(m, ['MSI2026']), null, m);
  assert.equal(slugDe('Équipe de Foot  « A » !'), 'equipe-de-foot-a'); assert.match(slugDe('日本語'), /^groupe-[a-z0-9]{5}$/);
});
test('tout le monde peut créer un groupe ; nom unique ; erreurs par champ', async () => {
  const a = appareil(); assert.deepEqual(Object.keys((await a('POST', '/api/groupes/verifier', {})).d.erreurs), ['nom', 'motdepasse', 'gestion']);
  assert.ok((await a('POST', '/api/groupes/verifier', { nom: 'Classe 5', motdepasse: MDP, gestion: MDP })).d.erreurs.gestion);
  const { slug, g } = await groupe('MSI 2026'); assert.equal(slug, 'msi-2026'); const e = (await g('GET', `/api/g/${slug}/etat`)).d; assert.equal(e.admin, true); assert.deepEqual(e.contacts, []);
  assert.match((await a('POST', '/api/groupes', { nom: 'msi-2026', motdepasse: MDP, gestion: GEST })).d.erreurs.nom, /porte déjà ce nom/);
  assert.deepEqual((await g('GET', '/api/accueil')).d.groupes.map((x) => [x.nom, x.gestion]), [['MSI 2026', true]]); assert.deepEqual((await a('GET', '/api/accueil')).d.groupes, []);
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
  const c = await b('GET', `${U}/export.csv`); assert.equal(c.s, 200); assert.equal(c.d, (await g('GET', `${U}/export.csv`)).d);          // tout membre peut télécharger la liste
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
  demander('GET', '/g/msi2026?a=1', 'duel.enset.work', (r) => { try { assert.equal(r.statusCode, 301); assert.equal(r.headers.location, 'https://duel.enset.work/g/msi2026?a=1'); } catch (e) { return non(e); }
    demander('POST', '/api/entrer', 'duel.enset.work', (r2) => { try { assert.equal(r2.statusCode, 403); } catch (e) { return non(e); } demander('GET', '/', 'pirate.example', (r3) => { try { assert.equal(r3.statusCode, 403); ok(); } catch (e) { non(e); } }); }); });
}));
test('créations limitées par adresse internet', async () => {
  const a = appareil(); let s; for (let i = 0; i < 11; i++) s = (await a('POST', '/api/groupes', { nom: `Série ${i}`, motdepasse: MDP, gestion: GEST })).s; assert.equal(s, 429);
});
test('autre site, cookies falsifiés, chemins étranges et corps énormes refusés', async () => {
  const { U, membre } = await groupe(), a = await membre();
  assert.equal((await a('POST', `${U}/fiche`, F(60), { Origin: 'https://pirate.example' })).s, 403); assert.equal((await a('POST', `${U}/fiche`, F(60), { 'Content-Type': 'text/plain' })).s, 415);
  await assert.rejects(a('POST', `${U}/fiche`, { nom: 'x'.repeat(9000) }));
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
