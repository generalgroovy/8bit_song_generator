/* One streaming synth for Web Audio playback and mono PCM downloads. */
(function (root) {
  'use strict';
  const RATE = 44100;
  const TAU = 2 * Math.PI;
  const frameAt = (p, step) => Math.round(step * 15 * RATE / p.tempo);
  const stepFrames = (p, step) => frameAt(p, step + 1) - frameAt(p, step);
  const swingFrames = (p, step) => step % 2 ? Math.round(p.swing * 15 * RATE / p.tempo) : 0;

  // Second-order polynomial step correction softens aliasing at pulse and saw edges.
  function edge(phase, increment) {
    if (phase < increment) return -((phase / increment - 1) ** 2);
    if (phase > 1 - increment) return ((phase - 1) / increment + 1) ** 2;
    return 0;
  }

  function tone(buffer, at, midi, seconds, wave, peak, glide = false) {
    if (peak <= 0) return;
    const length = Math.round(seconds * RATE), attack = Math.round(.006 * RATE);
    let increment = 440 * 2 ** ((midi - 69) / 12) / RATE;
    const bend = glide ? -.003 * increment / length : 0;
    const rise = 1000 ** (1 / attack), fall = .001 ** (1 / (length - attack));
    let phase = 0, gain = peak * .001;
    for (let i = 0; i < length; i++) {
      let sample;
      if (wave === 'triangle') sample = 1 - 4 * Math.abs(phase - .5);
      else if (wave === 'sawtooth') sample = 2 * phase - 1 - edge(phase, increment);
      else {
        const half = phase < .5 ? phase + .5 : phase - .5;
        sample = (phase < .5 ? 1 : -1) + edge(phase, increment) - edge(half, increment);
      }
      buffer[at] += gain * sample;
      if (++at === buffer.length) at = 0;
      phase += increment;
      if (phase >= 1) phase--;
      increment += bend;
      gain *= i < attack ? rise : fall;
    }
  }

  function kick(buffer, at) {
    const bend = (42 / 130) ** (1 / (.09 * RATE)), fall = .0004 ** (1 / (.12 * RATE));
    let phase = 0, freq = 130, gain = .25;
    for (let i = 0; i < .12 * RATE; i++) {
      buffer[at] += gain * Math.sin(phase);
      if (++at === buffer.length) at = 0;
      phase += TAU * freq / RATE;
      freq = Math.max(42, freq * bend);
      gain *= fall;
    }
  }

  function noise(buffer, at, seed, freq, seconds, gain) {
    // Independent seeded hits and a band-pass biquad (Q = 1).
    let random = (seed ^ freq) || 1, x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    const w = TAU * freq / RATE, alpha = Math.sin(w) / 2;
    const a = 2 * Math.cos(w), b = 1 - alpha, c = 1 / (1 + alpha);
    const fall = .001 ** (1 / (seconds * RATE));
    for (let i = 0; i < seconds * RATE; i++) {
      random ^= random << 13;
      random ^= random >>> 17;
      random ^= random << 5;
      const x = random / 2147483648;
      const y = (alpha * (x - x2) + a * y1 - b * y2) * c;
      x2 = x1; x1 = x; y2 = y1; y1 = y;
      buffer[at] += gain * y;
      if (++at === buffer.length) at = 0;
      gain *= fall;
    }
  }

  class Synth {
    constructor() {
      // The longest legal bass note plus swing spans under five seconds at 70 BPM.
      this.notes = new Float32Array(5 * RATE);
      this.delay = new Float32Array(Math.round(.3 * RATE) + 1);
      this.cursor = this.write = this.low = this.phase = this.held = 0;
    }

    step(loop, p, step) {
      const at = (this.cursor + swingFrames(p, step)) % this.notes.length;
      const beat = 15 / p.tempo;
      const lead = loop.lead[step], bass = loop.bass[step], chord = loop.harmony[step], drums = loop.drums[step];
      if (p.leadOn && lead) tone(this.notes, at, lead.midi, beat * lead.len * .92, p.leadWave, .12 * lead.vel, true);
      if (p.bassOn && bass) tone(this.notes, at, bass.midi, beat * bass.len * 1.35, p.bassWave, .14 * bass.vel);
      if (p.harmonyOn && chord) chord.forEach((midi, i) =>
        tone(this.notes, at, midi, beat * 6.5, i ? 'square' : 'triangle', i ? .022 : .03));
      if (p.drumsOn && drums) {
        const seed = p.seed ^ Math.imul(step + 1, 0x9e3779b9);
        if (drums.kick) kick(this.notes, at);
        if (drums.snare) noise(this.notes, at, seed, 1800, .11, .11);
        if (drums.hat) noise(this.notes, at, seed, 6000, .035, .05);
      }
      // Restart the sample-hold clock on each downbeat of the clip for repeatable joins.
      if (!step) this.phase = 0;
      return this.mix(p, stepFrames(p, step));
    }

    mix(p, frames) {
      const output = new Float32Array(frames), { notes, delay } = this;
      const lag = Math.round(Math.min(.3, 30 / p.tempo) * RATE);
      const feedback = .15 + p.echo * .55;
      const cutoff = 3500 + (1 - p.crunch) * 4200;
      const smoothing = 1 - Math.exp(-TAU * cutoff / RATE);
      const levels = 2 ** Math.round(16 - 12 * p.crunch), speed = 1 - .88 * p.crunch;
      let read = (this.write + delay.length - lag) % delay.length;
      for (let i = 0; i < frames; i++) {
        const dry = notes[this.cursor] * .82, echo = delay[read];
        notes[this.cursor] = 0;
        delay[this.write] = dry + feedback * echo;
        if (++this.cursor === notes.length) this.cursor = 0;
        if (++this.write === delay.length) this.write = 0;
        if (++read === delay.length) read = 0;
        this.low += smoothing * (dry + p.echo * echo - this.low);
        this.phase += speed;
        if (this.phase >= 1) {
          this.phase--;
          this.held = Math.round(this.low * levels) / levels;
        }
        output[i] = Math.max(-1, Math.min(1, this.held * .72));
      }
      return output;
    }
  }

  function wavBuffer(frames) {
    const wav = new DataView(new ArrayBuffer(44 + 2 * frames));
    function text(at, value) {
      for (let i = 0; i < value.length; i++) wav.setUint8(at + i, value.charCodeAt(i));
    }
    text(0, 'RIFF'); wav.setUint32(4, 36 + 2 * frames, true);
    text(8, 'WAVEfmt '); wav.setUint32(16, 16, true);
    wav.setUint16(20, 1, true); wav.setUint16(22, 1, true);
    wav.setUint32(24, RATE, true); wav.setUint32(28, 2 * RATE, true);
    wav.setUint16(32, 2, true); wav.setUint16(34, 16, true);
    text(36, 'data'); wav.setUint32(40, 2 * frames, true);
    return wav;
  }

  async function renderWav(sequence, { loopable = false, signal, progress } = {}) {
    if (!sequence.length || (loopable && sequence.length !== 1)) throw Error('Choose a loop or arrangement to export.');
    const seconds = sequence.reduce((sum, c) => sum + c.loop.totalSteps * 15 / c.params.tempo, 0);
    if (seconds > 600 + 1e-9) throw Error('WAV export is limited to ten minutes. Save the project, then export a shorter arrangement.');
    if (!Number.isFinite(seconds) || seconds <= 0) throw Error('Invalid WAV duration.');
    signal?.throwIfAborted();
    const tail = loopable ? 0 : Math.round(.6 * RATE);
    const frames = sequence.reduce((sum, c) => sum + frameAt(c.params, c.loop.totalSteps), tail);
    const wav = wavBuffer(frames), synth = new Synth();
    let offset = 0, deadline = 0;
    function write(samples) {
      for (const sample of samples) {
        wav.setInt16(44 + offset++ * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
      }
    }
    for (const { loop, params } of sequence) {
      // Warm only the previous tail. Nine seconds covers the longest held note
      // plus more than 12 repeats at maximum echo, even for one-bar loops.
      const warmup = loopable ? Math.ceil(9 * params.tempo / 15) : 0;
      for (let i = -warmup; i < loop.totalSteps; i++) {
        if (performance.now() >= deadline) {
          progress?.(offset / frames);
          await new Promise(resolve => setTimeout(resolve, 0));
          signal?.throwIfAborted();
          deadline = performance.now() + 8;
        }
        const step = ((i % loop.totalSteps) + loop.totalSteps) % loop.totalSteps;
        const samples = synth.step(loop, params, step);
        if (i >= 0) write(samples);
      }
    }
    if (tail) {
      const samples = synth.mix(sequence.at(-1).params, tail);
      const fade = Math.round(.01 * RATE);
      for (let i = 0; i < fade; i++) samples[tail - 1 - i] *= i / fade;
      write(samples);
    }
    progress?.(1);
    signal?.throwIfAborted();
    return new Blob([wav], { type: 'audio/wav' });
  }

  const api = { RATE, Synth, renderWav, stepFrames, swingFrames };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ChipAudio = api;
})(globalThis);
