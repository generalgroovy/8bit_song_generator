const {test} = require('node:test');
const assert = require('node:assert/strict');
const {encode} = require('../midi.js');

function clip(overrides = {}) {
  const empty = () => Array(16).fill(null);
  return {
    params: {tempo: 120, swing: .25, leadWave: 'square', bassWave: 'triangle',
      leadOn: true, bassOn: true, harmonyOn: true, drumsOn: true, ...overrides},
    loop: {totalSteps: 16, lead: empty(), bass: empty(), harmony: empty(),
      drums: Array.from({length: 16}, () => ({kick: false, snare: false, hat: false}))}
  };
}

// Read the actual byte stream independently, including chunk boundaries,
// variable-length deltas and paired releases. No production decoder is needed.
function decode(bytes, expectedTicks) {
  assert.ok(bytes instanceof Uint8Array);
  const file = Buffer.from(bytes);
  assert.equal(file.subarray(0, 14).toString('hex'), '4d546864000000060001000503c0');
  let pos = 14;
  function number() {
    let result = 0;
    for (let n = 0; n < 4; n++) {
      const byte = file.readUInt8(pos++);
      result = 128 * result + (byte & 127);
      if (byte < 128) return result;
    }
    assert.fail('Overlong MIDI quantity');
  }
  const tracks = [];
  for (let i = 0; i < 5; i++) {
    assert.equal(file.toString('ascii', pos, pos + 4), 'MTrk');
    const end = pos + 8 + file.readUInt32BE(pos + 4);
    pos += 8;
    const events = [], active = new Set();
    let tick = 0;
    while (pos < end) {
      tick += number();
      const status = file.readUInt8(pos++);
      if (status === 0xff) {
        const type = file.readUInt8(pos++), length = number();
        events.push([tick, type, file.subarray(pos, pos + length)]);
        pos += length;
        if (type === 0x2f) break;
      } else {
        const pitch = file.readUInt8(pos++);
        assert.ok(pitch < 128);
        const kind = status >> 4;
        if (kind === 12) {
          events.push([tick, status, pitch]);
          continue;
        }
        const velocity = file.readUInt8(pos++);
        assert.ok(velocity < 128);
        if (kind === 9) {
          assert.ok(!active.has(pitch) && velocity > 0);
          active.add(pitch);
        } else {
          assert.equal(kind, 8);
          assert.ok(active.delete(pitch));
        }
        events.push([tick, status, pitch, velocity]);
      }
    }
    assert.equal(pos, end);
    assert.equal(active.size, 0);
    assert.deepEqual(events.at(-1), [expectedTicks, 0x2f, Buffer.alloc(0)]);
    tracks.push(events);
  }
  assert.equal(pos, file.length);
  return tracks;
}

test('MIDI exports exact notes, velocity, swing, gates, unique chord pitches and GM drums', () => {
  const source = clip(), {loop} = source;
  loop.lead[1] = {midi: 127, len: 2, vel: .5};
  loop.lead[2] = {midi: 0, len: 1, vel: 0};
  loop.bass[0] = {midi: 0, len: 2, vel: 1};
  loop.harmony[2] = [60, 67, 60];
  loop.drums[1] = {kick: true, snare: true, hat: true};
  const before = JSON.stringify(source);
  const bytes = encode([source]);
  assert.equal(JSON.stringify(source), before);
  assert.deepEqual(encode([source]), bytes);
  const tracks = decode(bytes, 3840);
  assert.deepEqual(tracks.map(track => track[0][2].toString()), ['Tempo','Lead','Bass','Harmony','Drums']);
  const [tempo, lead, bass, harmony, drums] = tracks;
  assert.deepEqual([...tempo[1][2]], [4, 2, 24, 8]);
  assert.deepEqual(lead.slice(1, -1), [[0, 0xc0, 80], [300, 0x90, 127, 64], [742, 0x80, 127, 0]]);
  assert.deepEqual(bass.slice(2, -1), [[0, 0x91, 0, 127], [648, 0x81, 0, 0]]);
  assert.deepEqual(harmony.slice(2, -1).map(e => e.slice(0, 3)),
    [[480, 0x92, 60], [480, 0x92, 67], [2040, 0x82, 60], [2040, 0x82, 67]]);
  assert.deepEqual(drums.slice(1, 4).map(e => e.slice(0, 3)), [[300, 0x99, 36], [300, 0x99, 38], [300, 0x99, 42]]);
});

test('MIDI tempo map and markers align across clips, with releases before retriggers and patch changes', () => {
  const a = clip(), b = clip({tempo: 75, swing: .35, leadWave: 'sawtooth'});
  a.name = 'Verse';
  b.name = '♯'.repeat(120);
  a.loop.lead[14] = a.loop.lead[15] = b.loop.lead[0] = {midi: 90, len: 16, vel: .001};
  b.loop.drums[15].kick = true;
  const [tempo, lead, , , drums] = decode(encode([a,b]), 7680);
  assert.deepEqual(tempo.filter(e => e[1] === 0x51).map(([time,,data]) => [time, data.readUIntBE(0, 3)]),
    [[0, 500000], [3840, 800000]]);
  assert.deepEqual(tempo.filter(e => e[1] === 6).map(([time,,text]) => [time, text.toString()]),
    [[0, a.name], [3840, b.name]]);
  assert.deepEqual(lead.slice(2, -1), [
    [3360, 0x90, 90, 1], [3660, 0x80, 90, 0], [3660, 0x90, 90, 1],
    [3840, 0x80, 90, 0], [3840, 0xc0, 81], [3840, 0x90, 90, 1], [7373, 0x80, 90, 0]
  ]);
  assert.equal(drums[1][0], 7524);
  assert.equal(drums[2][0], 7680);
});

test('MIDI preserves long silent spans and respects all layer switches', () => {
  const muted = clip({leadOn: false, bassOn: false, drumsOn: false, harmonyOn: false});
  muted.loop.lead[0] = muted.loop.bass[0] = {midi: 42, len: 1, vel: 1};
  muted.loop.harmony[0] = [60, 64, 67];
  muted.loop.drums[0].hat = true;
  const tracks = decode(encode(Array(64).fill(muted)), 64 * 3840);
  for (const track of tracks.slice(1)) assert.equal(track.length, 2);
  assert.throws(() => encode([]), /clip/);
  const invalid = clip();
  invalid.loop.lead[0] = {midi: 128, len: 1, vel: 1};
  assert.throws(() => encode([invalid]), /pitch/);
});
