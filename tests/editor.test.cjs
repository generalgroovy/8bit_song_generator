const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {SCALES, NOTES, PRESETS, noteNameFromMidi, generateLoopFromParams: compose} = require('../composer.js');
const Project = require('../project-state.js');
const {parseChord, copyBar, pasteBar} = require('../sequencer.js');

const scales = Object.keys(SCALES);
const switches = {leadOn: true, bassOn: true, drumsOn: true, harmonyOn: true};
const defaults = {key: 'C', scale: 'minor', tempo: 120, bars: 4, swing: .08, density: .68,
  variation: .46, octave: 4, arpBias: .42, echo: .14, crunch: .35, seed: 4312,
  leadWave: 'square', bassWave: 'triangle', ...switches};

function project(params, loop = compose(params)) {
  return {format: '8bit-music', version: 1, name: 'Editor', playMode: 'loop',
    params, loop, savedLoops: [], timeline: []};
}

test('classic seeds match complete valid loops from 7bb1f3c with or without a form field', () => {
  // Snapshots of JSON.stringify(generateLoopFromParams(params)) from that commit.
  // Keep the historical generator and a Git checkout out of the test runtime.
  const snapshots = [
    [{}, '10b89a5172bc1b188e3102e815b3e84bcc3e4c3d963a8a4219685271aa6654b2'],
    [{key: 'F#', scale: 'hirajoshi', seed: 108, bars: 8, octave: 6}, '191a1727d0700273f40dddd1f25c9322d2fee9105b9a0e1a0b66fe08d0eb0157'],
    [{key: 'A', scale: 'locrian', seed: 355, bars: 2, octave: 3}, '53902ff93bb460b7e0df7559a46b4a43ec765e399c25f734400f2d30ead206ea']
  ];
  for (const [settings, expected] of snapshots) {
    const p = project({...defaults, ...settings});
    assert.equal(createHash('sha256').update(JSON.stringify(p.loop)).digest('hex'), expected);
    assert.deepEqual(compose({...p.params, form: 'free'}), p.loop);
    assert.deepEqual(Project.parse(Project.serialize(p, scales), scales), p);
  }
  const invalid = project(defaults);
  invalid.params = {...defaults, form: 'unknown'};
  assert.throws(() => Project.validate(invalid, scales), /form/);
});

test('seed 133 folds the old MIDI 128 lead down an octave and remains saveable', () => {
  const p = project({...defaults, key: 'B', scale: 'major', octave: 6, bars: 8,
    density: 1, variation: 1, seed: 133});
  assert.deepEqual(p.loop.lead[39], {midi: 116, len: 1, vel: .74});
  assert.deepEqual(Project.parse(Project.serialize(p, scales), scales), p);
});

test('all 31 scales produce portable loops at register extremes, with in-scale phrase harmony', () => {
  assert.equal(scales.length, 31);
  for (const scale of scales) for (const [key, octave] of [['C',3], ['B',6]]) {
    const classes = new Set(SCALES[scale].map(n => (n + NOTES.indexOf(key)) % 12));
    for (const form of ['free', 'hook', 'answer']) {
      const p = project({...defaults, scale, key, octave, form, density: 1, variation: 1, bars: 8, seed: 5});
      Project.validate(p, scales);
      const pitches = [...p.loop.lead, ...p.loop.bass].filter(Boolean).map(note => note.midi);
      if (form !== 'free') pitches.push(...p.loop.harmony.filter(Boolean).flat());
      assert.ok(pitches.every(midi => classes.has(midi % 12)), [scale, key, form].join(' '));
    }
  }
});

test('Hook and Answer repeat each four-bar phrase independently, shifting pitches by scale degree', () => {
  const params = {...defaults, key: 'F#', scale: 'pentatonic_minor', bars: 8};
  const progression = [4, 1, 0, 3, 0, 4, 3, 2];
  const classic = compose(params, progression);
  const scale = SCALES[params.scale];
  const degree = note => scale.indexOf((note.midi + 12 - NOTES.indexOf(params.key)) % 12);
  for (const form of ['hook', 'answer']) {
    const loop = compose({...params, form}, progression);
    for (const track of ['progression', 'bass', 'drums']) assert.deepEqual(loop[track], classic[track]);
    // Triples specify the source bar, destination bar and number of repeated steps.
    const repeats = form === 'hook' ? [[0,1,12],[0,3,16]] : [[0,2,16],[1,3,12]];
    for (const start of [0,4]) for (const [from,to,count] of repeats) {
      const target = 16 * (start + to), source = 16 * (start + from);
      const delta = progression[start + to] - progression[start + from];
      for (let i = 0; i < count; i++) {
        const note = classic.lead[source + i], replay = loop.lead[target + i];
        if (!note) assert.equal(replay, null);
        else {
          assert.deepEqual([replay.len, replay.vel], [note.len, note.vel]);
          assert.equal(degree(replay), (degree(note) + delta + scale.length) % scale.length);
        }
      }
      assert.deepEqual(loop.lead.slice(target + count, target + 16), classic.lead.slice(target + count, target + 16));
    }
  }
});

test('presets supply complete, distinct, reproducible project settings', () => {
  const patterns = new Set();
  for (const {name, ...recipe} of PRESETS) {
    const p = project({...recipe, ...switches});
    const restored = Project.parse(Project.serialize(p, scales), scales);
    assert.deepEqual(restored, p, name);
    assert.deepEqual(compose(restored.params), restored.loop, name);
    patterns.add(JSON.stringify(p.loop.lead));
  }
  assert.ok(PRESETS.length > 0);
  assert.equal(patterns.size, PRESETS.length);
});

test('dense 64 + 64 clip backup stays below the byte cap and reimports independent copies', () => {
  const p = project({...defaults, form: 'answer', bars: 8});
  p.loop.lead.fill({midi: 127, len: 16, vel: .86});
  p.loop.bass.fill({midi: 36, len: 2, vel: .74});
  p.loop.harmony.fill([48,52,55,59,61,65,68,72]);
  p.loop.drums.fill({kick: true, snare: true, hat: true});
  for (const list of [p.savedLoops, p.timeline]) {
    for (let i = 0; i < 64; i++) list.push({id: 'clip' + i, name: '♯'.repeat(120), params: p.params, loop: p.loop});
  }
  assert.ok(Buffer.byteLength(JSON.stringify(p, null, 2)) > Project.MAX_BYTES);
  const text = Project.serialize(p, scales);
  assert.ok(Buffer.byteLength(text) <= Project.MAX_BYTES);
  const restored = Project.parse(text, scales);
  assert.deepEqual(restored, p);
  restored.timeline[63].loop.harmony[127][0] = 0;
  assert.equal(restored.savedLoops[63].loop.harmony[127][0], 48);
  assert.equal(restored.loop.harmony[127][0], 48);
});

test('chords round-trip all MIDI labels and reject invalid spelling, register and size', () => {
  for (let n = 0; n < 128; n++) assert.deepEqual(parseChord(noteNameFromMidi(n)), [n]);
  assert.deepEqual(parseChord(' C-1, F#3 bb4, G9 '), [0, 54, 70, 127]);
  assert.equal(parseChord('C4 D4 E4 F4 G4 A4 B4 C5').length, 8);
  for (const bad of ['', 'F#', 'H4', 'Cb-1', 'G#9', 'C4.5', 'C4 D4 E4 F4 G4 A4 B4 C5 D5']) {
    assert.throws(() => parseChord(bad));
  }
});

test('clipboard snapshots all four layers and pastes without shared notes or progression changes', () => {
  const loop = compose(defaults);
  loop.lead[0] = {midi: 81, len: 4, vel: .555};
  const original = structuredClone(loop);
  const clipboard = copyBar(loop, 0);
  loop.lead[0].midi = 40;
  assert.equal(clipboard.lead[0].midi, 81);
  pasteBar(loop, 1, clipboard);
  pasteBar(loop, 3, clipboard);
  assert.deepEqual(copyBar(loop, 1), copyBar(original, 0));
  assert.deepEqual(copyBar(loop, 2), copyBar(original, 2));
  assert.deepEqual(loop.progression, original.progression);
  loop.harmony[16][0] = 0;
  loop.drums[16].kick = false;
  loop.bass[16].len = 16;
  loop.lead[16] = null;
  assert.deepEqual(copyBar(loop, 3), copyBar(original, 0));
  assert.deepEqual(clipboard, copyBar(original, 0));
  Project.validate(project(defaults, loop), scales);
});
