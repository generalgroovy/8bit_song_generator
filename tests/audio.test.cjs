const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const ChipAudio = require('../audio-engine.js');
const { RATE, Synth, renderWav } = ChipAudio;

function clip(tempo = 120) {
  const params = { tempo, bars: 1, swing: .25, echo: .22, crunch: .35, seed: 853,
    leadOn: true, bassOn: true, harmonyOn: true, drumsOn: true, leadWave: 'square', bassWave: 'triangle' };
  const empty = () => Array(16).fill(null);
  const loop = { totalSteps: 16, lead: empty(), bass: empty(), harmony: empty(), drums: empty() };
  loop.lead[2] = { midi: 69, len: 2, vel: .8 };
  loop.bass[15] = { midi: 38, len: 3, vel: .9 };
  loop.harmony[4] = [48, 52, 55];
  loop.drums[1] = { kick: true, snare: true, hat: true };
  return { params, loop };
}

async function samples(sequence, options) {
  const blob = await renderWav(sequence, options);
  return new Int16Array(await blob.arrayBuffer(), 44);
}

test('loop WAV rounds only at the bar line and includes ringing notes from the preceding pass', async () => {
  const c = clip(137), before = JSON.stringify(c);
  const loop = await samples([c], { loopable: true });
  assert.equal(loop.length, Math.round(RATE * 240 / 137));
  assert.ok(loop.slice(0, 1000).some(x => Math.abs(x) > 100), 'bass from step 16 crosses the loop boundary');
  assert.deepEqual(loop, await samples([c], { loopable: true }));
  assert.equal(JSON.stringify(c), before);
});

test('arrangement WAV equals the live step stream including swing and per-clip tempo, echo and crunch', async () => {
  const a = clip(97), b = clip(189);
  Object.assign(b.params, { echo: .45, crunch: .95, leadWave: 'sawtooth' });
  const pcm = await samples([a, b]);
  const synth = new Synth();
  let at = 0;
  for (const { params, loop } of [a, b]) {
    for (let step = 0; step < 16; step++) {
      for (const sample of synth.step(loop, params, step)) {
        const integer = Math.round(sample * (sample < 0 ? 32768 : 32767));
        if (pcm[at++] !== integer) assert.fail('Unexpected PCM sample at ' + (at - 1));
      }
    }
  }
  assert.equal(pcm.length, at + .6 * RATE);
  const firstHit = ChipAudio.stepFrames(a.params, 0) + ChipAudio.swingFrames(a.params, 1);
  assert.ok(pcm.subarray(0, firstHit).every(x => x === 0));
  assert.ok(pcm.subarray(firstHit, firstHit + 100).some(x => x !== 0));
  assert.equal(pcm.at(-1), 0);
});

test('seeded percussion, echo and crunch change PCM and muted layers emit silence', async () => {
  const c = clip(), normal = await samples([c]);
  for (const key of ['echo', 'crunch', 'seed']) {
    const changed = { ...c, params: { ...c.params, [key]: key === 'seed' ? 42 : 0 } };
    const pcm = await samples([changed]);
    assert.ok(pcm.some((x, i) => x !== normal[i]), key);
  }
  Object.assign(c.params, { leadOn: false, bassOn: false, drumsOn: false, harmonyOn: false });
  assert.ok((await samples([c], { loopable: true })).every(x => !x));
});

test('WAV export can be canceled at its first yield and restarted', async () => {
  const controller = new AbortController();
  const pending = renderWav([clip()], { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.ok((await renderWav([clip()])).size > 44);
});

test('the visual follows swung audio onsets, stays on the audible clip, and skips a stalled timer backlog', () => {
  const appSource = readFileSync(require('node:path').join(__dirname, '..', 'app.js'), 'utf8');
  const clock = { currentTime: 0 }, played = [];
  const state = { audio: { ctx: clock }, isPlaying: true, playMode: 'timeline', timeline: [clip(), clip()],
    nextStepTime: .05, visualQueue: [], audibleStep: 15, stepIndex: 15 };
  const ctx = vm.createContext({ state, ChipAudio, ui: { currentBar: {}, currentStep: {} },
    playLoopStep(loop, params, localStep, when) { played.push({ localStep, when }); },
    refreshPreview() {}, renderStepGrids() {}, renderTimeline() {} });
  vm.runInContext(appSource.slice(appSource.indexOf('function getSequence()'), appSource.indexOf('function playLoopStep(')), ctx);
  vm.runInContext(appSource.slice(appSource.indexOf('function scheduleAhead()'), appSource.indexOf('function startTransportLoop()')), ctx);
  const tick = time => { clock.currentTime = time; vm.runInContext('scheduleAhead();transportTick()', ctx); };
  tick(0);
  tick(.06);
  assert.equal(played.length, 2);
  assert.equal(state.activeTimelineClipIndex, 0);
  tick(.176);
  assert.equal(state.activeTimelineClipIndex, 1);
  tick(.32);
  assert.equal(state.currentStepInBar, 0);
  tick(.332);
  assert.equal(state.currentStepInBar, 1);
  const before = played.length;
  tick(3600.11);
  assert.ok(played.length - before <= 2);
  assert.ok(played.slice(before).every(x => x.when >= clock.currentTime));
  assert.ok(state.visualQueue.length <= 2);
});
