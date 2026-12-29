// Independent editor acceptance check. Each run uses a temporary browser profile.
// LIVE_URL targets an existing deployment. STUDIO_WIDTHS=1366,390 adds touch coverage.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium, localServer } from './browser-support.mjs';

const output = new URL('../test-results/', import.meta.url);
const draftKey = '8bit-music.current.v1';
const widths = (process.env.STUDIO_WIDTHS || '1366').split(',').map(Number);
const report = [];
await mkdir(output, { recursive: true });

async function download(page, selector) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
  assert.equal(await file.failure(), null);
  return readFile(await file.path());
}

function checkWav(data, frames) {
  assert.equal(data.toString('ascii', 0, 4), 'RIFF');
  assert.equal(data.toString('ascii', 8, 12), 'WAVE');
  assert.equal(data.readUInt32LE(24), 44100);
  assert.equal(data.readUInt16LE(22), 1);
  assert.equal(data.readUInt16LE(34), 16);
  assert.equal(data.readUInt32LE(40), frames * 2);
  assert.equal(data.length, 44 + frames * 2);
  assert.ok(data.subarray(44).some(byte => byte !== 0), 'Silent WAV');
}

function checkMidi(data) {
  assert.equal(data.toString('ascii', 0, 4), 'MThd');
  assert.equal(data.readUInt16BE(8), 1);
  assert.equal(data.readUInt16BE(10), 5);
  assert.ok(data.includes(Buffer.from([0x90, 73, 127])), 'Edited lead note missing in MIDI');
}

async function editor(page) {
  const initial = await page.evaluate(() => captureProject());
  await page.selectOption('#presetSelect', '0');
  assert.equal(await page.inputValue('#formSelect'), 'hook');
  assert.notDeepEqual(await page.evaluate(() => state.loop), initial.loop);
  await page.click('#undoProjectBtn');
  assert.deepEqual(await page.evaluate(() => captureProject()), initial);

  // Reach an offscreen bar and a pitched step with keyboard navigation.
  await page.getByRole('button', { name: 'Show bar 4' }).click();
  await page.locator('#leadSteps button').first().focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  assert.match(await page.textContent('#editTitle'), /Bar 4.*Step 2/);
  await page.selectOption('#pitch', '73');
  await page.selectOption('#noteLength', '4');
  await page.locator('#velocity').press('End');
  await page.click('#listenBtn');
  await page.waitForFunction(() => previewSource?.buffer.getChannelData(0).some(sample => Math.abs(sample) > .001));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !ui.noteDialog.open && previewSource === null);
  assert.deepEqual(await page.evaluate(() => captureProject()), initial, 'Canceled preview edited the project');

  await page.locator('#leadSteps button').nth(1).click();
  await page.selectOption('#pitch', '73');
  await page.selectOption('#noteLength', '4');
  await page.locator('#velocity').press('End');
  await page.click('#applyBtn');
  const lead = { midi: 73, len: 4, vel: 1 };
  assert.deepEqual(await page.evaluate(() => state.loop.lead[49]), lead);
  await page.locator('#leadSteps button').nth(1).press('Delete');
  assert.equal(await page.evaluate(() => state.loop.lead[49]), null);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await page.evaluate(() => state.loop.lead[49]), lead);

  await page.locator('#harmonySteps button').nth(2).click();
  await page.fill('#chord', 'C4 Eb4 G');
  await page.click('#applyBtn');
  assert.match(await page.textContent('#noteError'), /octave/i);
  assert.deepEqual(await page.evaluate(() => state.loop.harmony[50]), initial.loop.harmony[50]);
  await page.fill('#chord', 'C4, Eb4 G4');
  await page.click('#applyBtn');
  assert.deepEqual(await page.evaluate(() => state.loop.harmony[50]), [60, 63, 67]);
  const drum = page.locator('#snareSteps button').nth(3);
  const old = initial.loop.drums[51];
  await drum.click();
  assert.equal(await drum.getAttribute('aria-pressed'), String(!old.snare));
  assert.deepEqual(await page.evaluate(() => state.loop.drums[51]), { ...old, snare: !old.snare });

  await page.click('#copyBar');
  await page.getByRole('button', { name: 'Show bar 2' }).click();
  const before = await page.evaluate(() => state.loop);
  await page.click('#pasteBar');
  const after = await page.evaluate(() => state.loop);
  for (const track of ['lead', 'bass', 'harmony', 'drums']) {
    assert.deepEqual(after[track].slice(16, 32), before[track].slice(48));
    assert.deepEqual(after[track].slice(0, 16), before[track].slice(0, 16));
    assert.deepEqual(after[track].slice(32), before[track].slice(32));
  }
  await page.click('#undoProjectBtn');
  assert.deepEqual(await page.evaluate(() => state.loop), before);
  await page.click('#redoProjectBtn');
  assert.deepEqual(await page.evaluate(() => state.loop), after);
}

async function playback(page) {
  await page.getByRole('button', { name: 'Show bar 4' }).click();
  await page.click('#songTitle');
  await page.keyboard.press('Space');
  await page.waitForFunction(() => {
    if (!state.isPlaying || state.currentBar !== 1) return false;
    const analyser = state.audio.analyser, bins = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(bins);
    return bins.some(x => x > 0);
  });
  assert.match(await page.locator('#leadSteps button').first().getAttribute('aria-label'), /bar 4/);
  assert.equal(await page.getAttribute('#followBtn', 'aria-pressed'), 'false');
  await page.click('#followBtn');
  await page.waitForFunction(() => ui.followBtn.getAttribute('aria-pressed') === 'true'
    && ui.grid.querySelectorAll('button.playing').length === 6
    && ui.grid.querySelector('button').title.includes('bar ' + (state.currentBar + 1) + ','));
  await page.click('#stopBtn');
  assert.equal(await page.evaluate(() => state.audio.sources.size), 0);
}

async function repeatBar(page) {
  await page.getByRole('button', { name: 'Show bar 3' }).click();
  await page.click('#repeatBtn');
  assert.match(await page.textContent('#playBtn'), /Play bar/);
  await page.click('#playBtn');
  await page.waitForFunction(() => state.currentBar === 2 && state.currentStepInBar >= 13);
  await page.waitForFunction(() => state.currentBar === 2 && state.currentStepInBar < 8);
  assert.equal(await page.evaluate(() => state.visualQueue.every(item => item.step >= 32 && item.step < 48)), true);
  await page.getByRole('button', { name: 'Show bar 2' }).click();
  await page.waitForFunction(() => state.currentBar === 1);
  await page.click('#stopBtn');
  await page.click('#followBtn');
  assert.equal(await page.getAttribute('#repeatBtn', 'aria-pressed'), 'false');
  if (await page.isVisible('#nextSteps')) {
    await page.click('#nextSteps');
    await page.waitForFunction(() => ui.gridWrap.scrollLeft > 50);
    await page.click('#previousSteps');
    await page.waitForFunction(() => ui.gridWrap.scrollLeft < 3);
  }
}

async function arrange(page) {
  await page.fill('#loopNameInput', 'Pulse');
  await page.click('#saveLoopBtn');
  await page.getByRole('button', { name: 'Add to arrangement' }).click();
  const saved = await page.evaluate(() => state.loop);
  await page.locator('#kickSteps button').first().click();
  const edited = await page.evaluate(() => captureProject());
  assert.notDeepEqual(edited.loop.drums, saved.drums);
  assert.deepEqual(edited.savedLoops[0].loop, saved);
  assert.deepEqual(edited.timeline[0].loop, saved);
  await page.fill('#loopNameInput', 'Shift');
  await page.locator('#tempoRange').press('ArrowRight');
  await page.click('#saveLoopBtn');
  await page.getByRole('button', { name: 'Add to arrangement' }).first().click();
  await page.getByRole('button', { name: 'Play arrangement from Shift' }).click();
  await page.waitForFunction(() => state.isPlaying && state.activeTimelineClipIndex === 1);
  const readOnly = page.locator('#leadSteps button').first();
  assert.equal(await readOnly.getAttribute('aria-disabled'), 'true');
  await readOnly.press('Enter');
  assert.equal(await page.locator('#noteDialog').isVisible(), false);
  await page.click('#stopBtn');
  await page.locator('label').filter({ has: page.locator('#modeLoop') }).click();
  assert.deepEqual(await page.evaluate(() => state.loop), edited.loop);
  assert.deepEqual(await page.evaluate(() => state.timeline.map(c => c.name)), ['Pulse', 'Shift']);
}

async function exportsAndRecovery(page) {
  const frames = c => Math.round(c.loop.totalSteps * 15 * 44100 / c.params.tempo);
  const saved = await page.evaluate(() => captureProject());
  await page.click('#savePanel summary');
  const json = await download(page, '#saveProjectBtn');
  assert.deepEqual(JSON.parse(json.toString()), saved);
  // Cancel both controls in one event turn so fast machines cannot finish first.
  const interrupted = await page.evaluate(() => {
    ui.exportTimelineBtn.click();
    const busy = ui.exportLoopBtn.disabled && !ui.cancelExportBtn.hidden;
    ui.cancelExportBtn.click();
    return busy;
  });
  assert.ok(interrupted);
  await page.waitForFunction(() => !state.exportJob && !ui.exportLoopBtn.disabled && /cancel/i.test(ui.exportStatus.textContent));
  const wav = await download(page, '#exportLoopBtn');
  checkWav(wav, frames(saved));
  const song = await download(page, '#exportTimelineBtn');
  checkWav(song, frames(saved.timeline[0]) + frames(saved.timeline[1]) + Math.round(.6 * 44100));
  checkMidi(await download(page, '#midiLoopBtn'));
  const midi = await download(page, '#midiTimelineBtn');
  checkMidi(midi);
  for (const name of ['Pulse', 'Shift']) assert.ok(midi.includes(Buffer.from(name)));
  await page.keyboard.press('Escape');
  assert.equal(await page.getAttribute('#savePanel', 'open'), null);

  await page.click('#clearTimelineBtn');
  await page.setInputFiles('#projectFile', { name: 'backup.json', mimeType: 'application/json', buffer: json });
  await page.waitForFunction(() => state.timeline.length === 2);
  assert.deepEqual(await page.evaluate(() => captureProject()), saved);
  await page.waitForFunction(key => JSON.parse(localStorage.getItem(key))?.timeline.length === 2, draftKey);
  await page.reload();
  await page.waitForSelector('#leadSteps button');
  assert.deepEqual(await page.evaluate(() => captureProject()), saved);
  assert.ok(await page.isDisabled('#undoProjectBtn'));
  return { loopBytes: wav.length, arrangementBytes: song.length, midiBytes: midi.length };
}

async function conflict(page, url) {
  const second = await page.context().newPage();
  await second.goto(url);
  assert.equal(await second.inputValue('#loopNameInput'), 'Shift');
  await second.fill('#loopNameInput', 'New draft');
  await page.waitForSelector('#keepProjectBtn', { state: 'visible' });
  assert.match(await page.textContent('#projectStatus'), /another tab/i);
  await page.fill('#loopNameInput', 'Local edit');
  // Exercise the scheduled save now, instead of checking before its debounce fires.
  await page.evaluate(() => flushProject());
  assert.equal(await second.evaluate(key => JSON.parse(localStorage.getItem(key)).name, draftKey), 'New draft');
  await page.click('#keepProjectBtn');
  await second.waitForSelector('#keepProjectBtn', { state: 'visible' });
  assert.equal(await second.evaluate(key => JSON.parse(localStorage.getItem(key)).name, draftKey), 'Local edit');
  assert.equal(await second.inputValue('#loopNameInput'), 'New draft');
  await second.close();
  await page.reload();
  assert.equal(await page.inputValue('#loopNameInput'), 'Local edit');
}

async function run(browser, url, width) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 600, reducedMotion: 'reduce' });
  const errors = [];
  context.on('page', p => p.on('pageerror', e => errors.push(e.message)));
  const page = await context.newPage();
  const result = { width, completed: [], errors };
  report.push(result);
  try {
    await page.goto(url);
    await page.waitForSelector('#leadSteps button');
    for (const step of [editor, playback, repeatBar, arrange, exportsAndRecovery, conflict]) {
      Object.assign(result, await step(page, url));
      result.completed.push(step.name);
      console.log('PASS', width, step.name);
    }
    await page.getByRole('button', { name: 'Show bar 1' }).click();
    assert.equal(await page.getAttribute('#followBtn', 'aria-pressed'), 'false');
    await page.click('#followBtn');
    assert.equal(await page.getAttribute('#followBtn', 'aria-pressed'), 'true');
    await page.locator('label').filter({ has: page.locator('#leadToggle') }).click();
    assert.match(await page.locator('#leadSteps button').first().getAttribute('aria-label'), /muted/);
    assert.deepEqual(errors, []);
    result.completed.push('pin and mute feedback');
    console.log('PASS', width, 'pin and mute feedback');
  } catch (error) {
    await page.screenshot({ path: 'test-results/studio-failure-' + width + '.png', fullPage: true }).catch(() => {});
    throw error;
  } finally { await context.close(); }
}

const server = process.env.LIVE_URL ? null : await localServer();
const url = process.env.LIVE_URL || 'http://127.0.0.1:' + server.address().port + '/';
let browser;
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
  for (const width of widths) await run(browser, url, width);
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  await writeFile(new URL('studio-report.json', output), JSON.stringify(report, null, 2));
}
