// Prend le son du micro par petits blocs de 20 ms et les donne à la page, qui les compresse. Tourne dans le fil du son : jamais gêné par l'affichage.
registerProcessor('prise-de-son', class extends AudioWorkletProcessor {
  constructor() { super(); this.n = Math.round(sampleRate / 50); this.bloc = new Float32Array(this.n); this.i = 0; }
  process([entree]) {
    const s = entree[0]; if (!s) return true;
    for (let k = 0; k < s.length; k++) { this.bloc[this.i++] = s[k]; if (this.i === this.n) { this.port.postMessage(this.bloc, [this.bloc.buffer]); this.bloc = new Float32Array(this.n); this.i = 0; } }
    return true;
  }
});
