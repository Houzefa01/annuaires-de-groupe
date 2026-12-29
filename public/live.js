// Lives : programme, direct et rediffusion. Ce fichier n'est chargé que lorsqu'on ouvre un live.
const SON = 1, IMAGE = 2, TEXTE = 3, NS = 'http://www.w3.org/2000/svg';
const CODECS = [['vp09', 'vp09.00.10.08'], ['vp8', 'vp8'], ['avc1', 'avc1.42E01E']];
const peutVoir = () => 'VideoDecoder' in window && 'AudioDecoder' in window && 'WebSocket' in window, peutFilmer = () => peutVoir() && 'AudioEncoder' in window && 'VideoEncoder' in window && 'AudioWorkletNode' in window && !!navigator.mediaDevices?.getUserMedia;
const minutes = (ms) => { const n = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(n / 3600), m = Math.floor(n / 60) % 60, s = String(n % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`; };

// ==================================================================== réception : une personne, son et image
/** Ce qui change quand la taille de l'image change, lu dans une image clé : largeur et hauteur (VP9, VP8) ou fiche de l'image (H.264). */
function gabarit(codec, o) {
  if (codec.startsWith('vp09')) return o[1] === 0x49 && o[2] === 0x83 && o[3] === 0x42 ? `${o[4] & 15},${o[5]},${o[6]},${o[7]},${o[8] >> 4}` : '';
  if (codec.startsWith('vp8')) return o[3] === 0x9d && o[4] === 1 ? `${o[6]},${o[7]},${o[8]},${o[9]}` : '';
  for (let k = 0; k + 4 < Math.min(o.length, 400); k++) if (!o[k] && !o[k + 1] && o[k + 2] === 1 && (o[k + 3] & 31) === 7) { let f = k + 4; while (f < o.length && f < k + 80 && (o[f] || o[f + 1] || o[f + 2] > 1)) f++; return o.subarray(k + 4, f).join(); }
  return '';
}
class Voie {
  constructor(ctx, toile, demanderCle) { Object.assign(this, { ctx, toile, demanderCle, images: [], decal: null, avance: .16, fin: 0, coupes: 0, direct: true, min: Infinity, depuis: 0, trop: 0, niveau: 0, dernierSon: 0, codec: null, vue: 0 }); this.gain = ctx.createGain(); this.gain.connect(ctx.destination); }
  regler(x) {
    this.x = x; if (!x?.video) { this.viderImages(); this.oterImage(); } else if (x.codec !== this.codec || !this.vd) { this.oterImage(); this.codec = x.codec; this.poserImage(); }
    if (x && !this.ad) { this.ad = new AudioDecoder({ output: (a) => this.jouer(a), error: () => { this.ad = null; } }); this.ad.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1 }); }
  }
  poserImage() {
    const vd = this.vd = new VideoDecoder({ output: (i) => { if (this.vd !== vd) { i.close(); return; } this.images.push(i); if (this.images.length > (this.direct ? 24 : 60)) this.images.shift().close(); }, error: () => { if (this.vd === vd) { this.vd = null; if (this.x?.video) { this.poserImage(); this.demanderCle?.(); } } } });
    this.attendCle = true; this.gabarit = ''; try { vd.configure({ codec: this.codec, optimizeForLatency: true }); } catch (e) { this.vd = null; }
  }
  oterImage() { const v = this.vd; this.vd = null; this.codec = null; if (v && v.state !== 'closed') v.close(); this.toile.classList.remove('la'); }
  viderImages() { this.images.forEach((i) => i.close()); this.images = []; }
  paquet(genre, cle, t, corps) {
    if (genre === SON) { if (!this.ad) this.regler(this.x || {}); if (this.ad?.state === 'configured') this.ad.decode(new EncodedAudioChunk({ type: 'key', timestamp: t * 1000, data: corps })); return; }
    if (!this.vd) return; if (this.direct && this.vd.decodeQueueSize > 14) { this.attendCle = true; this.coupes++; this.demanderCle?.(); return; }                      // appareil trop lent : on repart sur l'image clé suivante
    if (this.attendCle) { if (!cle) return; this.attendCle = false; } if (this.direct && this.ctx.currentTime - this.dernierSon > 1) this.caler(t, false);
    if (cle) { const g = gabarit(this.codec, corps); if (g && this.gabarit && g !== this.gabarit) try { this.vd.configure({ codec: this.codec, optimizeForLatency: true }); } catch (e) { this.demanderCle?.(); return; } if (g) this.gabarit = g; }      // Safari garde l'ancienne taille si on ne le lui dit pas
    try { this.vd.decode(new EncodedVideoChunk({ type: cle ? 'key' : 'delta', timestamp: t * 1000, data: corps })); } catch (e) { this.attendCle = true; this.demanderCle?.(); }
  }
  /** Place un instant du live sur l'horloge du son. La réserve grandit après une coupure et fond quand la connexion est régulière. */
  caler(t, son) {
    const n = this.ctx.currentTime, s = t / 1000; if (this.decal === null) this.decal = n + this.avance - s; if (!this.direct) return s + this.decal; const marge = s + this.decal - n;
    if (marge < .012) { this.decal += .072 - marge; if (son) this.coupes++; this.min = Infinity; this.depuis = n; this.trop = 0; } else this.min = Math.min(this.min, marge);
    const age = n - this.depuis; if (this.min > .7 && age > 1.5) { this.decal -= this.min - .2; this.min = Infinity; this.depuis = n; } else if (age > 4) { this.trop = this.min > .26 && this.min < 9 ? Math.min(.4, this.min - .14) : 0; this.min = Infinity; this.depuis = n; }
    return s + this.decal;
  }
  jouer(a) {
    const n = a.numberOfFrames, d = new Float32Array(n); try { a.copyTo(d, { planeIndex: 0, format: 'f32-planar' }); } catch (e) { a.close(); return; } const t = a.timestamp / 1000, f = a.sampleRate; a.close(); if (this.ctx.state !== 'running' && this.direct) return;
    let x = 0; for (let i = 0; i < n; i += 4) x += d[i] * d[i]; this.niveau = Math.sqrt(x * 4 / n); if (this.trop && this.niveau < .006) { this.decal -= this.trop; this.trop = 0; }                     // on rattrape pendant un silence : rien ne s'entend
    let q = this.caler(t, true); this.dernierSon = this.ctx.currentTime; if (q < this.fin - .012) return; if (q < this.fin + .012) q = this.fin; if (q < this.ctx.currentTime) return;
    const b = this.ctx.createBuffer(1, n, f), s = this.ctx.createBufferSource(); b.copyToChannel(d, 0); s.buffer = b; s.connect(this.gain); s.start(q); this.fin = q + n / f; (this.sons ||= new Set()).add(s); s.onended = () => this.sons.delete(s);
  }
  dessiner() {
    if (this.decal === null || !this.images.length) return; const la = this.ctx.currentTime - (this.ctx.outputLatency || 0) - this.decal; let v = null; while (this.images.length && this.images[0].timestamp / 1e6 <= la) { v?.close(); v = this.images.shift(); }
    if (!v) return; const c = this.toile; if (c.width !== v.displayWidth || c.height !== v.displayHeight) { c.width = v.displayWidth; c.height = v.displayHeight; } (this.pinceau ||= c.getContext('2d', { alpha: false })).drawImage(v, 0, 0, c.width, c.height); this.vue = v.timestamp / 1000; v.close(); c.classList.add('la');
  }
  remettre() { this.viderImages(); this.sons?.forEach((s) => { try { s.stop(); } catch (e) { /* pas commencé */ } }); this.sons?.clear(); this.fin = 0; this.decal = null; this.trop = 0; this.min = Infinity; this.dernierSon = 0; if (this.ad?.state === 'configured') { this.ad.reset(); this.ad.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1 }); } if (this.vd) { const x = this.x, v = this.vd; this.vd = null; if (v.state !== 'closed') v.close(); if (x?.video) this.poserImage(); } }
  fermer() { this.remettre(); this.oterImage(); if (this.ad && this.ad.state !== 'closed') this.ad.close(); this.ad = null; this.gain.disconnect(); }
}

// ==================================================================== envoi : micro et caméra compressés ici
const LEGERE = { cote: 320, ips: 10, debit: 90000 }, PALIERS = [null, { cote: 480, ips: 12, debit: 150000 }, { cote: 640, ips: 15, debit: 250000 }, { cote: 640, ips: 20, debit: 400000 }];
const LEGERE_E = { cote: 854, ips: 3, debit: 110000 }, PALIERS_E = [null, { cote: 960, ips: 4, debit: 200000 }, { cote: 1280, ips: 6, debit: 320000 }, { cote: 1600, ips: 8, debit: 500000 }];      // écran partagé : moins d'images, plus de détail
class Emetteur {
  constructor(version, dire) { Object.assign(this, { version, dire, envoyer: null, origine: performance.now(), son: false, video: false, face: 'user', palier: matchMedia('(pointer:coarse)').matches ? 2 : 3, veut: [false, false], codecs: CODECS.map((c) => c[0]), enc: [null, null], cle: [true, true], dernier: [0, 0], niveau: 0, saute: 0, faits: 0, patience: 15000, change: 0, lourd: 0, dernierTs: 0, fond: 300 }); }
  ts() { return Math.round(performance.now() - this.origine); }
  async micro(oui) {
    if (!oui) { this.son = false; this.pisteSon?.stop(); this.pisteSon = null; this.noeud?.disconnect(); this.entree?.disconnect(); this.noeud = this.entree = null; if (this.ae && this.ae.state !== 'closed') this.ae.close(); this.ae = null; this.niveau = 0; return; }
    const f = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); this.pisteSon = f.getAudioTracks()[0];
    if (!this.ctx || this.ctx.state === 'closed') { try { this.ctx = new AudioContext({ sampleRate: 48000 }); this.entree = this.ctx.createMediaStreamSource(f); } catch (e) { this.ctx?.close(); this.ctx = new AudioContext(); } await this.ctx.audioWorklet.addModule(`/live-son.js${this.version}`); } await this.ctx.resume();
    this.entree ||= this.ctx.createMediaStreamSource(f); this.noeud = new AudioWorkletNode(this.ctx, 'prise-de-son', { numberOfOutputs: 0 }); this.entree.connect(this.noeud); const taux = this.ctx.sampleRate; let debut = null, vus = 0;
    const ae = this.ae = new AudioEncoder({ output: (c) => { if (!this.son || !this.envoyer || c.byteLength < 3) return; const o = new Uint8Array(c.byteLength); c.copyTo(o); this.poster(SON, 0, false, Math.round(c.timestamp / 1000), o); }, error: () => this.dire('micro') });
    const o = { codec: 'opus', sampleRate: taux, numberOfChannels: 1, bitrate: 24000 }, fin = { ...o, opus: { frameDuration: 60000, usedtx: true, application: 'voip', signal: 'voice' } }; let bon = false; try { bon = (await AudioEncoder.isConfigSupported(fin)).supported; } catch (e) { /* réglages fins inconnus */ } ae.configure(bon ? fin : o);       // silence : presque rien n'est envoyé
    this.noeud.port.onmessage = ({ data }) => {
      let x = 0; for (let i = 0; i < data.length; i += 4) x += data[i] * data[i]; this.niveau = Math.sqrt(x * 4 / data.length); if (!this.son || this.ae !== ae) { debut = null; return; }
      const la = this.ts(); if (debut === null || Math.abs(debut + vus / taux * 1000 - la) > 150) { debut = la; vus = 0; } const t = debut + vus / taux * 1000; vus += data.length; const a = new AudioData({ format: 'f32-planar', sampleRate: taux, numberOfFrames: data.length, numberOfChannels: 1, timestamp: Math.round(t * 1000), data }); ae.encode(a); a.close();
    }; this.son = true;
  }
  async camera(oui) {
    clearInterval(this.tic); if (!oui) { this.video = false; this.ecran = false; this.oterVive(); this.pisteVideo?.stop(); this.pisteVideo = null; this.apercu.srcObject = null; this.enc.forEach((e) => e && e.state !== 'closed' && e.close()); this.enc = [null, null]; return; }
    const f = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 20, max: 30 }, facingMode: this.face } }); this.ecran = false; await this.brancher(f); this.apercu.classList.toggle('miroir', this.face === 'user' && this.pisteVideo.getSettings().facingMode !== 'environment');
  }
  /** L'écran remplace la caméra : une seule image par personne. « Arrêter le partage » du navigateur ramène la caméra si elle était ouverte. */
  async partager(oui) {
    if (!oui) { const c = this.avantEcran; await this.camera(false); if (c) await this.camera(true); return; }
    const f = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 8, max: 15 } }, audio: false }); this.avantEcran = this.video && !this.ecran; clearInterval(this.tic); const p = f.getVideoTracks()[0]; p.contentHint = 'detail'; p.addEventListener('ended', () => { if (this.pisteVideo === p) this.dire('fin-ecran'); }); this.ecran = true; this.apercu.classList.remove('miroir'); await this.brancher(f);
  }
  oterVive() { this.lecteur?.cancel().catch(() => {}); this.lecteur = null; this.vive?.close(); this.vive = null; }
  async brancher(f) {
    this.oterVive(); this.pisteVideo?.stop(); const p = this.pisteVideo = f.getVideoTracks()[0], v = this.apercu; v.srcObject = f; v.muted = true; await v.play().catch(() => {});
    if (!v.videoWidth) await new Promise((ok) => { v.addEventListener('loadedmetadata', ok, { once: true }); setTimeout(ok, 3000); }); await this.choisir(); this.video = true; this.cle = [true, true]; this.dernier = [0, 0];
    if ('MediaStreamTrackProcessor' in window && matchMedia('(pointer:fine)').matches) {                          // images prises à la source : le partage continue quand on passe sur une autre fenêtre
      const l = this.lecteur = new MediaStreamTrackProcessor({ track: p }).readable.getReader(); (async () => { for (;;) { const { value, done } = await l.read(); if (done) return; if (this.lecteur !== l) { value.close(); return; } this.vive?.close(); this.vive = value; this.filmer(); } })().catch(() => {}); return;
    }
    let vue = performance.now(), figee = 0, vues = 0; const suite = () => { if (this.pisteVideo !== p) return; vue = performance.now(); figee = 0; vues++; this.filmer(); if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(suite); else requestAnimationFrame(suite); }; suite();
    // Safari peut figer l'aperçu branché avant d'être affiché : relire sa place le réveille, sinon on le rebranche (le direct partirait sans image)
    this.tic = setInterval(() => { if (document.hidden) this.filmer(); else if (performance.now() - vue > (vues < 3 ? 400 : 1000)) { v.getBoundingClientRect(); if (!this.ecran && ++figee % 4 === 2 && p.readyState === 'live') v.srcObject = f; if (v.paused || figee) v.play().catch(() => {}); if (!this.ecran) this.filmer(); } }, 500);          // un écran immobile, lui, n'envoie rien
  }
  demanderCle(c) { this.cle[c] = true; if (this.ecran) { this.dernier[c] = 0; this.filmer(); } }                     // un écran immobile n'envoie rien : on refait l'image en cours
  async choisir() { for (const [n, c] of CODECS) { if (!this.codecs.includes(n) || (this.lourd > 1 && n === 'vp09')) continue; try { if ((await VideoEncoder.isConfigSupported(this.reglage(c, LEGERE, 320, 240))).supported) { this.codec = c; return; } } catch (e) { /* suivant */ } } this.codec = 'vp8'; }
  reglage(codec, r, l, h) { return { codec, width: l, height: h, bitrate: r.debit, framerate: r.ips, latencyMode: 'realtime', bitrateMode: 'variable', ...(this.ecran ? { contentHint: 'detail' } : {}), ...(codec.startsWith('avc1') ? { avc: { format: 'annexb' } } : {}) }; }
  tailles(r) { const l = this.vive?.displayWidth || this.apercu.videoWidth, h = this.vive?.displayHeight || this.apercu.videoHeight, k = Math.min(1, r.cote / Math.max(l, h)); return [Math.max(16, Math.round(l * k / 2) * 2), Math.max(16, Math.round(h * k / 2) * 2)]; }
  filmer() {
    const n = performance.now(), v = this.vive || this.apercu; if (!this.video || !this.envoyer || !(this.vive || v.videoWidth) || this.pause) return; const nette = (this.ecran ? PALIERS_E : PALIERS)[this.palier], legere = this.ecran ? LEGERE_E : LEGERE; let source = v;
    for (const c of [1, 0]) {
      const r = c ? nette : legere; if (!r || !(c ? this.veut[1] : this.veut[0] || (!nette && this.veut[1]))) continue; if (n - this.dernier[c] < 1000 / r.ips - 8) continue; const e = this.enc[c]; if (e?.encodeQueueSize > 2 || this.retenu() > 150000) { this.saute++; continue; } this.dernier[c] = n; this.faits++;
      const [l, h] = this.tailles(r), t = (this.toiles ||= [document.createElement('canvas'), document.createElement('canvas')])[c]; if (t.width !== l || t.height !== h) { t.width = l; t.height = h; } const d = t.getContext('2d', { alpha: false }); d.imageSmoothingQuality = this.ecran ? 'high' : 'medium'; d.drawImage(source, 0, 0, l, h); source = t;
      const marque = `${this.codec}/${l}/${h}/${r.debit}`; let enc = e; if (!enc || enc.state === 'closed') { enc = this.enc[c] = new VideoEncoder({ output: (x) => { const o = new Uint8Array(x.byteLength); x.copyTo(o); if (this.video && this.enc[c] === enc) this.poster(IMAGE, c, x.type === 'key', Math.round(x.timestamp / 1000), o); }, error: () => { if (this.enc[c] === enc) this.enc[c] = null; this.cle[c] = true; } }); enc.marque = null; }
      if (enc.marque !== marque) { try { enc.configure(this.reglage(this.codec, r, l, h)); } catch (x) { this.enc[c] = null; continue; } enc.marque = marque; this.cle[c] = true; } const i = new VideoFrame(t, { timestamp: this.ts() * 1000 }); try { enc.encode(i, { keyFrame: this.cle[c] }); this.cle[c] = false; } catch (x) { this.enc[c] = null; this.cle[c] = true; } i.close();
    }
  }
  poster(genre, c, cle, ts, corps) { const p = new Uint8Array(6 + corps.length); p[0] = genre; p[1] = c | (cle ? 128 : 0); new DataView(p.buffer).setUint32(2, ts); p.set(corps, 6); this.dernierTs = ts; this.envoyer?.(p); }
  /** Une fois par seconde : l'envoi suit-il ? Sinon image plus légère, puis son seul. */
  surveiller(recu) {
    const n = performance.now(), retard = Math.max(0, this.dernierTs - recu); this.fond = Math.min(this.fond + 5, retard); const bouche = this.retenu() > 40000 || retard > this.fond + 1200, lent = this.saute > this.faits * .35 && this.saute > 5; this.saute = this.faits = 0; if (!this.video) return;
    if ((bouche || lent) && n - this.change > 2500) { if (n - this.monte < 30000) this.patience = Math.min(120000, this.patience * 2); this.change = n; if (lent && ++this.lourd === 2) this.choisir().then(() => this.dire('etat')); if (this.palier > 0) { this.palier--; if (!this.palier) this.dire('etat'); } else if (!this.pause && bouche) { this.pause = true; this.dire('etat'); } }
    else if (!bouche && !lent && n - this.change > this.patience) { if (this.pause) { this.pause = false; this.cle = [true, true]; this.monte = this.change = n; this.dire('etat'); } else if (this.palier < 3) { this.palier++; this.monte = this.change = n; if (this.palier === 1) this.dire('etat'); } }
  }
  retenu() { return this.occupation?.() || 0; }
  decrire() { const [l, h] = this.video ? this.tailles((this.ecran ? PALIERS_E : PALIERS)[this.palier] || (this.ecran ? LEGERE_E : LEGERE)) : [0, 0]; return { t: 'publie', son: this.son, video: this.video && !this.pause, ecran: this.ecran, nette: this.palier > 0, codec: this.codec, l, h }; }
  fermer() { this.envoyer = null; this.micro(false); this.camera(false); this.ctx?.close().catch(() => {}); this.ctx = null; }
}
const refusDe = (e, quoi) => (e.name === 'NotAllowedError' ? `${quoi === 'micro' ? 'Le micro est bloqué. Autorisez-le' : 'La caméra est bloquée. Autorisez-la'} pour ce site dans les réglages du navigateur.` : e.name === 'NotFoundError' ? `${quoi === 'micro' ? 'Aucun micro' : 'Aucune caméra'} sur cet appareil.` : `${quoi === 'micro' ? 'Le micro ne répond pas. Il' : 'La caméra ne répond pas. Elle'} est peut-être utilisé${quoi === 'micro' ? '' : 'e'} par une autre application.`);

// ==================================================================== tableau : seulement des traits, redessinés à la taille de chaque écran
const ENCRES = ['#2a241f', '#b03636', '#1f6391', '#4f7a1f'], NOMS_ENCRE = ['Noir', 'Rouge', 'Bleu', 'Vert'], L = 1600, H = 900;
class Tableau {
  constructor(toile, envoyer) { Object.assign(this, { toile, envoyer, traits: new Map(), pages: new Map(), f: null, o: false, encre: 0, gros: 0, outil: 'stylo', ecrit: false, suite: Date.now() * 10, mes: [] }); this.d = toile.getContext('2d'); new ResizeObserver(() => this.redessiner()).observe(toile); this.ecouter(); }
  recevoir(o, doux) {
    if (o.t === 'tableau') this.o = o.o; else if (o.t === 'fond') { this.f = o.f; this.mes = []; this.surFond?.(); } else if (o.t === 'vider') { for (const [i, x] of this.traits) if ((x.f || '') === (o.f || '')) this.traits.delete(i); this.mes = []; } else if (o.t === 'oter') o.ids.forEach((i) => this.traits.delete(i)); else if (o.t === 'mots') this.traits.set(o.i, o);
    else { const v = this.traits.get(o.i); if (v?.p) { const de = v.p.length; v.p.push(...o.p); if (!doux) this.tracer(v, de); return; } const n = { i: o.i, c: o.c, l: o.l, p: [...o.p], f: o.f }; this.traits.set(o.i, n); if (!doux) this.tracer(n, 0); return; } if (!doux) this.redessiner();
  }
  /** La feuille montrée : le tableau blanc, ou une page de document. Chacune garde ses traits. */
  get cle() { return this.f ? `${this.f.d}.${this.f.p}` : ''; }
  page() {
    const f = this.f, u = this.adresse(f.d, f.k); let i = this.pages.get(u); if (!i) { i = new Image(); i.decoding = 'async'; i.addEventListener('load', () => this.redessiner()); i.addEventListener('error', () => { setTimeout(() => { if (this.pages.get(u) === i) { this.pages.delete(u); if (this.f && this.adresse(this.f.d, this.f.k) === u) this.redessiner(); } }, 2500); }); i.src = u; this.pages.set(u, i); if (this.pages.size > 10) this.pages.delete(this.pages.keys().next().value); } return i;
  }
  poserPage(l, h) {
    const f = this.f, d = this.d, haut = f.m === null ? f.h : f.h * .52, y0 = f.m ? f.h * .48 : 0, e = Math.min(l / f.l, h / haut), x = (l - f.l * e) / 2, y = (h - haut * e) / 2, i = this.page(); d.fillStyle = '#ddd5ca'; d.fillRect(0, 0, l, h); d.fillStyle = '#fff'; d.fillRect(x, y, f.l * e, haut * e);
    if (i.complete && i.naturalWidth) { const r = i.naturalWidth / f.l; d.imageSmoothingQuality = 'high'; d.drawImage(i, 0, y0 * r, i.naturalWidth, haut * r, x, y, f.l * e, haut * e); }
  }
  poser(l, o, f = null) { this.o = o; this.f = f; this.traits = new Map(l.map((x) => [x.i, x])); this.redessiner(); }
  redessiner() { const t = this.toile, l = Math.round(t.clientWidth * Math.min(2, devicePixelRatio)); if (!l) return; const h = Math.round(l * H / L); if (t.width !== l || t.height !== h) { t.width = l; t.height = h; } this.k = l / L; this.d.fillStyle = '#fdfbf8'; this.d.fillRect(0, 0, l, h); if (this.f) this.poserPage(l, h); for (const x of this.traits.values()) this.tracer(x, 0); }
  tracer(x, de) {
    const d = this.d, k = this.k; if (!k || (x.f || '') !== this.cle) return; d.strokeStyle = d.fillStyle = ENCRES[x.c]; if (x.s) { d.font = `600 ${(x.l ? 64 : 40) * k}px "Google Sans Flex",sans-serif`; d.textBaseline = 'middle'; d.fillText(x.s, x.x * k, x.y * k); return; }
    const p = x.p, i0 = Math.max(0, de - 4); d.lineWidth = Math.max(1.2, (x.l ? 13 : 5) * k); d.lineCap = d.lineJoin = 'round'; d.beginPath(); if (p.length === 2) { d.arc(p[0] * k, p[1] * k, d.lineWidth / 2, 0, 7); d.fill(); return; }
    d.moveTo(p[i0] * k, p[i0 + 1] * k); for (let i = i0 + 2; i < p.length - 2; i += 2) d.quadraticCurveTo(p[i] * k, p[i + 1] * k, (p[i] + p[i + 2]) / 2 * k, (p[i + 1] + p[i + 3]) / 2 * k); d.lineTo(p.at(-2) * k, p.at(-1) * k); d.stroke();
  }
  toucher(x, y) {                                                             // gomme : ôte les traits entiers qu'elle touche
    const r = 20, ids = []; for (const t of this.traits.values()) { if ((t.f || '') !== this.cle || (!this.tout && !this.mes.includes(t.i))) continue; let la = false; if (t.s) { const g = t.l ? 64 : 40; la = x > t.x - r && x < t.x + t.s.length * g * .56 + r && Math.abs(y - t.y) < g / 2 + r; } else for (let i = 0; i < t.p.length && !la; i += 2) { const ax = t.p[i], ay = t.p[i + 1], bx = t.p[i + 2] ?? ax, by = t.p[i + 3] ?? ay, dx = bx - ax, dy = by - ay, u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))); la = Math.hypot(ax + u * dx - x, ay + u * dy - y) < r; } if (la) ids.push(t.i); }
    if (ids.length) { this.recevoir({ t: 'oter', ids }); this.envoyer({ t: 'oter', ids }); }
  }
  annuler() { let i; do i = this.mes.pop(); while (i && !this.traits.has(i)); if (i) { this.recevoir({ t: 'oter', ids: [i] }); this.envoyer({ t: 'oter', ids: [i] }); } }
  mots(s, x, y) { const n = ++this.suite, o = { t: 'mots', n, c: this.encre, l: this.gros, x, y, s }; this.recevoir({ ...o, i: `${this.moi}.${n}`, f: this.cle }); this.mes.push(`${this.moi}.${n}`); this.envoyer(o); }
  ecouter() {
    const t = this.toile, ou = (e) => { const r = t.getBoundingClientRect(); return [Math.max(0, Math.min(L, Math.round((e.clientX - r.left) / r.width * L))), Math.max(0, Math.min(H, Math.round((e.clientY - r.top) / r.height * H)))]; }; let en = null, tic = 0;
    const partir = () => { clearTimeout(tic); tic = 0; if (en?.a?.length) { this.envoyer({ t: 'trait', n: en.n, c: en.c, l: en.l, p: en.a }); en.a = []; } };
    const ajouter = (p) => { const [ax, ay] = en.fin || [-99, -99]; if (en.fin && Math.hypot(p[0] - ax, p[1] - ay) < 4) return; en.fin = p; en.a.push(...p); this.recevoir({ t: 'trait', i: en.i, c: en.c, l: en.l, p, f: this.cle }); if (en.a.length >= 300) partir(); else tic ||= setTimeout(partir, 60); };
    t.addEventListener('pointerdown', (e) => {
      if (!this.ecrit || e.button || en) return; e.preventDefault(); const p = ou(e); if (this.outil === 'mots') { this.demanderMots?.(p, e); return; } t.setPointerCapture(e.pointerId); if (this.outil === 'gomme') { en = { gomme: true, id: e.pointerId }; this.toucher(...p); return; }
      const n = ++this.suite, i = `${this.moi}.${n}`; en = { id: e.pointerId, n, i, c: this.encre, l: this.gros, a: [], fin: null }; this.mes.push(i); ajouter(p);
    });
    t.addEventListener('pointermove', (e) => { if (!en || e.pointerId !== en.id) return; for (const x of (e.getCoalescedEvents?.() || []).concat(e)) if (en.gomme) this.toucher(...ou(x)); else ajouter(ou(x)); });
    for (const n of ['pointerup', 'pointercancel']) t.addEventListener(n, (e) => { if (!en || e.pointerId !== en.id) return; partir(); en = null; });
  }
}

const DESSINS = {
  'l-qualite': 'M4 7h9M17.500 7H20M4 17h3M11.500 17H20M15.250 4.750v4.500M9.250 14.750v4.500', 'l-avant': 'M14.500 5.500 8 12l6.500 6.500', 'l-apres': 'M9.500 5.500 16 12l-6.500 6.500', 'l-feuille': 'M4.500 5h15v11h-15ZM12 16v4M8.500 20h7', 'l-sondage': 'M4 20.500h16M6.500 17v-5M12 17V5M17.500 17V9', 'l-main': 'M7 11.500V6a1.500 1.500 0 0 1 3 0v4.500M10 10V4.500a1.500 1.500 0 0 1 3 0V10M13 10.200V5.500a1.500 1.500 0 0 1 3 0V12M16 11V8a1.500 1.500 0 0 1 3 0v6a7 7 0 0 1-7 7c-3 0-4.600-1.300-6-3.600l-2.400-4a1.500 1.500 0 0 1 2.500-1.600L7 13.500',
  'l-camera': 'M4.500 6.500h9a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM15.500 10.800l6-3.300v9l-6-3.300', 'l-camera-non': 'M4.500 6.500h9a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM15.500 10.800l6-3.300v9l-6-3.300M3 3l18 18',
  'l-micro-non': 'M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3ZM5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3M3.500 3.500l17 17', 'l-retourner': 'M4 9a8 8 0 0 1 14-3l2 2M20 3.500V8h-4.500M20 15a8 8 0 0 1-14 3l-2-2M4 20.500V16h4.500', 'l-fin': 'M7 7h10v10H7Z', 'l-ecran': 'M4.500 4.500h15a1.500 1.500 0 0 1 1.500 1.500v9a1.500 1.500 0 0 1-1.500 1.500h-15A1.500 1.500 0 0 1 3 15V6a1.500 1.500 0 0 1 1.500-1.500ZM8.500 20h7M12 13.500V8M9.500 10.200 12 7.700l2.500 2.500',
  'l-tableau': 'M3.500 4.500h17v11h-17ZM12 15.500v2M7.500 21l2-3.500M16.500 21l-2-3.500M7 11.500l2.800-3.200 2.400 2.200 4-3.500', 'l-gomme': 'M8.500 19.500 3.800 14.800a1.500 1.500 0 0 1 0-2.100l8.400-8.400a1.500 1.500 0 0 1 2.100 0l5.400 5.400a1.500 1.500 0 0 1 0 2.100l-7.700 7.700ZM8.500 8l7.500 7.500M8.500 19.500H20', 'l-annuler': 'M8.500 5 4 9.500 8.500 14M4 9.500h10a5.500 5.500 0 0 1 0 11h-3', 'l-mots': 'M5 7V5h14v2M12 5v14M9.500 19h5', 'l-vider': 'M4 6.500h16M9 6.500V4.500h6v2M6 6.500l1 13h10l1-13M10 10.500v5.500M14 10.500v5.500',
  'l-grand': 'M14 4.500h5.500V10M10 19.500H4.500V14M19.500 4.500 13.500 10.500M4.500 19.500l6-6', 'l-petit': 'M19.500 10H14V4.500M4.500 14H10v5.500M14 10l6-6M10 14l-6 6', 'l-epais': 'M4 8h16M4 16h16',
};

// ==================================================================== interface
export default function lives({ el, bouton, pictogramme, demander, tenter, annoncer, confirmer, pastille, parFiche, etat, G, enGestion, envoi, montrerErreurs, heure, jourLong, recevoirLives, faireSilence, montrerPiece, preparerPhoto, envoyerPiece, poids, version }) {
  const jeu = document.querySelector('.jeu'); for (const [id, d] of Object.entries(DESSINS)) { const s = document.createElementNS(NS, 'symbol'), p = document.createElementNS(NS, 'path'); s.id = id; s.setAttribute('viewBox', '0 0 24 24'); p.setAttribute('d', d); s.append(p); jeu.append(s); }
  const nomDe = (f, sinon = 'Ancien membre') => { const c = parFiche(f); return c ? `${c.prenom.split(' ')[0]} ${c.nom}` : sinon; }, prenomDe = (f) => parFiche(f)?.prenom.split(' ')[0] || 'Quelqu’un', gere = () => !!(etat().admin || etat().nomme);
  function quand(t) { const j = (x) => new Date(x).toDateString(), n = Date.now(); return `${j(t) === j(n) ? 'aujourd’hui' : j(t) === j(n + 864e5) ? 'demain' : j(t) === j(n - 864e5) ? 'hier' : `le ${jourLong.format(t)}`} à ${heure.format(t)}`; }
  const maj = (t) => t.replace(/^./, (x) => x.toUpperCase());

  // ---- programme -----------------------------------------------------------------------------------
  const liste = el('ul', { class: 'programme' }), vide = el('p', { class: 'vide-live' }), titre = el('input', { type: 'text', id: 'li-titre', maxlength: 80, autocomplete: 'off', 'data-cle': 'titre', 'aria-describedby': 'li-titre-e' }), jour = el('input', { type: 'date', id: 'li-jour', 'aria-label': 'Date' }), moment = el('input', { type: 'time', id: 'li-heure', 'aria-label': 'Heure' });
  const tot = el('input', { type: 'radio', name: 'li-quand', id: 'li-tot', checked: true }), tard = el('input', { type: 'radio', name: 'li-quand', id: 'li-tard' }), date = el('div', { class: 'li-date', hidden: true }, jour, moment), valider = el('button', { class: 'principal', type: 'submit' }), aide = el('p', { class: 'aide' }), choixTot = el('span', {});
  const form = el('form', { class: 'li-form', novalidate: true, hidden: true }, el('div', { class: 'champ' }, el('label', { for: 'li-titre' }, 'Sujet du live'), el('div', { class: 'valeur' }, el('div', { class: 'saisie' }, titre), el('p', { class: 'erreur', id: 'li-titre-e' }))),
    el('fieldset', { class: 'champ' }, el('legend', {}, 'Quand ?'), el('div', { class: 'li-choix' }, el('label', {}, tot, choixTot), el('label', {}, tard, el('span', {}, 'À une date'))), date, el('p', { class: 'erreur', id: 'li-quand-e' })), aide, el('p', { class: 'erreur', 'data-general': true, role: 'alert' }), el('div', { class: 'actions bas' }, valider));
  const ouvrirForm = bouton('principal', '', () => montrerForm(true), 'i-plus'), fenetre = el('dialog', { class: 'fenetre', id: 'lives', 'aria-labelledby': 'lv-titre' }, el('div', { class: 'fenetre-tete' }, el('h2', { id: 'lv-titre' }, 'Lives'), el('button', { type: 'button', class: 'bouton', 'data-fermer': true }, 'Fermer')), liste, vide, form, el('div', { class: 'actions bas' }, ouvrirForm));
  fenetre.addEventListener('mousedown', (e) => { if (e.target === fenetre && form.hidden) fenetre.close(); }); document.body.append(fenetre);
  function montrerForm(oui) {
    form.hidden = !oui; ouvrirForm.parentElement.hidden = oui; if (!oui) return; form.reset(); montrerErreurs(form); form.querySelector('#li-quand-e').textContent = ''; const d = new Date(Date.now() + 3600000), z = (n) => String(n).padStart(2, '0'); jour.value = `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; moment.value = `${z(d.getHours())}:00`; jour.min = `${new Date().getFullYear()}-${z(new Date().getMonth() + 1)}-${z(new Date().getDate())}`; choisir();
    aide.textContent = gere() ? 'Tout le groupe est prévenu sur la page. Le live est enregistré, visible 24 heures, puis effacé.' : 'Un gestionnaire doit l’autoriser. Le live est enregistré, visible 24 heures, puis effacé.'; choixTot.textContent = gere() ? 'Maintenant' : 'Dès que possible'; titre.focus();
  }
  function choisir() { date.hidden = !tard.checked; valider.textContent = !gere() ? 'Envoyer la demande' : tard.checked ? 'Programmer' : 'Continuer'; } tot.addEventListener('change', choisir); tard.addEventListener('change', choisir);
  envoi(form, async () => {
    const e = form.querySelector('#li-quand-e'), t = tard.checked ? new Date(`${jour.value}T${moment.value}`).getTime() : null; e.textContent = ''; if (tard.checked && !Number.isFinite(t)) { e.textContent = 'Choisissez une date et une heure.'; jour.focus(); return; }
    try { const nom = titre.value.trim(), r = await demander('POST', `${G}/lives`, { titre: titre.value, quand: t }); recevoirLives(r.lives); montrerForm(false); if (gere() && t === null) { const x = r.lives.filter((y) => y.fiche === etat().moi && y.etat === 'prevu').at(-1); fenetre.close(); coulisses(x); } else annoncer(gere() ? `Live « ${nom} » programmé.` : 'Demande envoyée aux gestionnaires.'); }
    catch (x) { montrerErreurs(form, x); if (x.erreurs?.quand) { e.textContent = x.erreurs.quand; jour.focus(); } }
  });
  const agir = async (m, suite, dit) => { const r = await tenter(() => demander(m, `${G}/lives/${suite}`)); if (r) { recevoirLives(r.lives); if (dit) annoncer(dit); } return r; };
  function ligne(x) {
    const mien = x.fiche === etat().moi, qui = mien ? 'vous' : nomDe(x.fiche, x.qui), reste = Math.max(1, Math.round((x.efface - Date.now()) / 3600000)), b = [], quoi = { direct: 'En direct', demande: mien ? 'En attente d’accord' : 'À autoriser', refuse: 'Refusé', prevu: 'Prévu', fini: 'À revoir' }[x.etat];
    const detail = { direct: `par ${qui}, depuis ${heure.format(x.debut)}`, demande: `par ${qui}, ${x.prevu ? quand(x.prevu) : 'dès que possible'}`, refuse: 'Un gestionnaire a refusé cette demande.', prevu: `par ${qui}, ${x.prevu ? quand(x.prevu) : 'dès que possible'}`, fini: `par ${qui}, ${x.debut ? quand(x.debut) : ''}. ${x.film ? `${x.vues ? `${x.vues} ${x.vues > 1 ? 'vues' : 'vue'}. ` : ''}Effacé dans ${reste} h.` : 'Pas d’enregistrement.'}` }[x.etat];
    if (x.etat === 'direct') b.push(bouton('principal', mien ? 'Reprendre' : 'Regarder', () => { fenetre.close(); if (mien) coulisses(x); else regarder(x); }));
    if (x.etat === 'prevu' && mien) b.push(bouton('principal', 'Commencer', () => { fenetre.close(); coulisses(x); }));
    if (mien && ['prevu', 'demande', 'direct'].includes(x.etat)) b.push(bouton('bouton', x.documents?.length ? `Mes fichiers (${x.documents.length})` : 'Préparer mes fichiers', () => ouvrirDocuments(x), 'i-dossier'));
    if (x.etat === 'demande' && gere()) b.push(bouton('principal', 'Autoriser', () => enGestion(() => agir('POST', `${x.id}/accord`, 'Live autorisé.')), 'i-ok'), bouton('bouton', 'Refuser', () => enGestion(() => agir('POST', `${x.id}/refus`, 'Demande refusée.'))));
    if (x.etat === 'fini' && x.film) b.push(bouton('bouton', 'Revoir', () => { fenetre.close(); revoir(x); }, 'i-jouer'));
    if (x.etat !== 'direct' && (mien || (gere() && x.etat !== 'demande'))) { const efface = x.etat === 'fini', mot = efface ? 'Effacer' : x.etat === 'refuse' ? 'Retirer' : 'Annuler'; b.push(bouton('lien danger', mot, async () => { const f = async () => { if (x.etat === 'refuse' || await confirmer(efface ? 'Effacer cet enregistrement ?' : 'Annuler ce live ?', efface ? `« ${x.titre} » ne pourra plus être revu.` : `« ${x.titre} » ne sera plus annoncé au groupe.`, efface ? 'Effacer' : 'Annuler le live')) agir('DELETE', x.id, efface ? 'Enregistrement effacé.' : 'Live annulé.'); }; if (mien) f(); else enGestion(f); })); }
    b.forEach((k) => k.setAttribute('aria-label', `${k.textContent} : ${x.titre}`)); return el('li', { class: x.etat }, el('div', {}, el('span', { class: 'li-etat' }, quoi), el('b', {}, x.titre), el('span', { class: 'li-detail' }, maj(detail))), ...(b.length ? [el('div', { class: 'actions' }, ...b)] : []));
  }
  function dessinerProgramme() {
    const r = { direct: 0, demande: 1, prevu: 2, refuse: 3, fini: 4 }, l = [...(etat().lives || [])].sort((a, b) => r[a.etat] - r[b.etat]); liste.replaceChildren(...l.map(ligne)); liste.hidden = !l.length; vide.hidden = !!l.length;
    vide.textContent = 'Aucun live pour l’instant. Filmez-vous ou parlez au micro : tout le groupe regarde, commente et lève la main.'; ouvrirForm.lastChild.textContent = gere() ? 'Programmer un live' : 'Demander un live'; ouvrirForm.parentElement.hidden = !form.hidden || !etat().moi; if (!etat().moi && !l.length) vide.textContent = 'Aucun live pour l’instant. Ajoutez votre fiche pour en demander un.';
  }
  function ouvrir(nouveau) { montrerForm(!!nouveau && !!etat().moi); dessinerProgramme(); if (!fenetre.open) fenetre.showModal(); }

  // ---- la salle : scène, commentaires, commandes ---------------------------------------------------
  let s = null;                                                               // ce qui est ouvert : { mode: 'coulisses' | 'direct' | 'film', x, … }
  const tuiles = [0, 1].map(() => { const toile = el('canvas', { 'aria-hidden': 'true' }), miroir = el('video', { playsinline: true, muted: true, 'aria-hidden': 'true' }), qui = el('span', { class: 'portrait-live' }), nom = el('b', {}), son = el('span', { class: 'sans-son', title: 'Micro coupé' }, pictogramme('l-micro-non')), lent = el('span', { class: 'lent', hidden: true }), t = el('figure', { class: 'tuile', hidden: true }, qui, toile, miroir, el('figcaption', {}, nom, son, lent)); miroir.muted = true; return Object.assign(t, { toile, miroir, qui, nom, son, lent, arret: 0 }); });
  const feuille = el('canvas', { class: 'feuille-tableau la', role: 'img', 'aria-label': 'Tableau' }), planche = Object.assign(el('figure', { class: 'tuile planche', hidden: true }, feuille), { nom: { textContent: 'le tableau' } }), tb = new Tableau(feuille, (o) => dire(o));
  [...tuiles, planche].forEach((t, i) => { t.agrandir = bouton('agrandir', '', () => { s.vedette = grande() === t ? null : i; disposer(); }, 'l-grand'); t.append(t.agrandir); });
  const dit = el('p', { class: 'dit', role: 'status' }), scene = el('div', { class: 'scene' }, planche, ...tuiles, dit), chrono = el('span', { class: 'chrono' }), par = el('span', { class: 'pour' }), nombre = el('b', {}), motGens = el('span', { class: 'mot-gens' }), motVues = el('span', {}), pour = bouton('foule', '', () => montrerFoule(), 'i-oeil'), sujet = el('h2', { id: 'sa-titre' }), voyant = el('span', { class: 'voyant' }), fermer = bouton('bouton', 'Quitter', () => quitter()), tete = el('header', { class: 'salle-tete' }, voyant, el('div', { class: 'sa-qui' }, sujet, el('p', {}, pour, par, chrono)), fermer);
  const mains = el('section', { class: 'mains', 'aria-label': 'Mains levées', hidden: true }), fil = el('ol', { class: 'commentaires', tabindex: '0', 'aria-label': 'Commentaires' }), journal = el('div', { class: 'journal', role: 'log', 'aria-live': 'polite', 'aria-label': 'Commentaires' }, fil), champ = el('input', { type: 'text', maxlength: 500, placeholder: 'Votre commentaire', 'aria-label': 'Votre commentaire', autocomplete: 'off', enterkeyhint: 'send' });
  const envoyer = el('button', { class: 'outil', type: 'submit', title: 'Envoyer', 'aria-label': 'Envoyer le commentaire' }, pictogramme('i-envoi')), choisirPiece = el('input', { type: 'file', class: 'cache', tabindex: '-1', 'aria-hidden': 'true' }), joindre = bouton('outil', '', () => choisirPiece.click(), 'i-trombone'), prete = el('div', { class: 'piece-prete', hidden: true }), ecrire = el('form', { class: 'commenter' }, prete, choisirPiece, joindre, champ, envoyer), barre = el('div', { class: 'barre-live', role: 'toolbar', 'aria-label': 'Commandes du live' }), carte = el('div', { class: 'carte-live', role: 'alertdialog', 'aria-labelledby': 'cl-titre', hidden: true });
  const salle = el('dialog', { class: 'salle', id: 'salle', 'aria-labelledby': 'sa-titre' }, tete, scene, barre, el('div', { class: 'cote-live' }, mains, journal, ecrire), carte); document.body.append(salle);
  salle.addEventListener('cancel', (e) => { e.preventDefault(); if (carte.hidden || s?.mode === 'film') quitter(); });
  // qui regarde : ceux qui sont là, puis ceux qui sont passés
  const gensLa = el('div', { class: 'foule-liste' }), fenetreFoule = el('dialog', { class: 'fenetre petite', id: 'foule', 'aria-labelledby': 'fo-titre' }, el('div', { class: 'fenetre-tete' }, el('h2', { id: 'fo-titre' }, 'Qui regarde'), el('button', { type: 'button', class: 'bouton', 'data-fermer': true }, 'Fermer')), gensLa); document.body.append(fenetreFoule);
  fenetreFoule.addEventListener('mousedown', (e) => { if (e.target === fenetreFoule) fenetreFoule.close(); }); fenetreFoule.addEventListener('close', () => dire({ t: 'qui', oui: false })); pour.title = 'Voir qui regarde'; pour.append(nombre, motGens, motVues);
  async function montrerFoule() { if (!s) return; if (s.mode === 'direct') dire({ t: 'qui', oui: true }); else { const a = s, r = await tenter(() => demander('GET', `${G}/lives/${s.x.id}/vues`)); if (!r || s !== a) return; dessinerFoule(r); } if (!fenetreFoule.open) fenetreFoule.showModal(); }
  function dessinerFoule({ la, vus, sans = 0 }) {
    const groupe = (nom, l, plus = 0) => (l.length || plus ? [el('h3', {}, `${nom} (${l.length + plus})`), el('ul', {}, ...l.map((f) => el('li', {}, pastille(parFiche(f), f), el('span', {}, f === etat().moi ? 'Vous' : nomDe(f)))), ...(plus ? [el('li', { class: 'sans' }, `${plus} ${plus > 1 ? 'personnes' : 'personne'} sans fiche`)] : []))] : []), l = [...groupe('En ce moment', la, sans), ...groupe(la.length || sans || s?.mode === 'direct' ? 'Déjà passés' : 'Ont regardé', vus)];
    gensLa.replaceChildren(...(l.length ? l : [el('p', { class: 'vide-live' }, 'Personne pour l’instant. Le groupe est prévenu sur la page.')]));
  }
  /** Bouton rond de la barre : dessin, nom au survol, état allumé ou coupé. */
  function commande(icone, nom, faire, plus = '') { const b = bouton(`commande ${plus}`, '', faire, icone); b.append(el('span', {}, nom)); b.title = nom; return b; }
  const qualite = el('select', { 'aria-label': 'Qualité de l’image', title: 'Qualité de l’image' }, el('option', { value: '2' }, 'Qualité auto'), el('option', { value: '1' }, 'Image légère'), el('option', { value: '0' }, 'Son seul')); try { qualite.value = localStorage.getItem('annuaire-live-qualite') || '2'; } catch (e) { /* stockage refusé */ } if (!qualite.value) qualite.value = '2';
  qualite.addEventListener('change', () => { try { localStorage.setItem('annuaire-live-qualite', qualite.value); } catch (e) { /* stockage refusé */ } direChoix(); });
  const direChoix = () => dire({ t: 'choix', n: document.hidden ? 0 : Number(qualite.value), sait: s?.sait });
  const dire = (o) => { if (s?.ws?.readyState === 1) s.ws.send(JSON.stringify(o)); };
  function montrerCarte(titre, texte, ...boutons) { carte.replaceChildren(el('h3', { id: 'cl-titre', tabindex: '-1' }, titre), ...(texte ? [el('p', {}, texte)] : []), el('div', { class: 'actions' }, ...boutons)); carte.hidden = false; (boutons[0] || carte.firstChild).focus(); } const cacherCarte = () => { carte.hidden = true; };
  let enBas = true; fil.addEventListener('scroll', () => { enBas = fil.scrollHeight - fil.scrollTop - fil.clientHeight < 60; }, { passive: true }); new ResizeObserver(() => { if (enBas) fil.scrollTop = fil.scrollHeight; }).observe(fil);      // clavier ouvert, main levée : le dernier commentaire reste en vue
  // réactions au vol : elles montent sur l'image puis s'effacent
  const ELANS = [['bravo', 'Bravo'], ['pouce', 'D’accord'], ['coeur', 'J’adore'], ['rire', 'Drôle'], ['etonne', 'Étonnant'], ['flamme', 'Au top']], vol = el('div', { class: 'vol', 'aria-hidden': 'true' }), choixElan = el('div', { class: 'choix-elan', role: 'group', 'aria-label': 'Réagir', hidden: true }, ...ELANS.map(([k, nom]) => { const b = bouton('', '', () => { dire({ t: 'elan', k }); }); b.append(dessinE(k)); b.title = nom; b.setAttribute('aria-label', nom); return b; })); scene.append(vol, choixElan);
  function dessinE(k) { const i = pictogramme(`r-${k}`); i.setAttribute('class', `r r-${k}`); return i; }
  function envoler(l) { for (const [k, n] of Object.entries(l)) for (let i = 0; i < Math.min(5, n) && vol.childElementCount < 24; i++) { const x = el('span', {}, dessinE(k)); x.style.setProperty('--x', `${Math.round(Math.random() * 100)}px`); x.style.animationDelay = `${i * 130}ms`; x.addEventListener('animationend', () => x.remove()); vol.append(x); } }
  function ouvrirElans(oui) { choixElan.hidden = !oui; document.getElementById('co-elan')?.setAttribute('aria-expanded', String(oui)); if (oui) choixElan.firstChild.focus({ preventScroll: true }); } choixElan.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ouvrirElans(false); document.getElementById('co-elan')?.focus(); } });
  salle.addEventListener('pointerdown', (e) => { if (!choixElan.hidden && !choixElan.contains(e.target) && !e.target.closest('#co-elan')) ouvrirElans(false); });
  // sondage : posé par l'animateur, une voix par personne, résultat pour qui a voté
  const sondage = el('section', { class: 'sondage', 'aria-label': 'Sondage', hidden: true }); mains.before(sondage);
  const barres = (x, mien) => { const n = x.voix.reduce((a, b) => a + b, 0), haut = Math.max(1, ...x.voix); return el('ul', { class: 'scores' }, ...x.choix.map((c, i) => { const p = n ? Math.round(x.voix[i] / n * 100) : 0, li = el('li', { class: x.voix[i] === haut && n ? 'tete-s' : false }, el('span', {}, c, ...(mien === i ? [pictogramme('i-ok'), el('span', { class: 'cache' }, 'votre réponse')] : [])), el('span', { class: 'part' }, `${p} %`)); li.style.setProperty('--part', `${p}%`); return li; })); }, voixDe = (x) => { const n = x.voix.reduce((a, b) => a + b, 0); return `${n || 'Aucune'} voix`; };
  function dessinerSondage() {
    const x = s?.mode === 'direct' ? s.sondage : null, garde = sondage.contains(document.activeElement); sondage.hidden = !x; if (!x) { sondage.replaceChildren(); return; } const a = x.mien !== null, peut = !s.hote && !!etat().moi, voir = !peut || (a && !s.revote);
    sondage.replaceChildren(el('p', { class: 'quoi' }, pictogramme('l-sondage'), x.q), ...(voir ? [barres(x, x.mien)] : [el('div', { class: 'reponses' }, ...x.choix.map((c, i) => { const b = bouton('bouton', c, () => { s.revote = false; dire({ t: 'voter', n: x.n, i }); }); if (x.mien === i) b.setAttribute('aria-pressed', 'true'); return b; }))]),
      el('div', { class: 'pied-s' }, el('span', {}, voir ? voixDe(x) : 'Vote anonyme'), ...(s.hote ? [bouton('bouton', 'Clore le sondage', () => dire({ t: 'clore' }))] : a && voir && peut ? [bouton('lien', 'Changer ma réponse', () => { s.revote = true; dessinerSondage(); })] : []))); if (garde) sondage.querySelector('button')?.focus({ preventScroll: true });
  }
  const questionS = el('input', { type: 'text', id: 'so-q', maxlength: 160, autocomplete: 'off', autocapitalize: 'sentences' }), reponsesS = el('div', { class: 'so-reponses' }), plusS = bouton('lien', 'Ajouter une réponse', () => ajouterReponse().focus(), 'i-plus'), malS = el('p', { class: 'erreur', role: 'alert' }), formS = el('form', { class: 'li-form', novalidate: true }, el('div', { class: 'champ' }, el('label', { for: 'so-q' }, 'Question'), questionS), el('fieldset', { class: 'champ' }, el('legend', {}, 'Réponses'), reponsesS, plusS), malS, el('div', { class: 'actions bas' }, el('button', { class: 'principal', type: 'submit' }, 'Lancer le sondage'))), fenetreS = el('dialog', { class: 'fenetre petite', id: 'nouveau-sondage', 'aria-labelledby': 'so-titre' }, el('div', { class: 'fenetre-tete' }, el('h2', { id: 'so-titre' }, 'Sondage'), el('button', { type: 'button', class: 'bouton', 'data-fermer': true }, 'Fermer')), formS); document.body.append(fenetreS);
  function ajouterReponse(v = '') { const i = el('input', { type: 'text', maxlength: 60, autocomplete: 'off', 'aria-label': `Réponse ${reponsesS.childElementCount + 1}` }); i.value = v; reponsesS.append(i); plusS.hidden = reponsesS.childElementCount >= 4; return i; }
  function nouveauSondage() { malS.textContent = ''; questionS.value = ''; reponsesS.replaceChildren(); ajouterReponse('Oui'); ajouterReponse('Non'); fenetreS.showModal(); questionS.focus(); }
  formS.addEventListener('input', () => { malS.textContent = ''; }); formS.addEventListener('submit', (e) => { e.preventDefault(); const q = questionS.value.trim(), l = [...new Set([...reponsesS.children].map((i) => i.value.trim()).filter(Boolean))]; if (!q || l.length < 2) { malS.textContent = q ? 'Écrivez au moins deux réponses différentes.' : 'Écrivez votre question.'; (q ? [...reponsesS.children].find((i) => !i.value.trim()) || reponsesS.lastChild : questionS).focus(); return; } fenetreS.close(); dire({ t: 'sondage', q, choix: l }); });
  function comment(m, doux) {
    if (m.sondage) { const bas = enBas; fil.append(el('li', { class: 'resultat' }, el('p', { class: 'quoi' }, pictogramme('l-sondage'), m.sondage.q), barres(m.sondage), el('p', { class: 'voix' }, voixDe(m.sondage)))); if (bas || !doux) fil.scrollTop = fil.scrollHeight; return; }
    const bas = enBas, li = el('li', { class: m.fiche === etat().moi && etat().moi ? 'mien' : false }, el('b', {}, m.fiche === etat().moi && etat().moi ? 'Vous' : nomDe(m.fiche, m.qui)), ' ', ...(m.texte ? [el('span', {}, m.texte)] : []), ...(m.piece ? [montrerPiece({ ...m, date: (s?.x.debut || Date.now()) + (m.t || 0), piece: { ...m.piece, base: `${G}/lives/${s.x.id}/pieces` } }, m.fiche === etat().moi && etat().moi ? 'vous' : nomDe(m.fiche, m.qui))] : [])); fil.append(li); while (fil.childElementCount > 300) fil.firstChild.remove(); if (bas || !doux) fil.scrollTop = fil.scrollHeight;
  }
  joindre.title = 'Joindre une photo ou un fichier léger'; joindre.setAttribute('aria-label', joindre.title); let piece = null, enRoute = false; const LEGER = 5 * 1048576;
  function poserPiece(x, dit) {
    piece = x; prete.hidden = !x && !dit; if (prete.hidden) { prete.replaceChildren(); return; } const oter = bouton('oter', '', () => { poserPiece(null); champ.focus(); }, 'i-croix'); oter.title = 'Retirer'; oter.setAttribute('aria-label', x ? `Retirer ${x.nom}` : 'Fermer');
    prete.replaceChildren(...(x ? [x.genre === 'image' ? x.dessin : pictogramme('i-fichier'), el('span', {}, el('b', {}, x.nom), el('span', { class: 'poids' }, poids(x.taille)))] : []), ...(dit ? [el('p', { class: 'erreur', role: 'alert' }, dit)] : []), oter);
  }
  async function prendre(f) {
    if (!f || enRoute) return; let x = null; if (f.type.startsWith('image/') && f.type !== 'image/svg+xml') try { x = await preparerPhoto(f); } catch (e) { /* format inconnu de ce navigateur : envoyé comme un fichier */ }
    x ||= { genre: 'fichier', nom: f.name, corps: f, taille: f.size }; if (!x.taille) poserPiece(null, `« ${f.name} » est vide.`); else if (x.taille > LEGER) poserPiece(null, `« ${f.name} » est trop lourd : 5 Mo au plus pendant un live. La discussion accepte 15 Mo.`); else { poserPiece(x); champ.focus(); }
  }
  choisirPiece.addEventListener('change', () => { const f = choisirPiece.files[0]; choisirPiece.value = ''; prendre(f); }); champ.addEventListener('paste', (e) => { const f = e.clipboardData?.files?.[0]; if (f && !joindre.hidden) { e.preventDefault(); prendre(f); } });
  ecrire.addEventListener('submit', async (e) => {
    e.preventDefault(); const t = champ.value.trim(), a = s, x = piece; if ((!t && !x) || enRoute) return; if (s?.ws?.readyState !== 1) { annoncer('Connexion au live en cours. Réessayez dans un instant.'); return; } champ.value = ''; champ.focus(); if (!x) { dire({ t: 'msg', texte: t }); return; }
    enRoute = true; const p = prete.querySelector('.poids'); prete.querySelector('.oter').hidden = true; try { await envoyerPiece(x, t, (f) => { p.textContent = f < 1 ? `Envoi… ${Math.floor(f * 100)} %` : 'Envoi…'; }, `${G}/lives/${a.x.id}/pieces`); if (piece === x) poserPiece(null); } catch (y) { if (s === a) { poserPiece(x, y.message); if (!champ.value) champ.value = t; } } finally { enRoute = false; }
  });
  /** Ce qui est en grand : le choix de chacun, sinon le tableau, sinon un écran partagé. */
  const enVue = () => [...tuiles, planche].filter((t) => !t.hidden), parDefaut = () => (!planche.hidden ? planche : tuiles.find((t) => !t.hidden && t.classList.contains('ecran')) || null);
  function grande() { const v = s?.vedette, c = v === null || v === undefined ? null : [...tuiles, planche][v]; return c && !c.hidden ? c : parDefaut(); }
  function disposer() {
    const l = enVue(), g = l.length > 1 ? grande() : null; scene.classList.toggle('vedette', !!g); scene.classList.toggle('deux', l.length === 2 && !g); scene.dataset.petites = String(l.length - 1);
    for (const t of [...tuiles, planche]) { t.classList.toggle('grande', t === g); const b = t.agrandir, u = t === g; b.hidden = l.length < 2 || (u && t === parDefaut()); b.title = u ? 'Réduire' : 'Agrandir'; b.setAttribute('aria-label', `${b.title} ${t.nom.textContent}`); if (b.dataset.u !== String(u)) { b.dataset.u = String(u); b.firstElementChild.replaceWith(pictogramme(u ? 'l-petit' : 'l-grand')); } }
  }
  function dessinerTableau() {
    const vu = !planche.hidden; planche.hidden = !tb.o; if (s && tb.o !== vu) s.vedette = null; tb.moi = etat().moi; tb.tout = !!s?.hote; tb.ecrit = !!s && s.mode === 'direct' && tb.o && !!etat().moi && (s.hote || (s.parole === etat().moi && !!s.em)); planche.classList.toggle('plume', tb.ecrit); disposer(); tb.redessiner(); dessinerBande(); dessinerOutils();
  }
  // ---- fichiers préparés : déposés à l'avance, ouverts au tableau d'un appui, partagés si l'animateur le veut
  const PROGRAMME = /\.(exe|msi|bat|cmd|com|scr|ps1|vbs|jar|apk|dmg|pkg|appimage|deb|rpm|sh|bin|iso)$/i, SORTES = [[/\.pdf$/i, 'PDF'], [/\.(docx?|odt|rtf)$/i, 'Document'], [/\.(pptx?|odp)$/i, 'Présentation'], [/\.(xlsx?|ods|csv)$/i, 'Tableur'], [/\.(webp|jpe?g|png|gif)$/i, 'Image'], [/\.(txt|md)$/i, 'Texte'], [PROGRAMME, 'Programme']], sorteDe = (d) => SORTES.find(([r]) => r.test(d.nom))?.[1] || 'Fichier', dessinDe = (d) => pictogramme(sorteDe(d) === 'Image' ? 'i-photo' : 'i-fichier');
  const duLive = (x) => (etat().lives || []).find((y) => y.id === x?.id) || x, docsDe = (x) => duLive(x)?.documents || [], places = new Map(), enCours = []; let deQui = null;
  const choixD = el('input', { type: 'file', multiple: true, class: 'cache', tabindex: '-1', 'aria-hidden': 'true' }), listeD = el('ul', { class: 'docs' }), aideD = el('p', { class: 'aide' }), ajoutD = bouton('principal', 'Ajouter des fichiers', () => choixD.click(), 'i-plus'), titreD = el('h2', { id: 'do-titre' }), fenetreD = el('dialog', { class: 'fenetre', id: 'documents', 'aria-labelledby': 'do-titre' }, el('div', { class: 'fenetre-tete' }, titreD, el('button', { type: 'button', class: 'bouton', 'data-fermer': true }, 'Fermer')), aideD, listeD, choixD, el('div', { class: 'actions bas' }, ajoutD)); document.body.append(fenetreD);
  fenetreD.addEventListener('mousedown', (e) => { if (e.target === fenetreD) fenetreD.close(); });
  function ouvrirDocuments(x) { deQui = x; dessinerDocuments(); if (!fenetreD.open) fenetreD.showModal(); }
  function dessinerDocuments() {
    const x = duLive(deQui); if (!x) return; const mien = x.fiche === etat().moi && x.etat !== 'fini', l = docsDe(x), direct = mien && s?.mode === 'direct' && s.x.id === x.id, garde = fenetreD.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null; titreD.textContent = mien ? 'Mes fichiers' : 'Fichiers du live'; ajoutD.parentElement.hidden = !mien; const reste = enCours.filter((e) => e.live === x.id);
    aideD.textContent = !mien ? (l.length ? 'Partagés par la personne qui fait le live. Effacés avec lui, 24 heures après la fin.' : 'Aucun fichier partagé pour l’instant.') : 'Images, PDF, Word, PowerPoint et textes s’ouvrent au tableau. Les autres se téléchargent. 25 Mo au plus par fichier, effacés avec le live.';
    listeD.hidden = !l.length && !reste.length; listeD.replaceChildren(...l.map((d) => {
      const p = poids(d.taille).replace(' ', '\u00a0'), ouvre = d.etat === 'pret', quoi = { attente: 'Préparation des pages…', echec: `Ne s’ouvre pas au tableau, ${p}`, fichier: `${sorteDe(d)}, ${p}`, pret: `${sorteDe(d)}${d.pages > 1 ? `, ${d.pages} pages` : ''}, ${p}` }[d.etat], b = []; let efface = null;
      if (direct && ouvre) b.push(bouton('bouton', 'Ouvrir au tableau', () => { fenetreD.close(); montrerDoc(d.id); }, 'l-tableau'));
      if (mien) { const c = el('input', { type: 'checkbox' }); c.checked = d.partage; c.setAttribute('aria-label', `Partager ${d.nom} avec le groupe`); c.addEventListener('change', async () => { const r = await tenter(() => demander('PUT', `${G}/lives/${x.id}/documents/${d.id}`, { partage: c.checked })); if (r) { recevoirLives(r.lives); annoncer(c.checked ? (x.etat === 'direct' ? 'Le groupe peut télécharger ce fichier.' : 'Le groupe pourra le télécharger dès le début du live.') : 'Ce fichier n’est plus partagé.'); } else c.checked = d.partage; }); b.push(el('label', { class: 'case' }, c, el('span', {}, 'Partager avec le groupe'))); }
      if (!mien || !ouvre) { const t = el('a', { class: 'bouton', href: `${G}/lives/${x.id}/documents/${d.id}`, download: d.nom, 'aria-label': `Télécharger ${d.nom}` }, pictogramme('i-telecharger'), 'Télécharger'); if (d.etat !== 'attente' && !mien) b.push(t); }
      if (mien) { const k = bouton('retirer-doc', '', async () => { if (!await confirmer('Effacer ce fichier ?', `« ${d.nom} » est retiré de ce live.`, 'Effacer')) return; const r = await tenter(() => demander('DELETE', `${G}/lives/${x.id}/documents/${d.id}`)); if (r) recevoirLives(r.lives); }, 'i-corbeille'); k.title = 'Effacer'; k.setAttribute('aria-label', `Effacer ${d.nom}`); efface = k; }
      return el('li', {}, dessinDe(d), el('div', { class: 'doc-nom' }, el('b', {}, d.nom), el('span', { class: d.etat === 'attente' ? 'li-detail attend' : 'li-detail' }, quoi), ...(!mien && PROGRAMME.test(d.nom) ? [el('span', { class: 'li-detail' }, 'Ne l’ouvrez que si vous êtes sûr de son origine.')] : [])), ...(efface ? [efface] : []), el('div', { class: 'actions' }, ...b));
    }), ...reste.map((e) => { const i = el('i', {}); i.style.width = `${Math.round(e.part * 100)}%`; e.barre = i; const o = bouton('lien', 'Fermer', () => { enCours.splice(enCours.indexOf(e), 1); dessinerDocuments(); }); return el('li', { class: 'envoi' }, pictogramme('i-fichier'), el('div', { class: 'doc-nom' }, el('b', {}, e.nom), e.erreur ? el('span', { class: 'erreur', role: 'alert' }, e.erreur) : el('span', { class: 'jauge-doc', role: 'progressbar', 'aria-label': `Envoi de ${e.nom}` }, i)), ...(e.erreur ? [el('div', { class: 'actions' }, o)] : [])); }));
    if (garde) [...fenetreD.querySelectorAll('[aria-label]')].find((k) => k.getAttribute('aria-label') === garde)?.focus();
  }
  async function deposer(x, fichiers) {
    const l = [...fichiers].map((f) => ({ f, nom: f.name, live: x.id, part: 0, erreur: f.size > 25 * 1048576 ? 'Trop lourd : 25 Mo au plus.' : !f.size ? 'Ce fichier est vide.' : '' })); enCours.push(...l); deQui ||= x; dessinerDocuments(); if (s) dessinerBande();
    for (const e of l) {
      if (e.erreur) continue; let q = null; if (/^image\/(?!svg)/.test(e.f.type)) try { q = { ...await preparerPhoto(e.f), mini: null }; } catch (y) { /* image inconnue de ce navigateur : gardée comme un fichier */ }
      try { const r = await envoyerPiece(q || { genre: 'fichier', nom: e.nom, corps: e.f }, '', (p) => { e.part = p; if (e.barre) e.barre.style.width = `${Math.round(p * 100)}%`; }, `${G}/lives/${x.id}/documents`); enCours.splice(enCours.indexOf(e), 1); recevoirLives(r.lives); } catch (y) { e.erreur = y.message; if (!fenetreD.open) annoncer(`${e.nom} : ${y.message}`); } dessinerDocuments(); if (s) dessinerBande();
    }
  }
  choixD.addEventListener('change', () => { const l = [...choixD.files]; choixD.value = ''; if (l.length && deQui) deposer(deQui, l); });
  fenetreD.addEventListener('dragover', (e) => { if (!ajoutD.parentElement.hidden) e.preventDefault(); }); fenetreD.addEventListener('drop', (e) => { if (ajoutD.parentElement.hidden || !e.dataTransfer?.files.length) return; e.preventDefault(); deposer(deQui, e.dataTransfer.files); });
  const montrerDoc = (d, p) => { dire({ t: 'fond', d, p: p ?? places.get(d) ?? 0 }); }, tourner = (n) => { const f = tb.f; if (f && f.p + n >= 0 && f.p + n < f.n) montrerDoc(f.d, f.p + n); };
  tb.adresse = (d, k) => `${G}/lives/${s?.x.id}/documents/${d}/${k}`; tb.surFond = () => { const f = tb.f; if (f) { places.set(f.d, f.p); if (s?.hote && f.k < f.t) new Image().src = tb.adresse(f.d, f.k + 1); } };
  const bande = el('div', { class: 'bande-docs', role: 'group', 'aria-label': 'Fichiers au tableau', hidden: true });
  /** Au-dessus des outils : la page en cours, puis chaque fichier, ouvert d'un appui. */
  function dessinerBande() {
    const la = !!s?.hote && s.mode === 'direct' && tb.o; bande.hidden = !la; if (!la) { bande.replaceChildren(); return; } const f = tb.f, garde = bande.contains(document.activeElement) ? document.activeElement.title : null, defile = bande.querySelector('.puces-docs')?.scrollLeft || 0, rond = (nom, i, n, non) => { const b = bouton('outil-t', '', () => tourner(n), i); b.title = nom; b.setAttribute('aria-label', nom); b.disabled = non; return b; };
    const puce = (nom, dessin, allume, faire) => { const b = bouton('puce-doc', '', faire); b.append(dessin, el('span', {}, nom)); b.title = nom; b.setAttribute('aria-pressed', String(allume)); return b; }, pret = docsDe(s.x).filter((d) => d.etat === 'pret' || d.etat === 'attente');
    const puces = el('div', { class: 'puces-docs' }, puce('Tableau blanc', pictogramme('l-feuille'), !f, () => { if (tb.f) dire({ t: 'fond', d: null }); }), ...pret.map((d) => { const b = puce(d.nom, dessinDe(d), f?.d === d.id, () => { if (tb.f?.d !== d.id) montrerDoc(d.id); }); if (d.etat === 'attente') { b.disabled = true; b.classList.add('attend'); b.title = `${d.nom} : préparation des pages`; } return b; }));
    const envoie = enCours.some((e) => !e.erreur && e.live === s.x.id), plus = bouton(`outil-t ajouter-t${envoie ? ' attend' : ''}`, '', () => { deQui = s.x; choixD.click(); }, 'i-plus'); plus.title = envoie ? 'Envoi en cours' : 'Ajouter un fichier'; plus.setAttribute('aria-label', plus.title);
    const gerer = bouton('outil-t', '', () => ouvrirDocuments(s.x), 'i-dossier'); gerer.id = 'bd-gerer'; gerer.title = 'Mes fichiers : partager, effacer'; gerer.setAttribute('aria-label', gerer.title);
    bande.replaceChildren(...(f && f.n > 1 ? [el('div', { class: 'pages-doc' }, rond('Page précédente', 'l-avant', -1, f.p === 0), el('span', { 'aria-live': 'polite' }, `${f.k} / ${f.t}`), rond('Page suivante', 'l-apres', 1, f.p === f.n - 1))] : []), puces, plus, gerer); puces.scrollLeft = defile; { const a = puces.querySelector('[aria-pressed=true]'); if (a) { const g = a.offsetLeft, d = g + a.offsetWidth; if (g < puces.scrollLeft) puces.scrollLeft = g - 8; else if (d > puces.scrollLeft + puces.clientWidth) puces.scrollLeft = d - puces.clientWidth + 8; } } if (garde) ([...bande.querySelectorAll('button')].find((b) => b.title === garde && !b.disabled) || bande.querySelector('button:not(:disabled)'))?.focus({ preventScroll: true });
  }
  salle.addEventListener('keydown', (e) => { if (!s?.hote || !tb.o || !tb.f || e.target.matches('input,select,textarea') || e.ctrlKey || e.altKey || e.metaKey) return; const n = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 }[e.key]; if (n) { e.preventDefault(); tourner(n); } });
  const outils = el('div', { class: 'outils-tableau', role: 'group', 'aria-label': 'Outils du tableau', hidden: true });
  function dessinerOutils() {
    outils.hidden = !tb.ecrit; if (outils.hidden) { outils.replaceChildren(); return; } const o = (nom, icone, allume, faire, plus = '') => { const b = bouton(`outil-t ${plus}`, '', () => { faire(); dessinerOutils(); [...outils.children].find((x) => x.title === nom)?.focus(); }, icone); b.title = nom; b.setAttribute('aria-label', nom); if (allume !== null) b.setAttribute('aria-pressed', String(allume)); return b; };
    outils.replaceChildren(...ENCRES.map((c, i) => { const b = o(NOMS_ENCRE[i], null, tb.encre === i && tb.outil !== 'gomme', () => { tb.encre = i; if (tb.outil === 'gomme') tb.outil = 'stylo'; }, 'encre'), p = el('i', {}); p.style.setProperty('--e', c); b.append(p); return b; }),
      o('Trait épais', 'l-epais', !!tb.gros, () => { tb.gros = 1 - tb.gros; }, 'epais'), o('Écrire un mot', 'l-mots', tb.outil === 'mots', () => { tb.outil = tb.outil === 'mots' ? 'stylo' : 'mots'; }), o('Gomme', 'l-gomme', tb.outil === 'gomme', () => { tb.outil = tb.outil === 'gomme' ? 'stylo' : 'gomme'; }), o('Annuler le dernier trait', 'l-annuler', null, () => tb.annuler()),
      ...(s.hote ? [o('Tout effacer', 'l-vider', null, async () => { if ([...tb.traits.values()].some((x) => (x.f || '') === tb.cle) && await confirmer(tb.f ? 'Effacer vos traits sur cette page ?' : 'Effacer tout le tableau ?', tb.f ? 'Tous les traits de cette page disparaissent. Le document reste.' : 'Il redevient blanc pour tout le groupe.', 'Tout effacer')) dire({ t: 'vider' }); })] : []));
    planche.dataset.outil = tb.outil;
  }
  tb.demanderMots = ([x, y], e) => {
    planche.querySelector('.mots-tableau')?.remove(); const r = planche.getBoundingClientRect(), i = el('input', { type: 'text', class: 'mots-tableau', maxlength: 120, 'aria-label': 'Texte à écrire sur le tableau', placeholder: 'Écrivez, puis Entrée', enterkeyhint: 'done' }); i.style.left = `${Math.min(e.clientX - r.left, r.width - 170)}px`; i.style.top = `${Math.max(4, Math.min(e.clientY - r.top - 22, r.height - 48))}px`; let fait = false;
    const finir = (oui) => { if (fait) return; fait = true; const t = i.value.trim(); i.remove(); if (oui && t && tb.ecrit) tb.mots(t, x, y); }; i.addEventListener('keydown', (k) => { if (k.key === 'Enter') { k.preventDefault(); finir(true); } else if (k.key === 'Escape') { k.preventDefault(); k.stopPropagation(); finir(false); } }); i.addEventListener('blur', () => finir(true)); planche.append(i); setTimeout(() => i.focus(), 0);
  };
  function habillerTuile(i) {
    const p = s?.places?.[i], t = tuiles[i], mienne = !!s?.em && s.role === i, ici = mienne ? { fiche: etat().moi, son: s.em.son, video: s.em.video, ecran: s.em.ecran } : p, avant = t.classList.contains('ecran'), ecran = !!(ici?.video && ici.ecran); t.hidden = !ici; t.classList.toggle('ecran', ecran); if (s && ecran !== avant) s.vedette = ecran && tb.o ? i : null; if (!ici) { disposer(); return; }
    if (t.fiche !== ici.fiche) { t.fiche = ici.fiche; t.qui.replaceChildren(pastille(parFiche(ici.fiche), ici.fiche)); } t.nom.textContent = mienne ? 'Vous' : nomDe(ici.fiche); t.son.hidden = !!ici.son; t.classList.toggle('filme', mienne && !!ici.video); t.toile.hidden = mienne || !ici.video; t.miroir.hidden = !mienne || !ici.video; disposer();
  }
  function dessinerTete() {
    if (!s) return; const d = s.mode === 'direct'; voyant.textContent = d ? 'En direct' : s.mode === 'film' ? 'Rediffusion' : 'Avant le direct'; voyant.className = `voyant ${s.mode}`; sujet.textContent = s.x.titre;
    const v = d ? s.vues || 0 : s.x.vues || 0, n = s.gens || 0; pour.hidden = !(d || (s.mode === 'film' && v)); nombre.textContent = d ? String(n) : ''; motGens.textContent = d ? ` ${n > 1 ? 'spectateurs' : 'spectateur'}` : ''; motVues.textContent = v ? `${v} ${v > 1 ? 'vues' : 'vue'}` : ''; pour.setAttribute('aria-label', `${d ? `${n} ${n > 1 ? 'spectateurs' : 'spectateur'} en ce moment${v ? ', ' : ''}` : ''}${motVues.textContent}. Voir la liste`); par.hidden = d; chrono.hidden = !d; par.textContent = d ? '' : s.mode === 'film' ? `Par ${nomDe(s.x.fiche, s.x.qui)}, ${quand(s.x.debut)}` : 'Personne ne vous voit encore.'; fermer.lastChild.textContent = d && s.hote ? 'Terminer' : 'Quitter'; fermer.classList.toggle('stop', d && !!s.hote);
  }
  function dessinerMains() {
    const l = s?.mains || [], moi = etat().moi, h = s?.hote, invite = s?.parole; mains.hidden = !(l.length || invite); if (mains.hidden) { mains.replaceChildren(); return; }
    const lignes = []; if (invite) lignes.push(el('li', { class: 'parle' }, pastille(parFiche(invite), invite), el('span', {}, el('b', {}, invite === moi ? 'Vous' : nomDe(invite)), invite === moi ? ' avez la parole' : ' a la parole'), ...(h ? [bouton('bouton', 'Retirer la parole', () => dire({ t: 'parole', fiche: null }))] : [])));
    const numero = (i) => el('span', { class: 'rang-main' }, String(i + 1));                          // l'ordre est celui des mains levées, tenu par le serveur : le même pour tous
    if (h) l.forEach((f, i) => { const b = bouton(invite || i ? 'bouton' : 'principal', invite ? 'Passer la parole' : 'Donner la parole', () => dire({ t: 'parole', fiche: f })); b.setAttribute('aria-label', `${b.textContent} à ${nomDe(f)}, main n° ${i + 1}`); lignes.push(el('li', {}, numero(i), el('span', {}, el('b', {}, nomDe(f))), b)); });
    const rang = l.indexOf(moi) + 1, n = l.length, phrase = rang ? (n > 1 ? `Votre main est la ${rang === 1 ? '1re' : `${rang}e`} sur ${n}` : 'Votre main est levée') : n ? `${n} ${n > 1 ? 'mains levées' : 'main levée'}` : '', vues = h ? [] : l.map((f, i) => [f, i]).filter(([f, i]) => i < 6 || f === moi);
    mains.replaceChildren(...(phrase ? [el('p', {}, pictogramme('l-main'), phrase)] : []), ...(vues.length ? [el('ol', { class: 'file-mains', 'aria-label': 'Ordre des mains levées' }, ...vues.map(([f, i]) => el('li', { class: f === moi ? 'mienne' : false }, numero(i), f === moi ? 'Vous' : nomDe(f))), ...(n > vues.length ? [el('li', { class: 'reste' }, `et ${n - vues.length} de plus`)] : []))] : []), ...(lignes.length ? [el('ul', {}, ...lignes)] : []));
  }
  function dessinerBarre() {
    const b = []; if (!s) return; const em = s.em;
    if (em && (s.role === 0 || s.mode === 'coulisses' || s.parole === etat().moi)) {
      const mi = commande(em.son ? 'i-micro' : 'l-micro-non', em.son ? 'Couper le micro' : 'Ouvrir le micro', () => regler('micro', !em.son), em.son ? '' : 'coupe'), ca = commande(em.video && !em.ecran ? 'l-camera' : 'l-camera-non', em.video && !em.ecran ? 'Couper la caméra' : 'Ouvrir la caméra', () => regler('camera', !em.video || em.ecran), em.video && !em.ecran ? '' : 'coupe'); mi.id = 'co-micro'; ca.id = 'co-camera'; b.push(mi, ca);
      if (navigator.mediaDevices.getDisplayMedia && !matchMedia('(pointer:coarse)').matches) { const p = commande('l-ecran', em.ecran ? 'Arrêter le partage' : 'Partager l’écran', () => regler('partager', !em.ecran), em.ecran ? 'levee' : ''); p.id = 'co-ecran'; b.push(p); }
      if (s.hote && s.mode === 'direct') { const t = commande('l-tableau', tb.o ? 'Fermer le tableau' : 'Tableau', () => dire({ t: 'tableau', o: !tb.o }), tb.o ? 'levee' : ''); t.id = 'co-tableau'; t.setAttribute('aria-pressed', String(tb.o)); b.push(t); }
      if (em.video && !em.ecran && matchMedia('(pointer:coarse)').matches) b.push(commande('l-retourner', 'Retourner la caméra', async () => { em.face = em.face === 'user' ? 'environment' : 'user'; await regler('camera', true); }));
    }
    if (s.mode === 'direct' && !s.hote && etat().moi && s.parole !== etat().moi) { const l = (s.mains || []).includes(etat().moi), m = commande('l-main', l ? 'Baisser la main' : 'Lever la main', () => { dire({ t: 'main', oui: !l }); }, l ? 'levee' : ''); m.id = 'co-main'; m.setAttribute('aria-pressed', String(l)); b.push(m); }
    if (s.mode === 'direct' && s.hote) { const p = commande('l-sondage', 'Sondage', () => (s.sondage ? annoncer('Un sondage est déjà ouvert. Terminez-le avec « Clore le sondage ».') : nouveauSondage())); p.id = 'co-sondage'; b.push(p); }
    { const n = docsDe(s.x).length, h = s.hote || s.mode === 'coulisses'; if ((h && !(s.hote && tb.o)) || (!h && n)) { const p = commande('i-dossier', h ? 'Mes fichiers' : `Fichiers (${n})`, () => ouvrirDocuments(s.x)); p.id = 'co-fichiers'; b.push(p); } } if (s.mode === 'direct' && !s.hote && etat().moi) { const r = commande('i-reagir', 'Réagir', () => ouvrirElans(choixElan.hidden)); r.id = 'co-elan'; r.setAttribute('aria-expanded', String(!choixElan.hidden)); b.push(r); }
    if (s.mode === 'coulisses') { const p = bouton('principal', s.x.etat === 'direct' ? 'Reprendre le direct' : 'Passer en direct', () => commencer()); p.id = 'co-direct'; b.push(p); }
    if (s.mode === 'direct' && s.parole === etat().moi && em) b.push(commande('l-fin', 'Rendre la parole', () => dire({ t: 'rendre' }))); if (s.mode === 'direct' && !em) b.push(el('label', { class: 'qualite', title: 'Qualité de l’image' }, pictogramme('l-qualite'), qualite)); if (s.mode === 'film') b.push(...(s.commandes || []));
    const garde = barre.contains(document.activeElement) ? document.activeElement.id : ''; barre.replaceChildren(bande, outils, ...b); if (garde) document.getElementById(garde)?.focus(); ecrire.hidden = s.mode !== 'direct' || !etat().moi; salle.dataset.mode = s.mode; salle.dataset.hote = String(!!s.hote);
  }
  const toutDessiner = () => { dessinerTete(); habillerTuile(0); habillerTuile(1); dessinerTableau(); dessinerSondage(); dessinerMains(); dessinerBarre(); };
  /** Boucle d'affichage : une seule pour toute la salle, arrêtée dès qu'elle se ferme. */
  function animer() { if (!s) return; s.voies?.forEach((v) => v?.dessiner()); const n = performance.now(); if (n - (s.dernierNiveau || 0) > 120) { s.dernierNiveau = n; tuiles.forEach((t, i) => { const v = s.em && s.role === i ? s.em.niveau * (s.em.son ? 1 : 0) : s.voies?.[i]?.niveau || 0; t.classList.toggle('cause', v > .012); if (s.voies?.[i]) s.voies[i].niveau *= .7; }); } s.anim = requestAnimationFrame(animer); }
  function entrer(x, mode) {
    faireSilence(); quitterSale(); s = { x, mode, places: [null, null], mains: [], parole: null, voies: [null, null], gens: 0, hote: false, role: -1, vedette: null }; tb.poser([], false); tb.mes = []; tb.outil = 'stylo'; ouvrirElans(false); vol.replaceChildren(); poserPiece(null); fil.replaceChildren(); dit.textContent = ''; cacherCarte(); s.nbDocs = docsDe(x).length; s.docs = JSON.stringify(docsDe(x)); places.clear(); tb.pages.clear(); tuiles.forEach((t) => { t.fiche = null; t.arret = 0; t.lent.hidden = true; t.toile.classList.remove('la'); }); if (!salle.open) salle.showModal(); fermer.focus({ preventScroll: true }); toutDessiner(); animer();
    navigator.wakeLock?.request('screen').then((w) => { if (s) s.veille = w; else w.release(); }).catch(() => {}); document.body.classList.add('en-live');
  }
  function quitterSale() { if (!s) return; const a = s; s = null; cancelAnimationFrame(a.anim); clearInterval(a.tic); clearTimeout(a.retour); for (const f of [fenetreS, fenetreFoule, fenetreD]) if (f.open) f.close(); if (a.ws) { a.ws.onclose = null; a.ws.close(); } a.em?.fermer(); a.voies?.forEach((v) => v?.fermer()); a.film?.arreter(); a.ctx?.close().catch(() => {}); a.veille?.release().catch(() => {}); document.body.classList.remove('en-live'); }
  async function quitter() {
    if (s?.mode === 'direct' && s.hote) { if (!await confirmer('Terminer le live ?', s.filme ? 'Le groupe pourra le revoir pendant 24 heures.' : 'Ce live n’est pas enregistré.', 'Terminer le live')) return; dire({ t: 'fin' }); const id = s?.x.id; quitterSale(); salle.close(); await agir('POST', `${id}/fin`, 'Live terminé.'); return; }
    quitterSale(); salle.close();
  }
  salle.addEventListener('close', quitterSale); addEventListener('pagehide', quitterSale);
  document.addEventListener('visibilitychange', () => { if (s?.mode === 'direct') { direChoix(); if (!document.hidden) { s.ctx?.resume(); navigator.wakeLock?.request('screen').then((w) => { if (s) s.veille = w; else w.release(); }).catch(() => {}); } } });
  async function contexte() { if (navigator.audioSession) try { navigator.audioSession.type = s.em ? 'play-and-record' : 'playback'; } catch (e) { /* réglage inconnu */ } s.ctx = new AudioContext({ latencyHint: 'interactive' }); s.ctx.resume(); if (!s.sait) { s.sait = []; for (const [n, c] of CODECS) try { if ((await VideoDecoder.isConfigSupported({ codec: c, optimizeForLatency: true })).supported) s.sait.push(n); } catch (e) { /* format inconnu */ } } }
  const vieux = (quoi) => montrerCarte('Navigateur trop ancien', `${quoi} demande une version récente de Chrome, Edge ou Firefox, ou un iPhone à jour (iOS 26 ou plus).`, bouton('principal', 'Fermer', () => quitter()));

  // ---- avant le direct : on se voit, personne d'autre
  async function regler(quoi, oui) {
    const em = s?.em; if (!em) return; s.erreur = ''; try { await em[quoi](oui); } catch (e) { if (quoi === 'partager') { if (s?.em === em && e.name !== 'NotAllowedError') dit.textContent = 'Le partage d’écran n’a pas démarré.'; return; } await em[quoi](false); if (s?.em === em) dit.textContent = s.erreur = refusDe(e, quoi); } if (s?.em !== em) { em.fermer(); return; } if (!s.erreur) dit.textContent = ''; if (s.mode === 'direct') { dire(em.decrire()); } toutDessiner();
  }
  function emetteur(role) { const em = s.em = new Emetteur(version, (quoi) => { if (quoi === 'fin-ecran') { if (s?.em === em) regler('partager', false); return; } if (s?.em === em && s.mode === 'direct') { dire(em.decrire()); dit.textContent = em.pause ? 'Votre connexion est lente : seul le son passe pour l’instant.' : ''; } }); em.apercu = tuiles[role].miroir; em.occupation = () => s?.ws?.bufferedAmount || 0; s.role = role; return em; }
  async function coulisses(x) {
    entrer(x, 'coulisses'); s.hote = true; if (!peutFilmer()) { vieux('Faire un live'); return; } emetteur(0); toutDessiner(); dit.textContent = 'Autorisez le micro et la caméra.'; await regler('micro', true); if (!s) return; const e = s.erreur; await regler('camera', true); if (s && (e || s.erreur)) dit.textContent = [e, s.erreur].filter(Boolean).join(' '); document.getElementById('co-direct')?.focus();
  }
  async function commencer() {
    if (!s.em.son && !s.em.video) { dit.textContent = 'Ouvrez le micro ou la caméra avant de passer en direct.'; return; } const b = document.getElementById('co-direct'); b.disabled = true;
    if (s.x.etat !== 'direct') { const r = await agir('POST', `${s.x.id}/debut`); if (!s) return; if (!r) { b.disabled = false; return; } s.x = r.lives.find((y) => y.id === s.x.id) || s.x; } s.mode = 'direct'; await contexte(); toutDessiner(); relier();
  }
  async function regarder(x) { entrer(x, 'direct'); if (!peutVoir()) { vieux('Regarder un live'); return; } dit.textContent = 'Connexion au live…'; await contexte(); if (s) relier(); }

  // ---- la liaison
  function relier(essai = 0) {
    const a = s, ws = a.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${G}/lives/${a.x.id}/direct`); ws.binaryType = 'arraybuffer';
    ws.onmessage = ({ data }) => { if (s !== a) return; if (typeof data === 'string') recevoir(JSON.parse(data)); else media(new Uint8Array(data)); if (essai) essai = 0; };
    ws.onclose = async () => {                                                // coupure : on revient tout seul, de plus en plus lentement
      if (s !== a) return; clearInterval(a.tic); if (a.em) a.em.envoyer = null; dit.textContent = 'Connexion perdue. Reprise en cours…'; if (essai >= 2) { const l = await demander('GET', `${G}/lives`).catch(() => null), x = l?.lives.find((y) => y.id === a.x.id); if (s !== a) return; if (l && x?.etat !== 'direct') { fini(); return; } } a.retour = setTimeout(() => { if (s === a) relier(essai + 1); }, Math.min(8000, 600 * 2 ** essai));
    };
  }
  function brancher(i) { const p = s.places[i], v = s.voies[i]; if (!p || s.role === i) { v?.fermer(); s.voies[i] = null; return; } const w = s.voies[i] ||= new Voie(s.ctx, tuiles[i].toile, () => dire({ t: 'cle', i })); w.regler(p); }
  function recevoir(o) {
    if (o.t === 'salle') {
      Object.assign(s, { sondage: o.sondage, hote: o.hote, gens: o.gens, vues: o.vues, mains: o.mains, parole: o.parole, places: o.places, filme: o.filme, ecart: performance.now() - o.maintenant }); fil.replaceChildren(); o.messages.forEach((m) => comment(m)); tb.poser(o.tableau.traits, o.tableau.o, o.tableau.f); tb.surFond(); joindre.hidden = !o.joindre; s.voies.forEach((v) => v?.fermer()); s.voies = [null, null]; dit.textContent = ''; direChoix(); if (s.em && s.parole !== etat().moi && !s.hote) { s.em.fermer(); s.em = null; s.role = -1; } if (s.em) publier(); [0, 1].forEach(brancher); if (!s.hote && !s.places[0]) dit.textContent = `En attente de ${prenomDe(s.x.fiche)}…`;
      clearInterval(s.tic); s.tic = setInterval(battre, 1000); toutDessiner(); return;
    }
    if (o.t === 'elans') return envoler(o.l); if (o.t === 'sondage') { const neuf = o.x && o.x.n !== s.sondage?.n; s.sondage = o.x; if (neuf) s.revote = false; dessinerSondage(); if (neuf && !s.hote) annoncer('Nouveau sondage.'); return; }
    if (o.t === 'msg') return comment(o.m, true); if (o.t === 'gens') { s.gens = o.n; s.vues = o.vues; return dessinerTete(); } if (o.t === 'qui') return dessinerFoule(o); if (o.t === 'mains') { const neuve = s.hote && o.l.length > s.mains.length; s.mains = o.l; dessinerMains(); dessinerBarre(); if (neuve) annoncer(`${prenomDe(o.l.at(-1))} lève la main.`); return; }
    if (o.t === 'place') { s.places[o.i] = o.x; if (o.i === 0) dit.textContent = o.x || s.hote ? '' : `En attente de ${prenomDe(s.x.fiche)}…`; brancher(o.i); habillerTuile(o.i); return; }
    if (o.t === 'absent') { if (!s.hote) dit.textContent = `${prenomDe(s.x.fiche)} a perdu la connexion. Le live reprend dès son retour.`; return; }
    if (o.t === 'parole') { s.parole = o.fiche; if (o.fiche === etat().moi && o.fiche && !s.em) inviter(); else if (o.fiche !== etat().moi) { if (!carte.hidden) cacherCarte(); if (s.em && !s.hote) lacher(); } toutDessiner(); return; }
    if (o.t === 'silence' || o.t === 'ailleurs') { if (s.hote) { if (o.t === 'ailleurs') { const x = s.x; quitterSale(); entrer(x, 'direct'); montrerCarte('Live repris sur un autre appareil', 'Cet appareil ne filme plus.', bouton('principal', 'Fermer', () => quitter())); } } else lacher(); return; }
    if (o.t === 'cle' && s.em) return s.em.demanderCle(o.c); if (['tableau', 'fond', 'trait', 'mots', 'oter', 'vider'].includes(o.t)) { tb.recevoir(o); if (o.t === 'fond') dessinerBande(); if (o.t === 'tableau') { dessinerTableau(); dessinerBarre(); } return; } if (o.t === 'recu' && s.em) return s.em.surveiller(o.x); if (o.t === 'non') return annoncer(o.message); if (o.t === 'bientot') return annoncer('Le live s’arrête dans 5 minutes : 4 heures au plus.');
    if (o.t === 'besoin' && s.em) { const em = s.em; em.veut = o.c; if (em.codecs.join() !== o.codecs.join()) { em.codecs = o.codecs; em.choisir().then(() => { if (s?.em === em) dire(em.decrire()); }); } return; } if (o.t === 'fin') fini(o.raison);
  }
  /** Image arrêtée depuis plusieurs secondes : le portrait revient, avec la raison. Une image figée laisserait croire à une panne. */
  function direArrets() {
    tuiles.forEach((t, i) => { const p = s.places[i], v = s.voies[i], vieille = !document.hidden && s.role !== i && p?.video && !p.ecran && v?.vue && performance.now() - s.ecart - v.vue > 4000; t.arret = vieille ? t.arret + 1 : 0; const oui = t.arret > 1; if (oui) t.toile.classList.remove('la'); if (t.lent.hidden === oui) { t.lent.hidden = !oui; t.lent.textContent = qualite.value === '0' ? 'Son seul' : 'Connexion lente, son seul'; } });
  }
  function battre() {
    if (!s) return; direArrets(); const n = s.voies.reduce((t, v) => { const c = v?.coupes || 0; if (v) v.coupes = 0; return t + c; }, 0); if (s.dernier) { s.acquit = performance.now(); dire({ t: 'recu', x: s.dernier, n }); } chrono.textContent = minutes(performance.now() - s.ecart); scene.dataset.lien = Math.round(performance.now() - s.ecart - (s.dernier || 0)); const v = s.voies.find((y) => y?.vue); if (v) { scene.dataset.retard = Math.round(performance.now() - s.ecart - v.vue); scene.dataset.reserve = Math.round((v.decal === null ? 0 : v.vue / 1000 + v.decal - s.ctx.currentTime) * 1000); }
  }
  function media(p) { const i = p[1] & 1, t = new DataView(p.buffer, p.byteOffset).getUint32(2); s.dernier = Math.max(s.dernier || 0, t); if (performance.now() - (s.acquit || 0) > 1300) { s.acquit = performance.now(); dire({ t: 'recu', x: s.dernier, n: 0 }); } s.octets = (s.octets || 0) + p.length; s.voies[i]?.paquet(p[0], !!(p[1] & 128), t, p.subarray(6)); }
  function publier() { const a = s; a.em.cle = [true, true]; a.em.envoyer = (p) => { if (a.ws?.readyState === 1) a.ws.send(p); }; dire(a.em.decrire()); }
  function fini(raison) { const x = s?.x; if (!s) return; const h = s.hote; clearInterval(s.tic); if (s.ws) s.ws.onclose = null; s.em?.fermer(); s.em = null; s.voies.forEach((v) => v?.fermer()); s.voies = [null, null]; s.places = [null, null]; s.mains = []; s.parole = null; s.mode = 'fini'; tb.o = false; toutDessiner(); dit.textContent = ''; if (h && raison === 'fin') return; montrerCarte('Le live est terminé', raison === 'gestionnaire' ? 'Un gestionnaire l’a arrêté.' : raison === 'duree' ? 'Il a atteint la durée maximale de 4 heures.' : s.filme ? 'Vous pouvez le revoir pendant 24 heures.' : '', bouton('principal', 'Fermer', () => quitter()), ...(s.filme && x ? [bouton('bouton', 'Revoir', () => revoir({ ...x, fin: Date.now() }), 'i-jouer')] : [])); }

  // ---- prendre la parole
  function inviter() {
    if (!peutFilmer()) { dire({ t: 'rendre' }); annoncer('Votre navigateur ne permet pas de parler en direct.'); return; } const accepter = async (avecImage) => { cacherCarte(); const a = s; emetteur(1); toutDessiner(); await regler('micro', true); if (s !== a || !a.em) return; if (avecImage) await regler('camera', true); if (s !== a || !a.em) return; if (!a.em.son && !a.em.video) { const e = s.erreur; lacher(); dire({ t: 'rendre' }); dit.textContent = e; return; } if (navigator.audioSession) try { navigator.audioSession.type = 'play-and-record'; } catch (e) { /* réglage inconnu */ } publier(); toutDessiner(); };
    montrerCarte(`${prenomDe(s.x.fiche)} vous donne la parole`, s.filme ? 'Tout le groupe vous entendra. Le live est enregistré pendant 24 heures.' : 'Tout le groupe vous entendra.', bouton('principal', 'Parler', () => accepter(false), 'i-micro'), bouton('bouton', 'Parler et me montrer', () => accepter(true), 'l-camera'), bouton('lien', 'Non merci', () => { cacherCarte(); dire({ t: 'rendre' }); }));
  }
  function lacher() { if (!s?.em || s.hote) return; s.em.fermer(); s.em = null; s.role = -1; dit.textContent = ''; [0, 1].forEach(brancher); annoncer('Votre micro est coupé.'); toutDessiner(); }

  // ---- rediffusion : les mêmes paquets, relus à leur rythme
  async function revoir(x) {
    x = (etat().lives || []).find((y) => y.id === x.id) || x; entrer(x, 'film'); if (!peutVoir()) { vieux('Revoir un live'); return; } const a = s, base = `${G}/lives/${x.id}`, jouer = commande('i-pause', 'Pause', () => basculer()), curseur = el('input', { type: 'range', min: 0, max: 1, value: 0, step: 1000, 'aria-label': 'Position dans la rediffusion' }), temps = el('span', { class: 'temps-film' }); a.commandes = [jouer, curseur, temps]; dessinerBarre(); dit.textContent = 'Ouverture…'; await contexte(); if (s !== a) return;
    let p; try { p = await demander('GET', `${base}/plan`); } catch (e) { if (s === a) { dit.textContent = ''; montrerCarte('Ce live n’est plus disponible', 'Un enregistrement est effacé 24 heures après la fin.', bouton('principal', 'Fermer', () => quitter())); } return; } if (s !== a) return; dit.textContent = ''; curseur.max = p.duree;
    let ou = 0, reste = new Uint8Array(0), lu = 0, tour = 0, charge = false, arrete = false, decal = null, attend = true, mis = 0, dessines = 0, tire = false, bout = false; const MORCEAU = 393216, file = [];
    const position = () => (decal === null ? depuis : Math.max(0, (a.ctx.currentTime - decal) * 1000)); let depuis = 0; const signe = (o) => { a.places = o.places; [0, 1].forEach((i) => { const q = a.places[i]; if (!q) { a.voies[i]?.fermer(); a.voies[i] = null; } else { const v = a.voies[i] ||= Object.assign(new Voie(a.ctx, tuiles[i].toile), { direct: false }); v.regler(q); v.decal = decal; } habillerTuile(i); }); };
    async function charger() {
      if (charge || bout || arrete) return; charge = true; const t = tour; try { const r = await fetch(`${base}/film`, { headers: { Range: `bytes=${lu}-${Math.min(p.taille, lu + MORCEAU) - 1}` }, cache: 'no-store' }); if (!r.ok) throw new Error(); const b = new Uint8Array(await r.arrayBuffer()); if (t !== tour) return; lu += b.length; const u = new Uint8Array(reste.length + b.length); u.set(reste); u.set(b, reste.length); let i = 0; const v = new DataView(u.buffer);
        while (u.length - i >= 10) { const n = v.getUint32(i); if (u.length - i - 4 < n) break; file.push([v.getUint32(i + 6), u.subarray(i + 4, i + 4 + n)]); i += 4 + n; } reste = u.slice(i); if (lu >= p.taille) bout = true; } catch (e) { if (t === tour) { dit.textContent = 'Connexion lente. Nouvel essai…'; await new Promise((ok) => setTimeout(ok, 2000)); } } finally { if (t === tour) charge = false; }
    }
    function aller(t) { tour++; charge = false; bout = false; depuis = Math.min(t, Math.max(0, p.duree - 1000)); const q = p.points.filter((y) => y[0] <= Math.max(0, depuis - 300)).at(-1) || [0, 0]; lu = q[1]; reste = new Uint8Array(0); file.length = 0; decal = null; attend = true; a.voies.forEach((v) => v?.remettre()); fil.replaceChildren(); mis = 0; dessines = 0; tb.poser([], false); planche.hidden = true; disposer(); charger(); }
    function basculer() { arrete = !arrete; jouer.firstElementChild.replaceWith(pictogramme(arrete ? 'i-jouer' : 'i-pause')); jouer.title = jouer.lastElementChild.textContent = arrete ? 'Lire' : 'Pause'; if (arrete) a.ctx.suspend(); else { if (position() >= p.duree - 300) aller(0); a.ctx.resume(); } }
    curseur.addEventListener('input', () => { tire = true; temps.textContent = `${minutes(curseur.value)} / ${minutes(p.duree)}`; }); curseur.addEventListener('change', () => { tire = false; aller(Number(curseur.value)); if (!arrete) a.ctx.resume(); });
    a.tic = setInterval(() => {
      const n = position(), avant = file.length ? file.at(-1)[0] - n : 0; if (!bout && avant < 15000) charger();
      if (attend) { if (avant > 1500 || (bout && file.length) || (bout && depuis >= p.duree - 1500)) { decal = a.ctx.currentTime + .15 - depuis / 1000; a.voies.forEach((v) => { if (v) v.decal = decal; }); attend = false; dit.textContent = ''; } else return; } else if (!bout && !arrete && avant < 200) { depuis = n; attend = true; decal = null; a.voies.forEach((v) => v?.remettre()); dit.textContent = 'Chargement…'; return; }
      while (file.length && file[0][0] < n + (document.hidden ? 2600 : 1200)) { const [t, q] = file.shift(); if (q[0] === TEXTE) { const o = JSON.parse(new TextDecoder().decode(q.subarray(6))); if (o.e === 'places') signe(o); continue; } if (q[0] === SON && t < depuis - 60) continue; const v = a.voies[q[1] & 1]; v?.paquet(q[0], !!(q[1] & 128), t, q.subarray(6)); }
      while (mis < p.messages.length && p.messages[mis].t <= n) comment(p.messages[mis++], true); { const l = p.tableau, de = dessines, beaucoup = l.filter((y, k) => k >= de && y[0] <= n).length > 40; let change = false; while (dessines < l.length && l[dessines][0] <= n) { const y = l[dessines++][1]; tb.recevoir(y, beaucoup); change ||= y.t === 'tableau'; } if (change) dessinerTableau(); else if (beaucoup) tb.redessiner(); } if (!tire) { curseur.value = n; temps.textContent = `${minutes(Math.min(n, p.duree))} / ${minutes(p.duree)}`; } if (bout && !file.length && n > p.duree + 400 && !arrete) basculer();
    }, 100); a.film = { arreter: () => { tour++; clearInterval(a.tic); } }; aller(0);
  }
  return { ouvrir, regarder: (x) => (x.fiche === etat().moi ? coulisses(x) : regarder(x)), coulisses, revoir, rafraichir: () => { if (fenetre.open) dessinerProgramme(); if (fenetreD.open) dessinerDocuments(); if (s) { const l = docsDe(s.x), k = JSON.stringify(l); if (k !== s.docs) { const neuf = s.docs !== undefined && !s.hote && s.mode === 'direct' && l.length > (s.nbDocs || 0) ? l.at(-1) : null; s.docs = k; s.nbDocs = l.length; dessinerBarre(); dessinerBande(); if (neuf) annoncer(`Nouveau fichier : ${neuf.nom}`); } } }, occupe: () => !!s };
}
