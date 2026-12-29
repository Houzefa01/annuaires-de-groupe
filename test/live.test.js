'use strict';
// Lives : programme, droits, relais du direct, qualités, film et effacement au bout de 24 heures.   node --test test/live.test.js
const { test, before, after } = require('node:test'), assert = require('node:assert'), http = require('node:http'), crypto = require('node:crypto'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { creer } = require('../serveur');
const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'annuaire-live-')), app = creer({ dossier, essai: true, tutoriels: path.join(dossier, 'rien') }); let srv, port, ip = 0, n = 0;
before(() => new Promise((ok) => { srv = http.createServer(app.repondre).on('upgrade', app.monter).listen(0, '127.0.0.1', () => { port = srv.address().port; ok(); }); }));
after(() => { app.fermer(); srv.close(); srv.closeAllConnections(); app.db.close(); fs.rmSync(dossier, { recursive: true, force: true }); });
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms)), MDP = 'Soleil-Bleu-24', GEST = 'Montagne Rouge 9', P = 'baobab-77';
async function jusqua(f, quoi, ms = 3000) { const fin = Date.now() + ms; for (;;) { const r = f(); if (r) return r; if (Date.now() > fin) assert.fail(`attendu : ${quoi}`); await pause(10); } }
function appareil() {
  const c = {}, moi = `10.9.${Math.floor(++ip / 250)}.${ip % 250}`, tetes = () => ({ 'cf-connecting-ip': moi, cookie: Object.entries(c).map(([k, v]) => `${k}=${v}`).join('; ') });
  const f = async (methode, url, corps, plus = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}${url}`, { method: methode, headers: { ...tetes(), ...(methode === 'GET' ? {} : { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` }), ...plus }, body: methode === 'GET' ? undefined : Buffer.isBuffer(corps) ? corps : JSON.stringify(corps || {}) });
    for (const s of r.headers.getSetCookie()) { const [k, v] = s.split(';')[0].split('='); c[k] = v; } const b = Buffer.from(await r.arrayBuffer()); let d = b; try { d = JSON.parse(b); } catch { /* octets */ } return { s: r.status, d, b, h: r.headers };
  }; f.tetes = tetes; return f;
}
/** Une liaison WebSocket faite main : ce que fait le navigateur, et ce qu'un indiscret pourrait tenter. */
function lier(a, url, plus = {}) {
  return new Promise((ok) => {
    const r = http.request({ port, host: '127.0.0.1', path: url, headers: { ...a.tetes(), Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64'), Origin: `http://127.0.0.1:${port}`, ...plus } });
    r.on('response', (x) => { x.resume(); ok({ s: x.statusCode }); }); r.on('error', () => ok({ s: 0 }));
    r.on('upgrade', (x, p, tete) => {
      const l = { s: 101, textes: [], paquets: [], ferme: null, p }; let b = tete; const lire = () => { while (b.length >= 2) { let m = b[1] & 127, i = 2; if (m === 126) { if (b.length < 4) return; m = b.readUInt16BE(2); i = 4; } else if (m === 127) { if (b.length < 10) return; m = Number(b.readBigUInt64BE(2)); i = 10; } if (b.length < i + m) return; const op = b[0] & 15, d = Buffer.from(b.subarray(i, i + m)); b = b.subarray(i + m); if (op === 1) l.textes.push(JSON.parse(d)); else if (op === 2) l.paquets.push(d); else if (op === 8) l.ferme = d.readUInt16BE(0); } };
      p.on('data', (d) => { b = Buffer.concat([b, d]); lire(); }); p.on('error', () => {}); p.on('close', () => { l.ferme ??= 0; });
      l.trame = (op, d, fin = true) => { const m = crypto.randomBytes(4), c = Buffer.from(d), t = Buffer.alloc(c.length < 126 ? 2 : c.length < 65536 ? 4 : 10); t[0] = (fin ? 128 : 0) | op; if (c.length < 126) t[1] = 128 | c.length; else if (c.length < 65536) { t[1] = 254; t.writeUInt16BE(c.length, 2); } else { t[1] = 255; t.writeBigUInt64BE(BigInt(c.length), 2); } for (let k = 0; k < c.length; k++) c[k] ^= m[k & 3]; p.write(Buffer.concat([t, m, c])); };
      l.dire = (o) => l.trame(1, JSON.stringify(o)); l.media = (genre, couche, cle, ts, corps) => { const h = Buffer.alloc(6); h[0] = genre; h[1] = (couche ? 1 : 0) | (cle ? 128 : 0); h.writeUInt32BE(ts, 2); l.trame(2, Buffer.concat([h, Buffer.from(corps)])); };
      l.dernier = (t) => l.textes.filter((o) => o.t === t).at(-1); l.attendre = (t, f = () => true) => jusqua(() => l.textes.filter((o) => o.t === t).find(f), `${t}`); l.fin = () => p.destroy(); lire(); ok(l);
    }); r.end();
  });
}
async function groupe() {
  const g = appareil(), nom = `Live ${++n}`, r = await g('POST', '/api/groupes', { nom, detail: 'Essai', motdepasse: MDP, gestion: GEST }), U = `/api/g/${r.d.groupe.slug}`; let k = 0;
  const membre = async () => { const a = appareil(); await a('POST', '/api/entrer', { groupe: nom, motdepasse: MDP }); return a; };
  const inscrit = async (prenom) => { const a = await membre(), i = ++k + n * 20, e = await a('POST', `${U}/fiche`, { nom: 'Rakoto', prenom, telephones: [`034 11 ${String(i).padStart(3, '0')} 00`], emails: [`l${i}@exemple.mg`], nouveauCode: P }); assert.equal(e.s, 201, JSON.stringify(e.d)); a.id = e.d.moi; return a; };
  const animer = async (a, titre = 'Révision') => { let x = (await a('POST', `${U}/lives`, { titre, quand: null })).d.lives.at(-1); if (x.etat === 'demande') await g('POST', `${U}/lives/${x.id}/accord`); const d = await a('POST', `${U}/lives/${x.id}/debut`); assert.equal(d.s, 200, JSON.stringify(d.d)); return x.id; };
  return { g, U, membre, inscrit, animer };
}

test('programme : un membre demande, un gestionnaire autorise ou refuse, les autres ne voient pas la demande', async () => {
  const G = await groupe(), soa = await G.inscrit('Soa'), hery = await G.inscrit('Hery'), L = `${G.U}/lives`, l = async (a) => (await a('GET', L)).d.lives, dans = Date.now() + 3600000;
  assert.equal((await G.g('POST', L, { titre: 'X', quand: null })).s, 403);                                     // sans fiche : aucun nom à afficher
  assert.equal((await soa('POST', L, { titre: ' ', quand: null })).d.erreurs.titre, 'Écrivez un titre.'); assert.match((await soa('POST', L, { titre: 'X', quand: 5 })).d.erreurs.quand, /passée/); assert.match((await soa('POST', L, { titre: 'X', quand: Date.now() + 200 * 864e5 })).d.erreurs.quand, /trois mois/);
  const x = (await soa('POST', L, { titre: 'Révision de maths', quand: dans })).d.lives[0]; assert.equal(x.etat, 'demande'); assert.equal(x.prevu, dans); assert.equal(x.qui, 'Soa RAKOTO');
  assert.equal((await l(hery)).length, 0); assert.equal((await l(G.g)).length, 1); assert.equal((await soa('POST', `${L}/${x.id}/debut`)).s, 409);
  assert.equal((await soa('POST', `${L}/${x.id}/accord`)).s, 403); assert.equal((await hery('POST', `${L}/${x.id}/accord`)).s, 404); assert.equal((await hery('DELETE', `${L}/${x.id}`)).s, 404);
  assert.equal((await G.g('POST', `${L}/${x.id}/accord`)).d.lives[0].etat, 'prevu'); assert.equal((await l(hery))[0].etat, 'prevu'); assert.equal((await hery('POST', `${L}/${x.id}/debut`)).s, 403); assert.equal((await G.g('POST', `${L}/${x.id}/debut`)).s, 403);
  const y = (await hery('POST', L, { titre: 'Autre', quand: null })).d.lives.find((z) => z.titre === 'Autre'); await G.g('POST', `${L}/${y.id}/refus`); assert.equal((await l(hery)).find((z) => z.id === y.id).etat, 'refuse'); assert.ok(!(await l(soa)).some((z) => z.id === y.id)); assert.equal((await hery('POST', `${L}/${y.id}/debut`)).s, 409);
  assert.equal((await G.g('PUT', `${G.U}/gestionnaires/${hery.id}`)).s, 200); const z = (await hery('POST', L, { titre: 'Du gestionnaire', quand: null })).d.lives.find((t) => t.titre === 'Du gestionnaire'); assert.equal(z.etat, 'prevu');           // un gestionnaire n'a besoin de personne
  assert.equal((await soa('DELETE', `${L}/${x.id}`)).s, 200); assert.ok(!(await l(G.g)).some((t) => t.id === x.id));
  const B = await groupe(), v = await B.inscrit('Voisin'); assert.equal((await v('GET', L)).s, 401); assert.equal((await v('POST', `${B.U}/lives/${z.id}/debut`)).s, 404); assert.equal((await v('DELETE', `${B.U}/lives/${z.id}`)).s, 404);
});

test('liaison : réservée aux membres, au même site, à un live en cours', async () => {
  const G = await groupe(), soa = await G.inscrit('Soa'), id = await G.animer(soa), U = `${G.U}/lives/${id}/direct`, B = await groupe(), v = await B.inscrit('Voisin');
  assert.equal((await lier(appareil(), U)).s, 401); assert.equal((await lier(v, U)).s, 401); assert.equal((await lier(v, `${B.U}/lives/${id}/direct`)).s, 404); assert.equal((await lier(soa, U, { Origin: 'https://pirate.example' })).s, 403); assert.equal((await lier(soa, U, { 'Sec-WebSocket-Key': 'x' })).s, 400); assert.equal((await lier(soa, `${G.U}/lives/99999/direct`)).s, 404);
  const s = await lier(soa, U); assert.equal(s.s, 101); assert.equal((await s.attendre('salle')).hote, true);
  // trames interdites : la liaison est coupée, le site continue
  const a = await lier(soa, U); a.p.write(Buffer.from([0x81, 0x02, 0x7b, 0x7d])); assert.equal(await jusqua(() => a.ferme, 'coupure sans masque'), 1002);
  const b = await lier(soa, U); b.trame(2, Buffer.alloc(400000)); assert.equal(await jusqua(() => b.ferme, 'coupure trop gros'), 1009);
  const c = await lier(soa, U); c.trame(1, 'pas du json'); c.trame(1, '{"t":"msg","texte":'); c.trame(1, '[]'); c.trame(1, 'null'); c.trame(1, '{"t":"msg",', false); c.trame(0, '"texte":"En deux morceaux"}'); assert.equal((await c.attendre('msg')).m.texte, 'En deux morceaux'); assert.equal((await soa('GET', `${G.U}/etat`)).s, 200);
  assert.equal((await soa('POST', `${G.U}/lives`, { titre: 'Second', quand: null })).s, 201); const G2 = (await G.g('GET', `${G.U}/lives`)).d.lives.find((x) => x.titre === 'Second'); await G.g('POST', `${G.U}/lives/${G2.id}/accord`); assert.equal((await soa('POST', `${G.U}/lives/${G2.id}/debut`)).s, 409);      // un seul live à la fois par groupe
});

test('direct : son et image recopiés, image seulement à partir d’une image clé, rien de ce qu’envoie un simple spectateur', async () => {
  const G = await groupe(), soa = await G.inscrit('Soa'), hery = await G.inscrit('Hery'), id = await G.animer(soa), U = `${G.U}/lives/${id}/direct`, h = await lier(soa, U), s = await lier(hery, U); await s.attendre('salle');
  h.dire({ t: 'publie', son: true, video: true, nette: true, codec: 'vp09.00.10.08', l: 640, h: 360 }); const p = await s.attendre('place'); assert.deepEqual(p, { t: 'place', i: 0, x: { fiche: soa.id, son: true, video: true, codec: 'vp09.00.10.08', l: 640, h: 360 } });
  assert.deepEqual((await h.attendre('besoin', (b) => b.c[1])).c, [false, true]); await h.attendre('cle', (c) => c.c === 1);                       // personne ne regarde l'image légère : elle n'est pas fabriquée
  h.media(1, 0, 0, 1000, 'son1'); h.media(2, 1, false, 1010, 'suite perdue'); h.media(2, 1, true, 1050, 'cle'); h.media(2, 1, false, 1100, 'suite'); h.media(2, 0, true, 1100, 'autre couche'); await jusqua(() => s.paquets.length >= 3, 'trois paquets'); await pause(40);
  assert.deepEqual(s.paquets.map((x) => x.subarray(6).toString()), ['son1', 'cle', 'suite']); assert.equal(s.paquets[1][1], 128 | 2); assert.equal(s.paquets[2].readUInt32BE(2) - s.paquets[0].readUInt32BE(2), 100); assert.equal(h.paquets.length, 0);
  s.media(1, 0, 0, 5, 'intrus'); s.dire({ t: 'publie', son: true, video: false }); s.dire({ t: 'parole', fiche: hery.id }); s.dire({ t: 'fin' }); await pause(60); assert.equal(h.paquets.length, 0); assert.equal((await hery('GET', `${G.U}/lives`)).d.lives.find((x) => x.id === id).etat, 'direct');
  // qualité légère au choix du spectateur : demandée à l'animateur, puis servie
  s.dire({ t: 'choix', n: 1 }); assert.deepEqual((await h.attendre('besoin', (b) => b.c[0])).c, [true, true]); await h.attendre('cle', (c) => c.c === 0); h.media(2, 0, true, 1200, 'legere'); h.media(2, 1, false, 1200, 'nette'); await jusqua(() => s.paquets.at(-1).subarray(6).toString() === 'legere', 'image légère');
  s.dire({ t: 'choix', n: 0 }); await pause(40); const av = s.paquets.length; h.media(2, 0, true, 1300, 'legere'); h.media(1, 0, 0, 1300, 'son'); await jusqua(() => s.paquets.length > av, 'son seul'); await pause(30); assert.equal(s.paquets.length, av + 1); assert.equal(s.paquets.at(-1)[0], 1);
  // un appareil qui ne lit pas le VP9 : l'animateur est prévenu
  s.dire({ t: 'choix', n: 2, sait: ['vp8', 'avc1'] }); assert.deepEqual((await h.attendre('besoin', (b) => b.codecs.length < 3)).codecs, ['vp8', 'avc1']);
});

test('retard : la qualité baisse par paliers, puis remonte ; le son passe toujours', async () => {
  const G = await groupe(), soa = await G.inscrit('Soa'), hery = await G.inscrit('Hery'), id = await G.animer(soa), U = `${G.U}/lives/${id}/direct`, h = await lier(soa, U), s = await lier(hery, U); await s.attendre('salle'); h.dire({ t: 'publie', son: true, video: true, nette: true, codec: 'vp8', l: 640, h: 360 }); await s.attendre('place');
  const c = [...app.lives.salles.get(id).gens].find((x) => x.fiche === hery.id); c.change = 0; h.media(1, 0, 0, 1000, 'a'); h.media(1, 0, 0, 5000, 'b'); await jusqua(() => s.paquets.length === 2, 'son'); const [t0, t1] = s.paquets.map((x) => x.readUInt32BE(2)); assert.equal(t1 - t0, 4000);
  s.dire({ t: 'recu', x: t0, n: 0 }); await jusqua(() => c.tient === 1, 'image légère'); s.dire({ t: 'recu', x: t0, n: 0 }); await pause(30); assert.equal(c.tient, 1); c.change = 0; s.dire({ t: 'recu', x: t0, n: 0 }); await jusqua(() => c.tient === 0, 'son seul');
  s.dire({ t: 'recu', x: t1, n: 0 }); await pause(30); assert.equal(c.tient, 0); c.change = 0; s.dire({ t: 'recu', x: t1, n: 0 }); await jusqua(() => c.tient === 1, 'remontée'); assert.ok(c.patience >= 6000);
});

test('connexion lente : le serveur n’envoie jamais loin devant ce qui est reçu, puis repart sur une image neuve', async () => {
  const G = await groupe(), soa = await G.inscrit('Soa'), hery = await G.inscrit('Hery'), id = await G.animer(soa), U = `${G.U}/lives/${id}/direct`, h = await lier(soa, U), s = await lier(hery, U); await s.attendre('salle'); h.dire({ t: 'publie', son: true, video: true, nette: true, codec: 'vp8', l: 640, h: 360 }); await s.attendre('place');
  for (let t = 1000; t <= 9000; t += 100) { h.media(1, 0, 0, t, 's'); h.media(2, 1, t === 1000, t, 'i'); } await pause(120);
  const de = (g) => s.paquets.filter((x) => x[0] === g).map((x) => x.readUInt32BE(2)), t0 = de(1)[0]; assert.ok(de(2).at(-1) - t0 >= 2800 && de(2).at(-1) - t0 <= 3100, `image ${de(2).at(-1) - t0}`); assert.ok(de(1).at(-1) - t0 >= 5200 && de(1).at(-1) - t0 <= 5500, `son ${de(1).at(-1) - t0}`);
  const n = h.textes.filter((o) => o.t === 'cle').length, fin = de(1).at(-1); await pause(420); s.dire({ t: 'recu', x: fin, n: 0 }); await jusqua(() => h.textes.filter((o) => o.t === 'cle').length > n, 'image neuve demandée');
  h.media(1, 0, 0, 9100, 's'); h.media(2, 1, false, 9100, 'suite'); h.media(2, 1, true, 9150, 'neuve'); h.media(2, 0, true, 9150, 'neuve'); await jusqua(() => s.paquets.at(-1).subarray(6).toString() === 'neuve', 'image neuve'); assert.ok(!s.paquets.some((x) => x.subarray(6).toString() === 'suite'));
  const u = s.paquets.at(-1).readUInt32BE(2); s.dire({ t: 'recu', x: u, n: 0 }); await pause(40); const av = de(2).length; h.media(2, 1, false, 21000, 'apres'); h.media(2, 0, false, 21000, 'apres'); h.media(2, 1, false, 21100, 'apres'); h.media(2, 0, false, 21100, 'apres'); await jusqua(() => de(2).length >= av + 2, 'un silence de 12 s n’est pas pris pour un retard');
});
test('retard stable sous deux secondes : l’image reprend, elle ne reste pas bloquée', async () => {
  const G = await groupe(), soa = await G.inscrit('Soa'), hery = await G.inscrit('Hery'), id = await G.animer(soa), U = `${G.U}/lives/${id}/direct`, h = await lier(soa, U), s = await lier(hery, U); await s.attendre('salle'); h.dire({ t: 'publie', son: true, video: true, nette: true, codec: 'vp8', l: 640, h: 360 }); await s.attendre('place');
  const c = [...app.lives.salles.get(id).gens].find((x) => x.fiche === hery.id); for (let t = 1000; t <= 6000; t += 100) { h.media(1, 0, 0, t, 's'); h.media(2, 1, t === 1000, t, 'i'); } await jusqua(() => c.bloque, 'image retenue'); await jusqua(() => s.paquets.some((x) => x.readUInt32BE(2) === s.paquets[0].readUInt32BE(2) + 5000), 'son complet');
  const fin = c.dernier; s.dire({ t: 'recu', x: fin - c.fond - 1300, n: 0 }); await pause(40); assert.ok(c.bloque, 'encore retenue juste après'); c.bloque -= 1600; s.dire({ t: 'recu', x: fin - c.fond - 1300, n: 0 }); await jusqua(() => !c.bloque, 'reprise'); assert.ok(c.tient >= 1);
  c.bloque = Date.now() - 5000; s.dire({ t: 'recu', x: fin - c.fond - 1300, n: 0 }); await jusqua(() => !c.bloque, 'reprise encore');
});
test('arrivée en cours de live : le nouveau venu n’est pas pris pour quelqu’un en retard', async () => {
  const G = await groupe(), soa = await G.inscrit('Soa'), hery = await G.inscrit('Hery'), id = await G.animer(soa), U = `${G.U}/lives/${id}/direct`, h = await lier(soa, U); await h.attendre('salle'); h.dire({ t: 'publie', son: true, video: true, nette: true, codec: 'vp8', l: 640, h: 360 }); h.media(1, 0, 0, 1000, 's'); h.media(1, 0, 0, 14000, 's'); await pause(40);
  const s = await lier(hery, U); await s.attendre('salle'); await h.attendre('cle'); h.media(1, 0, 0, 14100, 'son'); h.media(2, 1, true, 14110, 'image'); h.media(2, 0, true, 14110, 'image'); await jusqua(() => s.paquets.length >= 2, 'son et image'); assert.deepEqual(s.paquets.map((x) => x.subarray(6).toString()), ['son', 'image']);
});
test('mains levées : l’animateur choisit, deux personnes au plus, et reprend la parole', async () => {
  const G = await groupe(), soa = await G.inscrit('Soa'), hery = await G.inscrit('Hery'), lala = await G.inscrit('Lala'), id = await G.animer(soa), U = `${G.U}/lives/${id}/direct`, h = await lier(soa, U), a = await lier(hery, U), b = await lier(lala, U), sans = await lier(await G.membre(), U); await b.attendre('salle');
  h.dire({ t: 'publie', son: true, video: true, codec: 'vp8', l: 1, h: 1 }); h.dire({ t: 'parole', fiche: hery.id }); await pause(40); assert.equal(a.dernier('parole'), undefined);                       // il faut avoir levé la main
  sans.dire({ t: 'main', oui: true }); sans.dire({ t: 'msg', texte: 'anonyme' }); a.dire({ t: 'main', oui: true }); await h.attendre('mains', (m) => m.l.length === 1); b.dire({ t: 'main', oui: true }); assert.deepEqual((await h.attendre('mains', (m) => m.l.length === 2)).l, [hery.id, lala.id]); assert.equal(h.dernier('msg'), undefined);
  b.dire({ t: 'parole', fiche: lala.id }); a.dire({ t: 'publie', son: true, video: true, codec: 'vp8', l: 1, h: 1 }); await pause(40); assert.equal(h.textes.filter((o) => o.t === 'place' && o.i === 1 && o.x).length, 0);
  h.dire({ t: 'parole', fiche: hery.id }); await a.attendre('parole', (p) => p.fiche === hery.id); await b.attendre('mains', (m) => m.l.length === 1 && m.l[0] === lala.id);
  a.dire({ t: 'publie', son: true, video: true, codec: 'vp8', l: 2, h: 2 }); assert.equal((await b.attendre('place', (p) => p.i === 1 && p.x)).x.fiche, hery.id); a.media(1, 0, 0, 10, 'invité'); await jusqua(() => h.paquets.length && b.paquets.length, 'son de l’invité'); assert.equal(b.paquets[0][1] & 1, 1); assert.equal(a.paquets.length, 0);
  h.dire({ t: 'parole', fiche: lala.id }); await a.attendre('silence'); await b.attendre('parole', (p) => p.fiche === lala.id); const k = b.paquets.length; a.media(1, 0, 0, 20, 'encore'); await pause(50); assert.equal(b.paquets.length, k); assert.equal(app.lives.salles.get(id).places.filter(Boolean).length, 1);
  b.dire({ t: 'publie', son: true, video: false }); await a.attendre('place', (p) => p.i === 1 && p.x?.fiche === lala.id); h.dire({ t: 'parole', fiche: null }); await b.attendre('silence'); assert.equal((await a.attendre('parole', (p) => p.fiche === null)).fiche, null); b.media(1, 0, 0, 30, 'non'); await pause(40); assert.ok(!a.paquets.some((x) => x.subarray(6).toString() === 'non'));
  a.dire({ t: 'main', oui: true }); await jusqua(() => { const l = h.dernier('mains').l; return l.length === 1 && l[0] === hery.id; }, 'main de nouveau levée'); h.dire({ t: 'parole', fiche: hery.id }); await jusqua(() => a.textes.filter((o) => o.t === 'parole').at(-1).fiche === hery.id, 'parole'); await jusqua(() => a.textes.filter((o) => o.t === 'parole').at(-1).fiche === null, 'sans réponse, la parole est reprise');
  a.dire({ t: 'main', oui: true }); await jusqua(() => h.dernier('mains').l.length === 1, 'main'); a.fin(); await jusqua(() => h.dernier('mains').l.length === 0, 'main baissée au départ');
});

test('film : 24 heures, lisible par morceaux, commentaires compris, puis effacé avec sa ligne', async () => {
  const G = await groupe(), soa = await G.inscrit('Soa'), hery = await G.inscrit('Hery'), id = await G.animer(soa, 'À revoir'), U = `${G.U}/lives/${id}`, h = await lier(soa, `${U}/direct`); await h.attendre('salle'); assert.equal(h.dernier('salle').filme, true);
  h.dire({ t: 'publie', son: true, video: true, nette: true, codec: 'vp8', l: 640, h: 360 }); await h.attendre('besoin', (b) => b.c[1]); h.media(2, 1, true, 100, 'K'.repeat(900)); for (let i = 0; i < 40; i++) { h.media(1, 0, 0, 100 + i * 60, `son${i}`); if (i % 4 === 0) h.media(2, 1, false, 100 + i * 60, 'i'.repeat(200)); } h.dire({ t: 'msg', texte: 'Bonjour à tous' }); await h.attendre('msg');
  assert.equal((await hery('GET', `${U}/film`)).s, 404); assert.equal((await hery('POST', `${U}/fin`)).s, 403); h.dire({ t: 'fin' }); await h.attendre('fin'); assert.equal(await jusqua(() => h.ferme, 'fermeture'), 1000);
  const x = (await hery('GET', `${G.U}/lives`)).d.lives.find((y) => y.id === id); assert.equal(x.etat, 'fini'); assert.equal(x.film, true); assert.equal(x.efface - x.fin, 86400000);
  const p = (await hery('GET', `${U}/plan`)).d, f = await hery('GET', `${U}/film`); assert.equal(p.messages[0].texte, 'Bonjour à tous'); assert.ok(p.points.length >= 1); assert.ok(p.duree >= 2300, String(p.duree)); assert.equal(f.b.length, p.taille); assert.match(f.h.get('cache-control'), /no-store/);
  const bout = await hery('GET', `${U}/film`, null, { Range: 'bytes=4-9' }); assert.equal(bout.s, 206); assert.deepEqual(bout.b, f.b.subarray(4, 10)); let i = 0, sons = 0, images = 0; while (i < f.b.length) { const t = f.b.readUInt32BE(i); if (f.b[i + 4] === 1) sons++; if (f.b[i + 4] === 2) images++; i += 4 + t; } assert.equal(sons, 40); assert.equal(images, 11);
  assert.equal((await appareil()('GET', `${U}/film`)).s, 401); const B = await groupe(), v = await B.inscrit('V'); assert.equal((await v('GET', `${B.U}/lives/${id}/film`)).s, 404);
  fs.rmSync(path.join(dossier, 'lives', `${id}.plan`)); fs.appendFileSync(path.join(dossier, 'lives', `${id}.film`), Buffer.from([0, 0, 1, 0, 1, 0, 0])); assert.equal((await hery('GET', `${U}/plan`)).d.taille, p.taille);           // fin coupée net par une panne
  app.lives.menage(x.fin + 86399000); assert.equal((await hery('GET', `${U}/film`)).s, 200); app.lives.menage(x.fin + 86401000); assert.equal((await hery('GET', `${U}/film`)).s, 404); assert.ok(!fs.readdirSync(path.join(dossier, 'lives')).some((y) => y.startsWith(`${id}.`))); assert.ok(!(await hery('GET', `${G.U}/lives`)).d.lives.some((y) => y.id === id));
});

test('coupure de l’animateur : on l’attend, il reprend ; sinon le live se termine seul', async () => {
  const G = await groupe(), soa = await G.inscrit('Soa'), hery = await G.inscrit('Hery'), id = await G.animer(soa), U = `${G.U}/lives/${id}`, h = await lier(soa, `${U}/direct`), s = await lier(hery, `${U}/direct`); await s.attendre('salle'); h.dire({ t: 'publie', son: true, video: false }); await s.attendre('place', (p) => p.x); h.media(1, 0, 0, 1, 'a'); h.fin(); await s.attendre('absent'); await pause(300);
  const h2 = await lier(soa, `${U}/direct`); assert.equal((await h2.attendre('salle')).hote, true); h2.dire({ t: 'publie', son: true, video: false }); await jusqua(() => s.textes.filter((o) => o.t === 'place' && o.x).length === 2, 'retour'); await pause(900); assert.equal(s.dernier('fin'), undefined);
  h2.fin(); assert.equal((await s.attendre('fin')).raison, 'absent'); assert.equal((await hery('GET', `${G.U}/lives`)).d.lives.find((x) => x.id === id).etat, 'fini');
  const id2 = await G.animer(hery, 'Deuxième'), a = await lier(hery, `${G.U}/lives/${id2}/direct`); await a.attendre('salle'); assert.equal((await G.g('POST', `${G.U}/lives/${id2}/fin`)).s, 200); assert.equal((await a.attendre('fin')).raison, 'gestionnaire');             // un gestionnaire peut arrêter un live
  assert.equal((await hery('DELETE', `${G.U}/lives/${id}`)).s, 403); assert.equal((await soa('DELETE', `${G.U}/lives/${id}`)).s, 200);
});

test('tableau : ouvert par l’animateur, écrit par lui et par l’invité, retrouvé par les arrivants, au film et après un redémarrage', async () => {
  const G = await groupe(), soa = await G.inscrit('Soa'), hery = await G.inscrit('Hery'), id = await G.animer(soa), U = `${G.U}/lives/${id}`, h = await lier(soa, `${U}/direct`), a = await lier(hery, `${U}/direct`); await a.attendre('salle'); h.dire({ t: 'publie', son: true, video: true, ecran: true, codec: 'vp8', l: 1, h: 1 }); assert.equal((await a.attendre('place')).x.ecran, true);
  h.dire({ t: 'trait', n: 1, c: 0, l: 0, p: [1, 2] }); a.dire({ t: 'tableau', o: true }); await pause(40); assert.equal(a.dernier('trait'), undefined); assert.equal(h.dernier('tableau'), undefined); h.dire({ t: 'tableau', o: true }); await a.attendre('tableau', (x) => x.o);
  h.dire({ t: 'trait', n: 1, c: 1, l: 0, p: [10, 20, 30, 40] }); h.dire({ t: 'trait', n: 1, c: 1, l: 0, p: [50, 60] }); assert.deepEqual((await a.attendre('trait', (x) => x.p.length === 2)).p, [50, 60]); assert.equal(h.dernier('trait'), undefined);
  a.dire({ t: 'trait', n: 5, c: 2, l: 1, p: [1, 1] }); a.dire({ t: 'vider' }); a.dire({ t: 'oter', ids: [`${soa.id}.1`] }); h.dire({ t: 'mots', n: 2, c: 9, l: 0, x: 99999, y: 5, s: ' Bonjour\n<b> ' }); assert.deepEqual(await a.attendre('mots'), { t: 'mots', i: `${soa.id}.2`, c: 0, l: 0, x: 0, y: 5, s: 'Bonjour <b>' }); assert.equal(h.dernier('trait'), undefined); assert.equal(h.dernier('oter'), undefined);
  a.dire({ t: 'main', oui: true }); await h.attendre('mains', (m) => m.l.length); h.dire({ t: 'parole', fiche: hery.id }); await a.attendre('parole', (p) => p.fiche === hery.id); a.dire({ t: 'trait', n: 7, c: 2, l: 1, p: [5, 5, 6, 6] }); assert.equal((await h.attendre('trait')).i, `${hery.id}.7`); a.dire({ t: 'oter', ids: [`${soa.id}.1`, `${hery.id}.7`] }); assert.deepEqual((await h.attendre('oter')).ids, [`${hery.id}.7`]);       // l'invité n'efface que ses traits
  const b = await lier(await G.membre(), `${U}/direct`), t = (await b.attendre('salle')).tableau; assert.equal(t.o, true); assert.deepEqual(t.traits.map((x) => x.p || x.s), [[10, 20, 30, 40, 50, 60], 'Bonjour <b>']); h.dire({ t: 'msg', texte: 'gardé' }); await b.attendre('msg');
  const s = app.lives.salles.get(id); s.film.fermer(); for (const c of s.gens) c.l.fermer(1012); app.lives.salles.delete(id); fs.appendFileSync(path.join(dossier, 'lives', `${id}.film`), Buffer.from([0, 0, 1, 0, 1, 0, 0])); const h2 = await lier(soa, `${U}/direct`), o = await h2.attendre('salle'); assert.deepEqual(o.tableau.traits.map((x) => x.i), [`${soa.id}.1`, `${soa.id}.2`]); assert.equal(o.messages[0].texte, 'gardé');
  h2.dire({ t: 'vider' }); await h2.attendre('vider'); h2.dire({ t: 'fin' }); await h2.attendre('fin'); const p = (await hery('GET', `${U}/plan`)).d; assert.deepEqual(p.tableau.map((x) => x[1].t), ['tableau', 'trait', 'trait', 'mots', 'trait', 'oter', 'vider']);
});

test('commentaires : photos et fichiers légers, lus par le groupe seulement, effacés avec le live', async () => {
  const G = await groupe(), soa = await G.inscrit('Soa'), hery = await G.inscrit('Hery'), id = await G.animer(soa), U = `${G.U}/lives/${id}`, h = await lier(soa, `${U}/direct`), JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(900, 7)]), octets = { 'Content-Type': 'application/octet-stream' }; await h.attendre('salle');
  const envoyer = (a, q, corps, plus = {}) => a('POST', `${U}/pieces?${new URLSearchParams(q)}`, corps, { ...octets, ...plus });
  assert.equal((await envoyer(hery, { genre: 'image', nom: 'photo.jpg', l: 40, h: 30, mini: 100, texte: 'Mon schéma' }, Buffer.concat([JPG.subarray(0, 100), JPG]))).s, 201); const m = (await h.attendre('msg')).m, P = `${U}/pieces/${m.piece.id}`; assert.equal(m.texte, 'Mon schéma'); assert.equal(m.fiche, hery.id); assert.equal(m.piece.taille, JPG.length); assert.equal(m.piece.l, 40);
  const p = await soa('GET', P); assert.equal(p.s, 200); assert.equal(p.h.get('content-type'), 'image/jpeg'); assert.match(p.h.get('content-security-policy'), /sandbox/); assert.equal((await soa('GET', `${P}/mini`)).h.get('content-length'), '100'); assert.equal((await envoyer(hery, { genre: 'fichier', nom: 'cours.pdf' }, Buffer.from('%PDF-1.4 essai'))).s, 201); const f = (await h.attendre('msg', (x) => x.m.piece?.genre === 'fichier')).m.piece; assert.match((await soa('GET', `${U}/pieces/${f.id}`)).h.get('content-disposition'), /^attachment/);
  for (const [q, corps, s] of [[{ genre: 'fichier', nom: 'jeu.exe' }, JPG, 422], [{ genre: 'fichier', nom: 'x.txt' }, Buffer.from('MZ programme déguisé'), 422], [{ genre: 'image', nom: 'x.jpg' }, Buffer.from('pas une image du tout'), 422], [{ genre: 'voix', nom: 'v' }, JPG, 422], [{ genre: 'fichier', nom: 'gros.zip' }, Buffer.alloc(5 * 1048576 + 1), 413]]) { app.debloquer(); assert.equal((await envoyer(hery, q, corps)).s, s, q.nom); }
  assert.equal((await envoyer(await G.membre(), { genre: 'image', nom: 'x.jpg' }, JPG)).s, 403); assert.equal((await envoyer(hery, { genre: 'image', nom: 'x.jpg' }, JPG, { Origin: 'https://ailleurs.mg' })).s, 403); const B = await groupe(), b = await B.inscrit('Bao'); assert.equal((await b('GET', `${B.U}/lives/${id}/pieces/${f.id}`)).s, 404); assert.notEqual((await b('GET', P)).s, 200);
  h.dire({ t: 'publie', son: true, video: false }); h.dire({ t: 'fin' }); await h.attendre('fin'); app.debloquer(); assert.equal((await envoyer(hery, { genre: 'image', nom: 'x.jpg' }, JPG)).s, 409); assert.equal((await hery('GET', `${U}/plan`)).d.messages.filter((x) => x.piece).length, 2); assert.equal((await hery('GET', P)).s, 200);
  assert.ok(fs.existsSync(path.join(dossier, 'lives', `${id}.pieces`))); app.lives.menage(Date.now() + 25 * 3600000); assert.equal(fs.existsSync(path.join(dossier, 'lives', `${id}.pieces`)), false); assert.equal((await hery('GET', P)).s, 404);
});

test('vues : une par personne, en direct ou après ; la liste seulement pour qui la demande', async () => {
  const G = await groupe(), soa = await G.inscrit('Soa'), hery = await G.inscrit('Hery'), lova = await G.inscrit('Lova'), id = await G.animer(soa), U = `${G.U}/lives/${id}`, h = await lier(soa, `${U}/direct`), a = await lier(hery, `${U}/direct`); await a.attendre('salle');
  await h.attendre('gens', (x) => x.n === 1 && x.vues === 1); h.dire({ t: 'qui', oui: true }); assert.deepEqual(await h.attendre('qui'), { t: 'qui', la: [hery.id], sans: 0, vus: [] }); const b = await lier(lova, `${U}/direct`), c = await lier(await G.membre(), `${U}/direct`); await h.attendre('qui', (x) => x.la.length === 2 && x.sans === 1); assert.equal(a.dernier('qui'), undefined);
  a.fin(); await h.attendre('qui', (x) => x.vus[0] === hery.id && x.la.length === 1); const a2 = await lier(hery, `${U}/direct`); await a2.attendre('salle'); await pause(80); assert.equal(h.dernier('gens').vues, 3); h.dire({ t: 'qui', oui: false }); h.dire({ t: 'msg', texte: 'fin' }); await a2.attendre('msg'); const n = h.textes.filter((x) => x.t === 'qui').length; b.fin(); c.fin(); await pause(80); assert.equal(h.textes.filter((x) => x.t === 'qui').length, n);
  h.dire({ t: 'fin' }); await h.attendre('fin'); const tard = await G.inscrit('Tiana'), vues = async () => (await soa('GET', `${G.U}/lives`)).d.lives.find((x) => x.id === id).vues; assert.equal(await vues(), 2); await soa('GET', `${U}/plan`); assert.equal(await vues(), 2); await tard('GET', `${U}/plan`); await tard('GET', `${U}/plan`); assert.equal(await vues(), 3); assert.deepEqual((await tard('GET', `${U}/vues`)).d.vus, [hery.id, lova.id, tard.id]);
});

test('sondage : posé par l’animateur seul, une voix par fiche, votes anonymes, résultat gardé au film', async () => {
  const G = await groupe(), soa = await G.inscrit('Soa'), hery = await G.inscrit('Hery'), lova = await G.inscrit('Lova'), id = await G.animer(soa), U = `${G.U}/lives/${id}`, h = await lier(soa, `${U}/direct`), a = await lier(hery, `${U}/direct`), b = await lier(lova, `${U}/direct`); await b.attendre('salle');
  a.dire({ t: 'sondage', q: 'Pirate ?', choix: ['Oui', 'Non'] }); h.dire({ t: 'sondage', q: 'Une seule ?', choix: ['Oui', ' Oui '] }); await h.attendre('non'); h.dire({ t: 'sondage', q: 'On continue ?', choix: ['Oui', 'Non', '', 'Pause'] });
  const { x } = await a.attendre('sondage'); assert.deepEqual([x.q, x.choix, x.voix, x.mien], ['On continue ?', ['Oui', 'Non', 'Pause'], [0, 0, 0], null]); h.dire({ t: 'voter', n: x.n, i: 0 }); a.dire({ t: 'voter', n: x.n, i: 7 }); a.dire({ t: 'voter', n: x.n - 1, i: 1 }); a.dire({ t: 'clore' });
  a.dire({ t: 'voter', n: x.n, i: 0 }); b.dire({ t: 'voter', n: x.n, i: 1 }); await h.attendre('sondage', (y) => String(y.x?.voix) === '1,1,0'); a.dire({ t: 'voter', n: x.n, i: 1 }); await h.attendre('sondage', (y) => String(y.x?.voix) === '0,2,0'); assert.equal(h.dernier('sondage').x.mien, null); assert.doesNotMatch(JSON.stringify(h.dernier('sondage')), /fiche|Hery|Lova/);
  const tard = await lier(hery, `${U}/direct`); assert.equal((await tard.attendre('salle')).sondage.mien, 1); h.dire({ t: 'clore' }); const m = (await a.attendre('msg', (y) => y.m.sondage)).m; assert.deepEqual(m.sondage, { q: 'On continue ?', choix: ['Oui', 'Non', 'Pause'], voix: [0, 2, 0] }); assert.equal((await b.attendre('sondage', (y) => y.x === null)).x, null);
  h.dire({ t: 'sondage', q: 'Fini ?', choix: ['Oui', 'Non'] }); const d = (await a.attendre('sondage', (y) => y.x?.q === 'Fini ?')).x; a.dire({ t: 'voter', n: d.n, i: 0 }); await a.attendre('sondage', (y) => y.x?.mien === 0); h.dire({ t: 'fin' }); await a.attendre('fin'); assert.deepEqual((await hery('GET', `${U}/plan`)).d.messages.map((y) => y.sondage.q), ['On continue ?', 'Fini ?']);
});

test('réactions au vol : groupées, limitées, genres connus seulement', async () => {
  const G = await groupe(), soa = await G.inscrit('Soa'), hery = await G.inscrit('Hery'), id = await G.animer(soa), U = `${G.U}/lives/${id}`, h = await lier(soa, `${U}/direct`), a = await lier(hery, `${U}/direct`), v = await lier(await G.membre(), `${U}/direct`); await v.attendre('salle');
  v.dire({ t: 'elan', k: 'bravo' }); a.dire({ t: 'elan', k: '__proto__' }); a.dire({ t: 'elan', k: '<b>' }); for (let i = 0; i < 30; i++) a.dire({ t: 'elan', k: i % 2 ? 'bravo' : 'coeur' }); assert.deepEqual((await h.attendre('elans')).l, { bravo: 4, coeur: 4 }); await pause(150); assert.equal(h.textes.filter((x) => x.t === 'elans').length, 1);
});

test('arrivées groupées : chacun reçoit l’image, même entré juste après un autre', async () => {
  const G = await groupe(), soa = await G.inscrit('Soa'), id = await G.animer(soa), U = `${G.U}/lives/${id}`, h = await lier(soa, `${U}/direct`); await h.attendre('salle'); h.dire({ t: 'publie', video: true, son: false, nette: false, codec: 'vp8', l: 320, h: 240 }); await pause(50);
  const m = await Promise.all([1, 2, 3, 4].map(() => G.membre())), vus = []; let t = 0, lu = 0; const filme = setInterval(() => { const d = h.textes.filter((x) => x.t === 'cle').length, c = d > lu; lu = d; h.media(2, 0, c, t += 50, Buffer.alloc(200)); }, 50);
  try { for (const x of m) { const l = await lier(x, `${U}/direct`); vus.push(l); await jusqua(() => vus.length > 1 || l.paquets.length, 'première image'); await pause(120); } for (const l of vus) await jusqua(() => l.paquets.some((p) => p[0] === 2), 'image pour chacun', 2500); } finally { clearInterval(filme); }
});
