'use strict';
// Essai de charge d'un live, sur le PC seulement : node test/charge-live.js CAMERAS MICROS PERSONNES [secondes]
// Le site tourne dans un autre processus ; on mesure ce qu'il consomme, ce que chacun reçoit et le retard ajouté.
const http = require('node:http'), crypto = require('node:crypto'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { spawn } = require('node:child_process');
const [cameras, micros, N, duree = 25] = process.argv.slice(2).map(Number), port = 8871, B = `http://127.0.0.1:${port}`, d = fs.mkdtempSync(path.join(os.tmpdir(), 'charge-')), pause = (ms) => new Promise((ok) => setTimeout(ok, ms)); let ip = 0;
const srv = spawn('node', [path.join(__dirname, '..', 'serveur.js')], { env: { ...process.env, STATE_DIRECTORY: d, ESSAI: '1', PORT: String(port) }, stdio: ['ignore', 'ignore', 'inherit'] });
const tetes = (c) => ({ 'cf-connecting-ip': `10.8.${Math.floor(++ip / 250)}.${ip % 250}`, cookie: Object.entries(c).map(([k, v]) => `${k}=${v}`).join('; ') });
async function poster(c, url, corps, m = 'POST') { const r = await fetch(B + url, { method: m, headers: { ...tetes(c), 'Content-Type': 'application/json', Origin: B }, body: JSON.stringify(corps || {}) }); for (const s of r.headers.getSetCookie()) { const [k, v] = s.split(';')[0].split('='); c[k] = v; } const j = await r.json(); if (!r.ok) throw new Error(`${url} ${r.status} ${JSON.stringify(j)}`); return j; }
function lier(c, url, suivi) {
  return new Promise((ok, non) => {
    const r = http.request({ port, host: '127.0.0.1', path: url, headers: { ...tetes(c), Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': crypto.randomBytes(16).toString('base64'), Origin: B } }); r.on('response', (x) => non(new Error(`refus ${x.statusCode}`))); r.on('error', non);
    r.on('upgrade', (x, p, tete) => {
      const l = { octets: 0, images: [0, 0], sons: 0, retards: [], textes: [], paroles: [] }; let b = tete; p.on('error', () => {});
      p.on('data', (o) => {
        l.octets += o.length; b = b.length ? Buffer.concat([b, o]) : o; let i = 0;
        while (b.length - i >= 2) { let m = b[i + 1] & 127, e = 2; if (m === 126) { if (b.length - i < 4) break; m = b.readUInt16BE(i + 2); e = 4; } else if (m === 127) { if (b.length - i < 10) break; m = Number(b.readBigUInt64BE(i + 2)); e = 10; } if (b.length - i < e + m) break; const q = b.subarray(i + e, i + e + m); if ((b[i] & 15) === 1) l.textes.push(JSON.parse(q)); else if ((b[i] & 15) === 2) { if (q[0] === 1 || q.length < 400) l.sons++; else l.images[(q[1] >> 1) & 1]++; if (suivi) l.retards.push(performance.now() - q.readDoubleBE(6)); } i += e + m; }
        b = b.subarray(i);
      });
      const trame = (op, x1) => { const t = Buffer.alloc(x1.length < 126 ? 6 : x1.length < 65536 ? 8 : 14); t[0] = 128 | op; if (x1.length < 126) t[1] = 128 | x1.length; else if (x1.length < 65536) { t[1] = 254; t.writeUInt16BE(x1.length, 2); } else { t[1] = 255; t.writeBigUInt64BE(BigInt(x1.length), 2); } p.write(t); p.write(x1); };   // masque nul : permis, et léger pour l'essai
      l.dire = (o) => trame(1, Buffer.from(JSON.stringify(o))); l.media = (genre, couche, cle, ts, n) => { const h = Buffer.alloc(6 + n); h[0] = genre; h[1] = couche | (cle ? 128 : 0); h.writeUInt32BE(ts, 2); h.writeDoubleBE(performance.now(), 6); trame(2, h); }; l.fin = () => p.destroy(); ok(l);
    }); r.end();
  });
}
(async () => {
  try {
    await pause(1500); const g = {}, U = `/api/g/${(await poster(g, '/api/groupes', { nom: 'Charge', detail: '', motdepasse: 'Soleil-Bleu-24', gestion: 'Montagne Rouge 9' })).groupe.slug}`, inscrire = async (c, i) => (await poster(c, `${U}/fiche`, { nom: 'Rakoto', prenom: "ABC"[i] + "ina", telephones: [`034 11 00${i} 00`], emails: [`p${i}@exemple.mg`], nouveauCode: 'baobab-77' })).moi, v = {}, invite = {};
    await inscrire(g, 1); await poster(invite, '/api/entrer', { groupe: 'Charge', motdepasse: 'Soleil-Bleu-24' }); const lui = await inscrire(invite, 2); await poster(v, '/api/entrer', { groupe: 'Charge', motdepasse: 'Soleil-Bleu-24' });
    const id = (await poster(g, `${U}/lives`, { titre: 'Charge', quand: null })).lives.at(-1).id; await poster(g, `${U}/lives/${id}/debut`); const L = `${U}/lives/${id}/direct`, h = await lier(g, L), a = await lier(invite, L);
    a.dire({ t: 'main', oui: true }); await pause(200); h.dire({ t: 'parole', fiche: lui }); await pause(200); const debut = performance.now(), tics = [];
    [h, a].forEach((x, i) => {
      const video = i < cameras, son = i < micros; if (!video && !son) return; const etat = { cle: [true, true] }; x.dire({ t: 'publie', video, son, nette: true, codec: 'vp8', l: 640, h: 480 }); const ts = () => Math.round(performance.now() - debut), lire = setInterval(() => { for (const o of x.textes.splice(0)) if (o.t === 'cle') etat.cle[o.c] = true; }, 20); tics.push(lire);
      if (son) tics.push(setInterval(() => x.media(1, 0, false, ts(), 180), 60)); if (video) for (const [c, ips, bits] of [[0, 10, 90000], [1, 20, 400000]]) tics.push(setInterval(() => { const k = etat.cle[c]; etat.cle[c] = false; x.media(2, c, k, ts(), Math.round(bits / 8 / ips * (k ? 5 : 1))); }, 1000 / ips));
    });
    const gens = []; for (let i = 0; i < N; i += 10) gens.push(...await Promise.all([...Array(Math.min(10, N - i))].map((_, k) => lier(v, L, (i + k) % 9 === 0)))); tics.push(setInterval(() => { const x = Math.round(performance.now() - debut); for (const c of gens) c.dire({ t: 'recu', x, n: 0 }); }, 1000));
    await pause(9000); const cpu = () => { const s = fs.readFileSync(`/proc/${srv.pid}/stat`, 'utf8').split(') ')[1].split(' '); return (Number(s[11]) + Number(s[12])) / 100; }; for (const c of gens) { c.octets = 0; c.images = [0, 0]; c.sons = 0; c.retards = []; } const c0 = cpu(), t0 = performance.now(); await pause(duree * 1000); const s = (performance.now() - t0) / 1000, c1 = cpu(), tri = gens.flatMap((c) => c.retards).sort((x, y) => x - y), q = (p) => tri[Math.floor(tri.length * p)]?.toFixed(0), total = gens.reduce((t, c) => t + c.octets, 0) * 8 / s / 1e6;
    const nettes = gens.filter((c) => c.images[1] > 5).length, legeres = gens.filter((c) => c.images[1] <= 5 && c.images[0] > 5).length, sonOk = gens.filter((c) => c.sons / s > 16 * micros * .9).length;
    console.log(`${cameras} caméra(s), ${micros} micro(s), ${N} personnes : ${nettes} en image nette, ${legeres} en image légère, ${N - nettes - legeres} au son seul ; son complet pour ${sonOk} ; ${total.toFixed(1)} Mbit/s ; processeur ${((c1 - c0) / s * 100).toFixed(0)} % d'un cœur ; mémoire ${(Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${srv.pid}/status`, 'utf8'))[1]) / 1024).toFixed(0)} Mo ; retard ajouté ${q(.5)} ms, ${q(.99)} ms au pire`);
  } catch (e) { console.log('ÉCHEC', e.message); } finally { srv.kill('SIGTERM'); await pause(400); fs.rmSync(d, { recursive: true, force: true }); process.exit(); }
})();
