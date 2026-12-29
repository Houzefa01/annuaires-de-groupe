// Vidéo de la discussion : relue, réduite puis réécrite en MP4 sur l'appareil même, avant l'envoi. Chargé seulement quand on choisit une vidéo.
// L'image est réencodée (960 points au plus, H.264) ; le son est recopié tel quel. Le lieu et le modèle du téléphone, cachés dans l'original, ne sont pas gardés.
const MO = 1048576, BUT = 22 * MO, MAX = 25 * MO, MINUTES = 10, clair = (t) => Object.assign(new Error(t), { clair: t });
const attends = (...l) => new Promise((ok) => { const t = setTimeout(fin, 40); function fin() { clearTimeout(t); l.forEach((x) => x.removeEventListener('dequeue', fin)); ok(); } l.forEach((x) => x.addEventListener('dequeue', fin)); });

// ---- lecture d'un MP4 ou d'un MOV : la table des images et des sons, sans charger le fichier entier
const nomDe = (v, p) => String.fromCharCode(v.getUint8(p), v.getUint8(p + 1), v.getUint8(p + 2), v.getUint8(p + 3)), vue = async (f, a, n) => new DataView(await f.slice(a, a + n).arrayBuffer());
function boites(v, a = 0, b = v.byteLength) {
  const l = []; while (a + 8 <= b) { let n = v.getUint32(a), t = 8; if (n === 1 && a + 16 <= b) { n = Number(v.getBigUint64(a + 8)); t = 16; } else if (n === 0) n = b - a; if (n < t || a + n > b) break; l.push({ t: nomDe(v, a + 4), a: a + t, b: a + n }); a += n; } return l;
}
const dans = (v, x, ...noms) => noms.reduce((y, n) => y && boites(v, y.a, y.b).find((z) => z.t === n), x), octets = (v, a, b) => new Uint8Array(v.buffer.slice(v.byteOffset + a, v.byteOffset + b)), hexa = (n) => n.toString(16).padStart(2, '0').toUpperCase();
async function ouvrir(f) {
  let ou = 0, moov = null; const lots = [];
  for (let k = 0; ou + 8 <= f.size && k < 12000; k++) {
    const e = await vue(f, ou, 16); let n = e.getUint32(0); const t = nomDe(e, 4); if (!k && !['ftyp', 'styp', 'moov', 'mdat', 'wide', 'free', 'skip'].includes(t)) return null; if (n === 1) n = Number(e.getBigUint64(8)); else if (n === 0) n = f.size - ou; if (n < 8) return null;
    if (t === 'moov') { if (n > 40 * MO) return null; moov = await vue(f, ou, n); if (!dans(moov, boites(moov)[0], 'mvex')) break; } else if (t === 'moof') { if (!moov || n > 4 * MO || ou + n > f.size) break; lots.push({ v: await vue(f, ou, n), ou }); } ou += n;
  }
  if (!moov) return null; const v = moov, racine = boites(v)[0], mvhd = dans(v, racine, 'mvhd'), echelle = v.getUint32(mvhd.a + (v.getUint8(mvhd.a) ? 20 : 12)), suite = lots.length ? morceaux(v, racine, lots, f.size) : null, pistes = boites(v, racine.a, racine.b).filter((x) => x.t === 'trak').map((x) => piste(v, x, echelle, suite)).filter((x) => x?.n);
  if (suite) { const t0 = Math.min(...pistes.map((x) => x.t0)); if (t0 > 0) for (const x of pistes) x.caler(t0); }
  const video = pistes.find((x) => x.genre === 'vide'); return video ? { video, son: pistes.find((x) => x.genre === 'soun') || null } : null;
}
/** MP4 « en morceaux » (enregistreurs de Safari et d'écran, vidéos venues d'un site) : la table est dispersée, un bout devant chaque passage. Rend, par piste, ses images dans l'ordre. */
function morceaux(v, racine, lots, fin) {
  const defaut = {}, suite = {}, mvex = dans(v, racine, 'mvex'); for (const x of boites(v, mvex.a, mvex.b)) if (x.t === 'trex') defaut[v.getUint32(x.a + 4)] = { d: v.getUint32(x.a + 12), n: v.getUint32(x.a + 16), f: v.getUint32(x.a + 20) };
  for (const { v: m, ou } of lots) {
    const moof = boites(m)[0]; let apres = ou; for (const traf of boites(m, moof.a, moof.b).filter((x) => x.t === 'traf')) {
      const l = boites(m, traf.a, traf.b), h = l.find((x) => x.t === 'tfhd'); if (!h) continue; const F = m.getUint32(h.a) & 0xffffff, id = m.getUint32(h.a + 4), r = { ...(defaut[id] || { d: 0, n: 0, f: 0 }) }, s = suite[id] ||= []; let p = h.a + 8, base = F & 0x20000 ? ou : apres;
      if (F & 1) { base = Number(m.getBigUint64(p)); p += 8; } if (F & 2) p += 4; if (F & 8) { r.d = m.getUint32(p); p += 4; } if (F & 16) { r.n = m.getUint32(p); p += 4; } if (F & 32) r.f = m.getUint32(p);
      const q = l.find((x) => x.t === 'tfdt'); let t = q ? (m.getUint8(q.a) ? Number(m.getBigUint64(q.a + 4)) : m.getUint32(q.a + 4)) : s.length ? s.at(-1).t + s.at(-1).d : 0, ici = base;
      for (const x of l.filter((y) => y.t === 'trun')) {
        const T = m.getUint32(x.a) & 0xffffff, n = m.getUint32(x.a + 4); let c = x.a + 8, premier = null; if (T & 1) { ici = base + m.getInt32(c); c += 4; } if (T & 4) { premier = m.getUint32(c); c += 4; }
        for (let k = 0; k < n; k++) { const o = { ou: ici, d: r.d, n: r.n, t, e: 0, f: !k && premier !== null ? premier : r.f }; if (T & 256) { o.d = m.getUint32(c); c += 4; } if (T & 512) { o.n = m.getUint32(c); c += 4; } if (T & 1024) { o.f = m.getUint32(c); c += 4; } if (T & 2048) { o.e = m.getInt32(c); c += 4; } ici += o.n; t += o.d; if (ici <= fin) s.push(o); }
      }
      apres = ici;
    }
  }
  return suite;
}
function piste(v, trak, echelleFilm, suite = null) {
  const mdia = dans(v, trak, 'mdia'), genre = nomDe(v, dans(v, mdia, 'hdlr').a + 8); if (!['vide', 'soun'].includes(genre)) return null;
  const md = dans(v, mdia, 'mdhd'), echelle = v.getUint32(md.a + (v.getUint8(md.a) ? 20 : 12)), table = dans(v, mdia, 'minf', 'stbl'), b = Object.fromEntries(boites(v, table.a, table.b).map((x) => [x.t, x.a])), entree = boites(v, b.stsd + 8, table.b)[0]; if (!entree || !b.stsz) return null;
  const tk = dans(v, trak, 'tkhd'), plus = suite?.[v.getUint32(tk.a + (v.getUint8(tk.a) ? 20 : 12))] || [], n = v.getUint32(b.stsz + 8), N = n + plus.length, fixe = v.getUint32(b.stsz + 4), taille = new Uint32Array(N), ou = new Float64Array(N), temps = new Float64Array(N), decale = new Float64Array(N), cle = new Uint8Array(N); if (!N) return null;
  for (let i = 0; i < n; i++) taille[i] = fixe || v.getUint32(b.stsz + 12 + i * 4);
  let i = 0, t = 0; for (let k = 0, m = v.getUint32(b.stts + 4); k < m; k++) for (let c = v.getUint32(b.stts + 8 + k * 8), d = v.getUint32(b.stts + 12 + k * 8); c-- && i < n; i++) { temps[i] = t; t += d; } let duree = t, cale = 0;
  if (b.ctts) { i = 0; for (let k = 0, m = v.getUint32(b.ctts + 4); k < m; k++) for (let c = v.getUint32(b.ctts + 8 + k * 8), d = v.getInt32(b.ctts + 12 + k * 8); c-- && i < n; i++) decale[i] = d; }
  if (b.stss) for (let k = 0, m = v.getUint32(b.stss + 4); k < m; k++) cle[v.getUint32(b.stss + 8 + k * 4) - 1] = 1; else cle.fill(1, 0, n);
  const large = b.co64 ? 8 : 4, co = b.co64 || b.stco, blocs = v.getUint32(co + 4), rangs = v.getUint32(b.stsc + 4); i = 0;
  for (let k = 0, r = 0; k < blocs && i < n; k++) { while (r + 1 < rangs && v.getUint32(b.stsc + 8 + (r + 1) * 12) <= k + 1) r++; let p = large === 8 ? Number(v.getBigUint64(co + 8 + k * 8)) : v.getUint32(co + 8 + k * 4); for (let c = v.getUint32(b.stsc + 12 + r * 12); c-- && i < n; i++) { ou[i] = p; p += taille[i]; } }
  plus.forEach((x, k) => { const m = n + k; taille[m] = x.n; ou[m] = x.ou; temps[m] = x.t; decale[m] = x.e; cle[m] = x.f & 0x10000 ? 0 : 1; duree = x.t + x.d; });
  // décalage de départ voulu par l'appareil (image et son bien ensemble)
  let depart = 0; const elst = dans(v, trak, 'edts', 'elst'); if (elst) { const v1 = v.getUint8(elst.a), pas = v1 ? 20 : 12; for (let k = 0, m = v.getUint32(elst.a + 4), p = elst.a + 8; k < m; k++, p += pas) { const d = v1 ? Number(v.getBigUint64(p)) : v.getUint32(p), q = v1 ? Number(v.getBigInt64(p + 8)) : v.getInt32(p + 4); if (q < 0) depart += d / echelleFilm; else { depart -= q / echelle; break; } } }
  const o = { genre, n: N, taille, ou, cle, code: entree.t, depart, duree: duree / echelle, t0: temps[0] / echelle, caler: (z) => { cale = z; o.duree -= z; }, quand: (k) => (temps[k] + decale[k]) / echelle + depart - cale, dts: (k) => temps[k] / echelle + depart - cale, poids: taille.reduce((x, y) => x + y, 0) };
  if (genre === 'vide') {
    const m = tk.a + (v.getUint8(tk.a) ? 52 : 40), A = v.getInt32(m), B = v.getInt32(m + 4); o.tour = B > 0 ? 90 : B < 0 ? 270 : A < 0 ? 180 : 0; o.l = v.getUint16(entree.a + 24); o.h = v.getUint16(entree.a + 26);
    const c = boites(v, entree.a + 78, entree.b).find((x) => ['avcC', 'hvcC'].includes(x.t)); if (!c) return o; const d = o.description = octets(v, c.a, c.b);
    if (c.t === 'avcC') o.codec = `avc1.${hexa(d[1])}${hexa(d[2])}${hexa(d[3])}`;
    else { let c32 = 0; const drapeaux = new DataView(d.buffer).getUint32(2); for (let k = 0; k < 32; k++) if (drapeaux & (1 << k)) c32 |= 1 << (31 - k); const r = [...d.slice(6, 12)]; while (r.length && !r.at(-1)) r.pop(); o.codec = ['hvc1', `${['', 'A', 'B', 'C'][d[1] >> 6]}${d[1] & 31}`, (c32 >>> 0).toString(16).toUpperCase(), `${d[1] & 32 ? 'H' : 'L'}${d[12]}`, ...r.map((x) => x.toString(16).toUpperCase())].join('.'); }
  } else {
    o.canaux = v.getUint16(entree.a + 16) || 2; const tout = octets(v, entree.a, entree.b), T = new DataView(tout.buffer); for (let k = 28; k + 8 < tout.length; k++) if (nomDe(T, k) === 'esds') { o.esds = tout.slice(k - 4, k - 4 + T.getUint32(k - 4)); break; } o.rythme = echelle;
    if (entree.t === 'Opus') { const x = boites(v, entree.a + 28, entree.b).find((y) => y.t === 'dOps'); if (x) o.dops = octets(v, x.a - 8, x.b); }
  }
  return o;
}
/** Lit les octets par grandes fenêtres : un accès au fichier pour des centaines d'images. */
function lecteur(f, fenetre) { let a = 0, b = 0, m = null; return async (ou, n) => { if (ou < a || ou + n > b) { a = ou; b = Math.min(f.size, ou + Math.max(fenetre, n)); m = new Uint8Array(await f.slice(a, b).arrayBuffer()); } if (ou + n > b) throw new Error('fichier coupé'); return m.slice(ou - a, ou - a + n); }; }

// ---- écriture d'un MP4 : la table d'abord, pour que la lecture commence avant la fin du téléchargement
const u8 = (...x) => Uint8Array.from(x), u16 = (...l) => { const d = new DataView(new ArrayBuffer(l.length * 2)); l.forEach((x, i) => d.setUint16(i * 2, x)); return new Uint8Array(d.buffer); }, u32 = (l) => { const d = new DataView(new ArrayBuffer(l.length * 4)); for (let i = 0; i < l.length; i++) d.setUint32(i * 4, l[i]); return new Uint8Array(d.buffer); }, lettres = (t) => Uint8Array.from(t, (c) => c.charCodeAt(0));
const coller = (l) => { const o = new Uint8Array(l.reduce((a, x) => a + x.length, 0)); let p = 0; for (const x of l) { o.set(x, p); p += x.length; } return o; }, boite = (t, ...l) => { const c = coller(l); return coller([u32([c.length + 8]), lettres(t), c]); }, pleine = (t, version, drapeaux, ...l) => boite(t, u32([(version << 24 | drapeaux) >>> 0]), ...l);
const suites = (l) => { const o = []; for (const x of l) { if (o.length && o.at(-1) === x) o[o.length - 2]++; else o.push(1, x); } return o; }, IDENTITE = [65536, 0, 0, 0, 65536, 0, 0, 0, 0x40000000], TOURS = { 0: IDENTITE, 90: [0, 65536, 0, -65536 >>> 0, 0, 0, 0, 0, 0x40000000], 180: [-65536 >>> 0, 0, 0, 0, -65536 >>> 0, 0, 0, 0, 0x40000000], 270: [0, -65536 >>> 0, 0, 65536, 0, 0, 0, 0, 0x40000000] };
/** pistes : { video, e: entrée de description, echelle, l: [{ d, t (dts, s), p (pts, s), cle }], fin (s), larg, haut, tour } */
function ecrire(pistes) {
  const zero = Math.min(...pistes.map((x) => x.l.reduce((a, y) => Math.min(a, y.p), Infinity))), blocs = pistes.map(() => []);
  const ordre = []; { const k = pistes.map(() => 0); for (let s = zero + 1; pistes.some((x, i) => k[i] < x.l.length); s++) pistes.forEach((x, i) => { const a = k[i]; while (k[i] < x.l.length && x.l[k[i]].t < s) k[i]++; if (k[i] > a) ordre.push([i, a, k[i]]); }); }
  const table = (depart) => {
    let p = depart; blocs.forEach((b) => { b.length = 0; }); for (const [i, a, b] of ordre) { blocs[i].push([p, b - a]); for (let k = a; k < b; k++) p += pistes[i].l[k].d.length; }
    const total = Math.max(...pistes.map((x) => x.fin - zero)), ms = Math.round(total * 1000);
    return boite('moov', pleine('mvhd', 0, 0, u32([0, 0, 1000, ms, 65536]), u16(256, 0), u32([0, 0, ...IDENTITE, 0, 0, 0, 0, 0, 0, pistes.length + 1])), ...pistes.map((x, i) => {
      const E = x.echelle, dts = x.l.map((y) => Math.round((y.t - x.l[0].t) * E)), n = dts.length, dernier = Math.max(1, Math.round((x.fin - x.l[0].t) * E) - dts[n - 1]), deltas = dts.map((t, k) => (k + 1 < n ? Math.max(0, dts[k + 1] - t) : dernier)), ecarts = x.l.map((y, k) => Math.round((y.p - x.l[0].t) * E) - dts[k]), bas = ecarts.reduce((a, y) => Math.min(a, y), 0), premier = x.l.reduce((a, y) => Math.min(a, y.p), Infinity), retard = premier - zero, avance = Math.round((premier - x.l[0].t) * E);
      const duree = Math.round((x.fin - x.l[0].t) * E), montage = retard > .002 || avance ? [boite('edts', pleine('elst', 0, 0, retard > .002 ? u32([2, Math.round(retard * 1000), 0xffffffff, 65536, ms - Math.round(retard * 1000), Math.max(0, avance), 65536]) : u32([1, ms, Math.max(0, avance), 65536])))] : [], stsc = []; blocs[i].forEach(([, c], k) => { if (!stsc.length || stsc.at(-2) !== c) stsc.push(k + 1, c, 1); });
      return boite('trak', pleine('tkhd', 0, 3, u32([0, 0, i + 1, 0, ms, 0, 0]), u16(0, 0, x.video ? 0 : 256, 0), u32([...TOURS[x.tour || 0], (x.larg || 0) * 65536, (x.haut || 0) * 65536])), ...montage, boite('mdia', pleine('mdhd', 0, 0, u32([0, 0, E, duree]), u16(0x55c4, 0)), pleine('hdlr', 0, 0, u32([0]), lettres(x.video ? 'vide' : 'soun'), u32([0, 0, 0]), lettres(x.video ? 'Image\0' : 'Son\0')),
        boite('minf', x.video ? pleine('vmhd', 0, 1, u16(0, 0, 0, 0)) : pleine('smhd', 0, 0, u16(0, 0)), boite('dinf', pleine('dref', 0, 0, u32([1]), pleine('url ', 0, 1))), boite('stbl', pleine('stsd', 0, 0, u32([1]), x.e), pleine('stts', 0, 0, (() => { const s = suites(deltas); return u32([s.length / 2, ...s]); })()), ...(ecarts.some(Boolean) ? [pleine('ctts', bas < 0 ? 1 : 0, 0, (() => { const s = suites(ecarts); return u32([s.length / 2, ...s.map((y) => y >>> 0)]); })())] : []),
          ...(x.video ? [pleine('stss', 0, 0, (() => { const c = x.l.flatMap((y, k) => (y.cle ? [k + 1] : [])); return u32([c.length, ...c]); })())] : []), pleine('stsc', 0, 0, u32([stsc.length / 3, ...stsc])), pleine('stsz', 0, 0, u32([0, n, ...x.l.map((y) => y.d.length)])), pleine('stco', 0, 0, u32([blocs[i].length, ...blocs[i].map(([y]) => y)])))))); }));
  };
  const tete = boite('ftyp', lettres('isom'), u32([512]), lettres('isomiso2avc1mp41')), poids = pistes.reduce((a, x) => a + x.l.reduce((b, y) => b + y.d.length, 0), 0), brouillon = table(0).length, moov = table(tete.length + brouillon + 8);
  return new Blob([tete, moov, u32([poids + 8]), lettres('mdat'), ...ordre.flatMap(([i, a, b]) => pistes[i].l.slice(a, b).map((y) => y.d))], { type: 'video/mp4' });
}
const entreeVideo = (genre, l, h, reglage) => boite(genre, u8(0, 0, 0, 0, 0, 0, 0, 1), new Uint8Array(16), u16(l, h), u32([0x480000, 0x480000, 0]), u16(1), new Uint8Array(32), u16(24, 0xffff), reglage);
async function pisteSon(f, s, arret) {
  if (!s?.esds && !s?.dops) return null; const lire = lecteur(f, 262144), l = []; for (let k = 0; k < s.n; k++) { arret(); const t = s.quand(k), fin = k + 1 < s.n ? s.quand(k + 1) : s.duree + s.depart; if (fin <= 0) continue; l.push({ d: await lire(s.ou[k], s.taille[k]), t: Math.max(0, t), p: Math.max(0, t), cle: 1 }); }
  return l.length ? { e: boite(s.esds ? 'mp4a' : 'Opus', u8(0, 0, 0, 0, 0, 0, 0, 1), u32([0, 0]), u16(s.canaux, 16), u32([0]), u16(s.rythme < 65536 ? s.rythme : 48000, 0), s.esds || s.dops), echelle: s.rythme, l, fin: Math.max(s.duree + s.depart, l.at(-1).t + .001) } : null;
}

const toile = (l, h) => { const c = document.createElement('canvas'); c.width = l; c.height = h; return c; }, vignette = (c) => new Promise((ok) => { c.toBlob((b) => (b?.type === 'image/webp' ? ok(b) : c.toBlob(ok, 'image/jpeg', .6)), 'image/webp', .6); });
function dessiner(d, image, L, H, tour) { d.save(); d.translate(L / 2, H / 2); d.rotate(tour * Math.PI / 180); const [l, h] = tour % 180 ? [H, L] : [L, H]; d.drawImage(image, -l / 2, -h / 2, l, h); d.restore(); }

/** Relit chaque image, la réduit et la réencode, au plus vite de l'appareil. */
/** Vrai si ce navigateur encode réellement ainsi : certains répondent oui, puis refusent à la première image. */
async function encode(r) {
  let q = null; try {
    if (!(await VideoEncoder.isConfigSupported(r)).supported) return false; let recu = 0, table = false, mal = false; q = new VideoEncoder({ error: () => { mal = true; }, output: (o, m) => { recu++; if (m?.decoderConfig?.description) table = true; } }); q.configure(r);
    const c = toile(r.width, r.height); c.getContext('2d').fillRect(0, 0, r.width, r.height); for (let i = 0; i < 2; i++) { const n = new VideoFrame(c, { timestamp: i * 33333 }); q.encode(n, { keyFrame: !i }); n.close(); }
    await Promise.race([q.flush(), new Promise((ok, non) => setTimeout(non, 4000))]); return !mal && recu > 0 && (table || !r.codec.startsWith('avc'));
  } catch (e) { return false; } finally { if (q && q.state !== 'closed') q.close(); }
}
async function reduire(f, x, avance, arret, poser) {
  const v = x.video, [sl, sh] = v.tour % 180 ? [v.h, v.l] : [v.l, v.h], reste = (BUT - Math.min(x.son?.poids || 0, 12 * MO)) * 8 / v.duree, debit = Math.max(180e3, Math.min(900e3, reste)), cote = debit > 600e3 ? 960 : debit > 330e3 ? 640 : 480, k = Math.min(1, cote / Math.max(sl, sh)), L = Math.max(2, Math.round(sl * k / 2) * 2), H = Math.max(2, Math.round(sh * k / 2) * 2);
  let reglage = null; for (const codec of ['avc1.4D401F', 'avc1.42E01F', 'vp09.00.31.08']) { const r = { codec, width: L, height: H, bitrate: Math.round(debit), framerate: 30, latencyMode: codec.startsWith('vp') ? 'realtime' : 'quality', ...(codec.startsWith('avc') ? { avc: { format: 'avc' } } : {}) }; if (await encode(r)) { reglage = r; break; } } if (!reglage) return null;
  const lu = { codec: v.codec, description: v.description, codedWidth: v.l, codedHeight: v.h }; try { if (!(await VideoDecoder.isConfigSupported(lu)).supported) return null; } catch (e) { return null; }
  const c = toile(L, H), d = c.getContext('2d', { alpha: false }), l = []; d.imageSmoothingQuality = 'high'; let panne = null, description = null, prochain = 0, cle = -9, image = false, debut = true;
  const enc = new VideoEncoder({ error: (e) => { panne ||= e; }, output: (o, m) => { if (m?.decoderConfig?.description) description = new Uint8Array(m.decoderConfig.description.slice ? m.decoderConfig.description.slice(0) : m.decoderConfig.description); const b = new Uint8Array(o.byteLength); o.copyTo(b); l.push({ d: b, t: o.timestamp / 1e6, p: o.timestamp / 1e6, cle: o.type === 'key' }); } }); enc.configure(reglage);
  const dec = new VideoDecoder({ error: (e) => { panne ||= e; }, output: (i) => {
    try {
      const t = i.timestamp / 1e6; if (panne || t < -.001 || t < prochain - .004) return; prochain = Math.max(prochain + 1 / 30, t + 1 / 60); dessiner(d, i, L, H, v.tour); if (!image && (t >= Math.min(1, v.duree / 4))) { image = true; poser(c); } const n = new VideoFrame(c, { timestamp: Math.max(0, i.timestamp) }); enc.encode(n, { keyFrame: t - cle >= 4 }); if (t - cle >= 4) cle = t; n.close(); avance(Math.min(.99, t / v.duree));
    } catch (e) { panne ||= e; } finally { i.close(); }
  } }); dec.configure(lu);
  try {
    const lire = lecteur(f, 4 * MO); for (let i = 0; i < v.n; i++) { arret(); if (panne) throw panne; if (debut && !v.cle[i]) continue; debut = false; while (dec.decodeQueueSize > 10 || enc.encodeQueueSize > 6) { await attends(dec, enc); arret(); if (panne) throw panne; } dec.decode(new EncodedVideoChunk({ type: v.cle[i] ? 'key' : 'delta', timestamp: Math.round(v.quand(i) * 1e6), data: await lire(v.ou[i], v.taille[i]) })); }
    await dec.flush(); await enc.flush(); if (panne) throw panne; if (!image) poser(c);
  } finally { for (const q of [dec, enc]) if (q.state !== 'closed') q.close(); }
  if (!l.length || l.some((y, i) => i && y.t <= l[i - 1].t)) return null; const avc = reglage.codec.startsWith('avc'); if (avc && !description) return null;
  const pv = { video: true, e: avc ? entreeVideo('avc1', L, H, boite('avcC', description)) : entreeVideo('vp09', L, H, pleine('vpcC', 1, 0, u8(0, 31, 0x82, 1, 1, 1, 0, 0))), echelle: 90000, l, fin: Math.max(v.duree + v.depart, l.at(-1).t + 1 / 30), larg: L, haut: H };
  const s = await pisteSon(f, x.son, arret); return { corps: ecrire([pv, ...(s ? [s] : [])]), l: L, h: H, duree: v.duree, muet: !!x.son && !s };
}
/** Déjà légère et en H.264 (reçue d'une messagerie, par exemple) : recopiée sans perte, sans ses données cachées. */
async function recopier(f, x, arret) {
  const v = x.video, lire = lecteur(f, 4 * MO), l = []; for (let i = 0; i < v.n; i++) { arret(); l.push({ d: await lire(v.ou[i], v.taille[i]), t: v.dts(i), p: v.quand(i), cle: v.cle[i] }); }
  const s = await pisteSon(f, x.son, arret), [L, H] = v.tour % 180 ? [v.h, v.l] : [v.l, v.h]; return { corps: ecrire([{ video: true, e: v.codec.startsWith('avc1') ? entreeVideo('avc1', v.l, v.h, boite('avcC', v.description)) : entreeVideo('hvc1', v.l, v.h, boite('hvcC', v.description)), echelle: 90000, l, fin: v.duree + v.dts(0), larg: v.l, haut: v.h, tour: v.tour }, ...(s ? [s] : [])]), l: L, h: H, duree: v.duree, muet: !!x.son && !s };
}
/** Envoyée telle quelle : les cases « udta » et « meta » d'un MP4, où se cachent le lieu et l'appareil, deviennent des cases vides. Rien d'autre ne bouge. */
async function sansLieu(f) {
  const l = []; let ou = 0; for (let k = 0; ou + 8 <= f.size && k < 5000; k++) { const e = await vue(f, ou, 16); let n = e.getUint32(0); const t = nomDe(e, 4); if (!k && t !== 'ftyp') return f; if (n === 1) n = Number(e.getBigUint64(8)); else if (n === 0) n = f.size - ou; if (n < 8 || ou + n > f.size) break;
    if (['moov', 'udta', 'meta', 'uuid'].includes(t) && n < 40 * MO) { const v = await vue(f, ou, n), vider = (a, b) => { for (const x of boites(v, a, b)) { if (['udta', 'meta', 'uuid'].includes(x.t)) { const p = x.a - (v.getUint32(x.a - 8) === x.b - x.a + 8 ? 4 : 12); lettres('free').forEach((c, i) => v.setUint8(p + i, c)); new Uint8Array(v.buffer).fill(0, x.a, x.b); } else if (['moov', 'trak'].includes(x.t)) vider(x.a, x.b); } }; vider(0, n); l.push(v.buffer); } else l.push(f.slice(ou, ou + n)); ou += n; }
  if (ou < f.size) l.push(f.slice(ou)); return new Blob(l, { type: f.type });
}
/** Une image de la vidéo, sa taille et sa durée, par le lecteur du navigateur. */
async function apercu(blob, poser) {
  const v = document.createElement('video'), adresse = URL.createObjectURL(blob); v.muted = true; v.playsInline = true; v.preload = 'auto'; const evenement = (n) => new Promise((ok, non) => { const t = setTimeout(() => non(new Error('illisible')), 15000); v.addEventListener(n, () => { clearTimeout(t); ok(); }, { once: true }); v.addEventListener('error', () => { clearTimeout(t); non(new Error('illisible')); }, { once: true }); });
  try { let e = evenement('loadeddata'); v.src = adresse; await e; if (!v.videoWidth) throw new Error('illisible'); if (v.duration === Infinity) { e = evenement('durationchange'); v.currentTime = 1e7; await e.catch(() => {}); } const d = Number.isFinite(v.duration) ? v.duration : 0; e = evenement('seeked'); v.currentTime = Math.min(1, d / 4); await e.catch(() => {}); if (poser) { const c = toile(v.videoWidth, v.videoHeight); c.getContext('2d').drawImage(v, 0, 0); poser(c); } return { l: v.videoWidth, h: v.videoHeight, duree: d }; }
  finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(adresse); }
}

export async function preparerVideo(f, avance = () => {}, arrete = () => false) {
  if (!f.size) throw clair(`« ${f.name} » est vide.`); const arret = () => { if (arrete()) throw Object.assign(new Error('arrêt'), { arret: true }); }, trop = (s) => { if (s > MINUTES * 60 + 5) throw clair(`Cette vidéo dure ${Math.round(s / 60)} minutes : ${MINUTES} au plus.`); };
  let petite = null; const poser = (c) => { const k = Math.min(1, 480 / Math.max(c.width, c.height)); petite = toile(Math.max(1, Math.round(c.width * k)), Math.max(1, Math.round(c.height * k))); petite.getContext('2d').drawImage(c, 0, 0, petite.width, petite.height); };
  let x = null, o = null; try { x = await ouvrir(f); } catch (e) { /* table illisible : le navigateur essaiera */ } if (x) trop(x.video.duree);
  if (x?.video.codec) {
    const v = x.video, legere = v.codec.startsWith('avc1') && Math.max(v.l, v.h) <= 1280 && f.size <= MAX && f.size * 8 / v.duree <= 1.25e6;
    try { if (legere) { o = await recopier(f, x, arret); await apercu(o.corps, poser); } } catch (e) { if (e.arret) throw e; o = petite = null; }
    try { if (!o && window.VideoEncoder && window.VideoDecoder) o = await reduire(f, x, avance, arret, poser); } catch (e) { if (e.arret) throw e; o = petite = null; }
  }
  if (!o && x?.video.codec && f.size <= MAX) try { o = await recopier(f, x, arret); await apercu(o.corps, poser); } catch (e) { if (e.arret) throw e; o = petite = null; }      // navigateur sans compression : recopiée sans ses données cachées
  if (!o) {                                    // autre format, ou navigateur sans compression : telle quelle si elle est assez légère
    if (f.size > MAX) throw clair(`Ce navigateur ne sait pas réduire « ${f.name} ». Envoyez-la en MP4 depuis Chrome, Edge ou Safari, ou choisissez une vidéo de 25 Mo au plus.`);
    try { const a = await apercu(f, poser); trop(a.duree); o = { corps: await sansLieu(f), ...a, tel: true }; } catch (e) { throw e.clair ? e : clair(`« ${f.name} » n’est pas une vidéo lisible par ce navigateur.`); }
  }
  arret(); if (o.corps.size > MAX) throw clair('Cette vidéo reste trop lourde une fois réduite : 25 Mo au plus. Choisissez un passage plus court.');
  const mini = petite && await vignette(petite), base = f.name.replace(/\.\w{1,5}$/, '') || 'video'; avance(1);
  return { genre: 'video', nom: o.tel ? f.name : `${base}.mp4`, corps: o.corps, taille: o.corps.size, avant: f.size, l: o.l, h: o.h, duree: Math.max(1, Math.round(o.duree * 1000)), mini: mini && mini.size <= 120000 ? mini : null, dessin: petite, muet: !!o.muet };
}
