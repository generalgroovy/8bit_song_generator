/* Standard MIDI File format 1. Input is a sequence of validated project clips. */
(function(root) {
  'use strict';
  const PPQ = 960;
  const STEP = PPQ / 4;
  const attack = vel => vel > 0 ? Math.max(1, Math.round(vel * 127)) : 0;

  // MIDI delta times store seven bits per byte, most significant group first.
  function variable(value) {
    const bytes = [value & 127];
    while ((value >>>= 7)) bytes.unshift(128 | (value & 127));
    return bytes;
  }

  class Track {
    constructor(name, channel) {
      this.channel = channel;
      this.bytes = [];
      this.position = 0;
      this.events = [];
      this.releases = new Map();
      this.text(0, 0x03, name);
    }

    text(tick, type, text) {
      const bytes = new TextEncoder().encode(text);
      this.write(tick, 0xff, type, ...variable(bytes.length), ...bytes);
    }

    write(tick, ...data) {
      this.bytes.push(...variable(tick - this.position), ...data);
      this.position = tick;
    }

    program(tick, value) {
      if (value !== this.patch) this.write(tick, 0xc0 | this.channel, value);
      this.patch = value;
    }

    note(tick, pitch, duration, velocity) {
      if (velocity === 0) return;
      if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127) throw Error('Invalid MIDI pitch.');
      // Releasing an overlapping note after its retrigger could silence the newer one.
      const previous = this.releases.get(pitch);
      if (previous && previous.tick > tick) previous.tick = tick;
      const release = {tick: tick + Math.round(duration), status: 0x80 | this.channel, pitch, velocity: 0};
      this.events.push({tick, status: 0x90 | this.channel, pitch, velocity}, release);
      this.releases.set(pitch, release);
    }

    finishClip(end) {
      // A stable sort puts a retrigger after the matching note-off. Flush per clip
      // to bound the pending events and release voices before instrument changes.
      this.events.sort((a, b) => a.tick - b.tick);
      for (const event of this.events) {
        this.write(Math.min(end, event.tick), event.status, event.pitch, event.velocity);
      }
      this.events.length = 0;
      this.releases.clear();
    }
  }

  function encode(sequence) {
    if (!Array.isArray(sequence) || !sequence.length) throw Error('Add a clip before exporting MIDI.');
    const tempo = new Track('Tempo');
    const lead = new Track('Lead', 0), bass = new Track('Bass', 1);
    const harmony = new Track('Harmony', 2), drums = new Track('Drums', 9);
    const tracks = [tempo, lead, bass, harmony, drums];
    tempo.write(0, 0xff, 0x58, 4, 4, 2, 24, 8); // 4/4
    let start = 0;
    for (const [index, {name, params: p, loop}] of sequence.entries()) {
      const end = start + loop.totalSteps * STEP;
      const micros = Math.round(60_000_000 / p.tempo);
      tempo.write(start, 0xff, 0x51, 3, micros >> 16, (micros >> 8) & 255, micros & 255);
      if (sequence.length > 1) tempo.text(start, 0x06, name || 'Clip ' + (index + 1));

      // General MIDI program numbers on the wire are zero-based. Patches are
      // approximations. The receiving instrument supplies the final timbre.
      if (p.leadOn) lead.program(start, {square: 80, sawtooth: 81, triangle: 79}[p.leadWave]);
      if (p.bassOn) bass.program(start, p.bassWave === 'sawtooth' ? 39 : 38);
      if (p.harmonyOn) harmony.program(start, 80);

      const ticksPerSecond = PPQ * p.tempo / 60;
      for (let i = 0; i < loop.totalSteps; i++) {
        const tick = start + i * STEP + (i % 2 ? Math.round(p.swing * STEP) : 0);
        const l = loop.lead[i], b = loop.bass[i], chord = loop.harmony[i], d = loop.drums[i];
        if (p.leadOn && l) lead.note(tick, l.midi, STEP * l.len * .92, attack(l.vel));
        if (p.bassOn && b) bass.note(tick, b.midi, STEP * b.len * 1.35, attack(b.vel));
        if (p.harmonyOn && chord) {
          for (const pitch of new Set(chord)) harmony.note(tick, pitch, STEP * 6.5, pitch === chord[0] ? 48 : 36);
        }
        if (p.drumsOn && d) {
          if (d.kick) drums.note(tick, 36, .14 * ticksPerSecond, 112);
          if (d.snare) drums.note(tick, 38, .11 * ticksPerSecond, 96);
          if (d.hat) drums.note(tick, 42, .035 * ticksPerSecond, 68);
        }
      }
      for (const track of tracks) track.finishClip(end);
      start = end;
    }
    for (const track of tracks) track.write(start, 0xff, 0x2f, 0);

    // Write chunk lengths big-endian without spreading a whole track on the stack.
    const output = new Uint8Array(14 + tracks.reduce((size, track) => size + 8 + track.bytes.length, 0));
    output.set([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, tracks.length, PPQ >> 8, PPQ & 255]);
    const view = new DataView(output.buffer);
    let offset = 14;
    for (const {bytes} of tracks) {
      output.set([0x4d, 0x54, 0x72, 0x6b], offset);
      view.setUint32(offset + 4, bytes.length);
      output.set(bytes, offset + 8);
      offset += 8 + bytes.length;
    }
    return output;
  }

  const api = {encode};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MusicMidi = api;
})(globalThis);
