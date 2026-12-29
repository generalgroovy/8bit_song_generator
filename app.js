'use strict';
const {NOTES, SCALES, PRESETS, prettyScaleName, mulberry32, pick, chance, generateLoopFromParams} = Composer;
const ui = Object.fromEntries([...document.querySelectorAll("[id]")].map(el => [el.id, el]));

NOTES.forEach(note => {
  const o = document.createElement("option");
  o.value = note;
  o.textContent = note;
  if (note === "C") o.selected = true;
  ui.keySelect.appendChild(o);
});

const state = {
  params: {
    key: "C",
    scale: "minor",
    tempo: 120,
    bars: 4,
    swing: 0.08,
    density: 0.68,
    variation: 0.46,
    octave: 4,
    arpBias: 0.42,
    echo: 0.14,
    crunch: 0.35,
    seed: 4312,
    leadWave: "square",
    bassWave: "triangle",
    leadOn: true,
    bassOn: true,
    drumsOn: true,
    harmonyOn: true
  },
  loop: null,
  playMode: "loop",
  isPlaying: false,
  isStarting: false,
  audio: null,
  stepIndex: 0,
  nextStepTime: 0,
  currentBar: 0,
  repeatBar: null,
  currentStepInBar: 0,
  intervalId: null,
  analyserData: null,
  vizFrame: null,
  savedLoops: [],
  timeline: [],
  activeTimelineClipIndex: 0,
  transportVisual: null,
  visualQueue: [],
  audibleStep: 0,
  exportJob: null,
  draggedLoopId: null,
  draggedTimelineId: null
};

const clone = x => JSON.parse(JSON.stringify(x));
const uid = p => `${p}_${Math.random().toString(36).slice(2, 10)}`;
const projectHistory = new MusicProject.History();
const PROJECT_STORE = '8bit-music.current.v1', PROJECT_BACKUP = '8bit-music.backup.v1';
let observedDraft = null;
let saveTimer = null, autosaveAllowed = true, lastSaved = '', playRequest = 0, importRequest = 0;
function projectStatus(message, error = false) {
  ui.projectStatus.textContent = message;
  ui.projectStatus.setAttribute('role', error ? 'alert' : 'status');
}
function captureProject() {
  return { format: '8bit-music', version: 1, name: ui.loopNameInput.value,
    playMode: state.playMode, params: clone(state.params), loop: clone(state.loop),
    savedLoops: clone(state.savedLoops), timeline: clone(state.timeline) };
}
function rememberProject() { if (state.loop) projectHistory.remember(captureProject()); }
function applyProject(project) {
  stopPlayback();
  state.params = clone(project.params); state.loop = clone(project.loop);
  state.savedLoops = clone(project.savedLoops); state.timeline = clone(project.timeline);
  state.playMode = project.playMode; ui.loopNameInput.value = project.name;
  state.draggedLoopId = null; state.draggedTimelineId = null;
  syncInputs();
}
function restoreHistory(redo = false) {
  const saved = projectHistory.move(captureProject(), redo);
  if (!saved) return;
  applyProject(saved); refreshUI(); ui.clipStatus.textContent = ''; projectStatus(redo ? 'Redone.' : 'Undone.');
}
function flushProject() {
  clearTimeout(saveTimer);
  if (!autosaveAllowed || !state.loop) return;
  try {
    const text = JSON.stringify(MusicProject.validate(captureProject(), Object.keys(SCALES)));
    const previous = localStorage.getItem(PROJECT_STORE);
    if (previous !== observedDraft) {
      autosaveAllowed = false;
      ui.keepProjectBtn.hidden = false;
      ui.autosaveStatus.textContent = 'Autosave paused. A different tab changed this project.';
      projectStatus('Another tab changed the draft. Download your work before reloading. Keep this project replaces the browser draft.', true);
      return;
    }
    if (text === lastSaved) return;
    if (previous) { try { MusicProject.parse(previous,Object.keys(SCALES)); localStorage.setItem(PROJECT_BACKUP,previous); } catch {} }
    localStorage.setItem(PROJECT_STORE, text); observedDraft = lastSaved = text;
    ui.autosaveStatus.textContent = 'Saved in this browser. Download a project backup for safekeeping.';
  } catch (error) { projectStatus('Autosave unavailable. Open Project & downloads to keep a backup. ' + error.message, true); }
}
function scheduleProjectSave() {
  ui.undoProjectBtn.disabled = !projectHistory.past.length;
  ui.redoProjectBtn.disabled = !projectHistory.future.length;
  clearTimeout(saveTimer); saveTimer = setTimeout(flushProject, 400);
}
function loadAutosave() {
  try {
    const raw = observedDraft = localStorage.getItem(PROJECT_STORE);
    if (raw === null) return;
    const saved = MusicProject.parse(raw, Object.keys(SCALES));
    applyProject(saved); lastSaved = JSON.stringify(saved);
    projectStatus('Restored from this browser.');
  } catch (error) {
    autosaveAllowed = false; ui.keepProjectBtn.hidden = false;
    ui.autosaveStatus.textContent = 'Autosave paused. Download your work before replacing the draft.';
    let recovered = false;
    try { const raw = localStorage.getItem(PROJECT_BACKUP); if (raw) { applyProject(MusicProject.parse(raw,Object.keys(SCALES))); recovered = true; } } catch {}
    projectStatus((recovered ? 'Recovered the previous draft.' : 'Could not open the saved draft.') + ' Original storage is preserved. Open Project & downloads for a backup, then choose Keep this project to resume autosave.', true);
  }
}

function initAudio() {
  if (state.audio && state.audio.ctx.state !== 'closed') return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) throw Error('This browser does not support Web Audio.');
  // Match PCM step boundaries unless the device only accepts its default rate.
  let ctx;
  try { ctx = new AC({sampleRate: ChipAudio.RATE}); }
  catch (error) {
    if (error.name !== 'NotSupportedError') throw error;
    ctx = new AC();
  }
  const master = ctx.createGain(), analyser = ctx.createAnalyser();
  master.gain.value = 0;
  master.connect(analyser);
  analyser.connect(ctx.destination);
  analyser.fftSize = 1024;
  state.audio = { ctx, master, analyser, sources: new Set(), synth: new ChipAudio.Synth() };
  state.analyserData = new Uint8Array(analyser.frequencyBinCount);
}

function generateLoop() {
  state.transportVisual = null;
  state.currentBar = Math.min(state.currentBar, state.params.bars-1);
  state.loop = generateLoopFromParams(state.params);
  refreshUI();
}

// Controls write through on input. Playing, saving and exporting never read
// a rounded range value back over a more precise value from an imported file.
const bindings = new Map([
  [ui.keySelect,'key'], [ui.scaleSelect,'scale'], [ui.formSelect,'form'],
  [ui.tempoRange,'tempo'], [ui.barsRange,'bars'], [ui.swingRange,'swing'],
  [ui.densityRange,'density'], [ui.variationRange,'variation'], [ui.octaveRange,'octave'],
  [ui.arpRange,'arpBias'], [ui.echoRange,'echo'], [ui.bitcrushRange,'crunch'],
  [ui.seedInput,'seed'], [ui.leadWaveSelect,'leadWave'], [ui.bassWaveSelect,'bassWave'],
  [ui.leadToggle,'leadOn'], [ui.bassToggle,'bassOn'], [ui.drumsToggle,'drumsOn'],
  [ui.harmonyToggle,'harmonyOn']
]);

function readInputs(control) {
  const name = bindings.get(control);
  if (name === 'seed') state.params.seed = Math.min(999999, Math.max(1, Math.round(+control.value || 1)));
  else if (name) state.params[name] = control.type === 'checkbox' ? control.checked :
    control.type === 'range' ? Number(control.value) : control.value;
  else state.playMode = ui.modeTimeline.checked ? 'timeline' : 'loop';
}

function syncInputs() {
  for (const [control, name] of bindings) {
    if (control.type === 'checkbox') control.checked = state.params[name];
    else control.value = state.params[name] ?? 'free';
  }
  ui.modeLoop.checked = state.playMode === 'loop';
  ui.modeTimeline.checked = state.playMode === 'timeline';
}

function getTimelineDurationSeconds() {
  return state.timeline.reduce((s, c) => s + c.loop.totalSteps * (60 / c.params.tempo / 4), 0);
}

function previewClip() {
  return state.playMode === 'timeline' ? state.timeline[state.isPlaying || state.isStarting ? state.activeTimelineClipIndex : 0] : {params:state.params,loop:state.loop};
}

function refreshPreview(clip = previewClip()) {
  const p = clip?.params;
  ui.previewLabel.textContent = state.playMode === 'timeline' ? 'Arrangement preview' : 'Your loop';
  ui.songTitle.textContent = p ? (state.playMode === 'timeline' ? clip.name : `${p.key} ${prettyScaleName(p.scale)} loop`) : 'Empty arrangement';
  ui.metaTempo.textContent = p ? `${p.tempo} BPM` : 'Add your first clip';
  ui.metaBars.textContent = p ? `${p.bars} ${p.bars === 1 ? 'bar' : 'bars'}` : '';
  ui.metaSeed.textContent = p ? 'Seed ' + p.seed : '';
  if (!state.isPlaying) {
    ui.currentBar.textContent = p ? `1 / ${p.bars}` : '—';
    ui.currentStep.textContent = p ? '1 / 16' : '—';
  }
}

const layerNames = ['lead', 'bass', 'drums', 'harmony'];
function activeLayerCount() {
  return layerNames.filter(track => state.params[track + 'On']).length;
}

function updateLayerControls() {
  const active = activeLayerCount();
  const silent = state.playMode === 'loop' && !active;
  const status = active ? `${active} of ${layerNames.length} on` : 'All muted';
  if (ui.layerStatus.textContent !== status) ui.layerStatus.textContent = status;
  ui.layerStatus.toggleAttribute('data-muted', !active);
  ui.unmuteAll.disabled = active === layerNames.length;
  ui.layerLink.hidden = !silent;
}

function updatePlaybackControls() {
  const empty = state.playMode === 'timeline' && !state.timeline.length;
  const silent = state.playMode === 'loop' && !activeLayerCount();
  ui.playBtn.textContent = state.isStarting ? 'Starting…' : state.isPlaying ? 'Playing' : state.playMode === 'timeline' ? '▶ Play arrangement' : Number.isInteger(state.repeatBar) ? '▶ Play bar' : '▶ Play loop';
  ui.playBtn.disabled = empty || state.isPlaying || state.isStarting;
  ui.stopBtn.disabled = !state.isPlaying && !state.isStarting;
  ui.playState.textContent = state.isStarting ? 'Starting' : state.isPlaying ? (Number.isInteger(state.repeatBar) ? 'Repeating bar' : 'Playing') : 'Ready';
  ui.transportHint.textContent = empty ? 'Save a loop, then Add to arrangement to hear a song.' : silent ? 'All layers are muted.' : state.playMode === 'timeline' ? 'Clips play in order and repeat. Choose This loop to hear editor changes.' : state.isPlaying ? 'Looping. Changes apply during playback.' : 'Press Play to hear this loop.';
  ui.clearTimelineBtn.disabled = !state.timeline.length;
  ui.exportTimelineBtn.disabled = !state.timeline.length || !!state.exportJob;
  ui.exportLoopBtn.disabled = !!state.exportJob;
  ui.midiTimelineBtn.disabled = !state.timeline.length;
  ui.transportMessage.hidden = !(empty || silent || state.playMode === 'timeline');
  ui.saveLoopBtn.textContent = state.playMode === 'timeline' ? 'Save editor loop' : 'Save loop';
}

function refreshUI() {
  const p = state.params;
  ui.tempoValue.textContent = `${p.tempo} BPM`;
  ui.barsValue.textContent = String(p.bars);
  ui.swingValue.textContent = `${Math.round(p.swing * 100)}%`;
  ui.densityValue.textContent = `${Math.round(p.density * 100)}%`;
  ui.variationValue.textContent = `${Math.round(p.variation * 100)}%`;
  ui.octaveValue.textContent = String(p.octave);
  ui.arpValue.textContent = `${Math.round(p.arpBias * 100)}%`;
  ui.echoValue.textContent = `${Math.round(p.echo * 100)}%`;
  ui.bitcrushValue.textContent = `${Math.round(p.crunch * 100)}%`;

  ui.timelineCount.textContent = `${state.timeline.length} ${state.timeline.length === 1 ? 'clip' : 'clips'}`;
  ui.timelineDuration.textContent = `${getTimelineDurationSeconds().toFixed(1)}s total`;

  updateLayerControls();
  updateVariationChoices();
  refreshPreview();
  updatePlaybackControls();
  renderStepGrids(previewClip()?.loop);
  renderLibrary();
  renderTimeline();
  scheduleProjectSave();
}

function updateVariationChoices() {
  const selected = Number(ui.variationBar.value);
  if (ui.variationBar.options.length !== state.params.bars + 1) {
    ui.variationBar.replaceChildren();
    for (let bar = -1; bar < state.params.bars; bar++) {
      const option = document.createElement('option');
      option.value = String(bar); option.textContent = bar < 0 ? 'Whole loop' : `Bar ${bar + 1}`;
      ui.variationBar.appendChild(option);
    }
    ui.variationBar.value = selected < state.params.bars ? String(selected) : '-1';
  }
  const track = ui.variationTrack.value;
  const enabled = state.params[track + 'On'];
  ui.unmuteTrack.hidden = enabled;
  ui.unmuteTrack.textContent = 'Unmute ' + track;
  ui.varyBtn.textContent = `Vary ${track}${enabled ? '' : ' (muted)'}`;
}

function varyCurrentLayer() {
  const track = ui.variationTrack.value, bar = Number(ui.variationBar.value), amount = Number(ui.variationAmount.value);
  const seed = Math.floor(Math.random() * 999999) + 1;
  const candidate = generateLoopFromParams({...state.params, seed}, state.loop.progression);
  if (track === 'harmony') {
    const rng = mulberry32(seed);
    candidate.harmony = candidate.harmony.map(chord => {
      if (!chord) return null;
      const notes = [...chord];
      for (let turns = Math.floor(rng() * notes.length); turns > 0; turns--) notes.push(notes.shift() + 12);
      while (Math.max(...notes) > 127) for (let i = 0; i < notes.length; i++) notes[i] -= 12;
      return notes;
    });
  }
  const result = MusicVariation.vary(state.loop, candidate, {track, bar, amount, seed});
  if (!result.changed) { ui.variationStatus.textContent = 'No different steps this time. Try again.'; return; }
  rememberProject();
  state.loop = result.loop; state.transportVisual = null;
  refreshUI();
  const location = bar < 0 ? 'whole loop' : `bar ${bar + 1}`;
  ui.variationStatus.textContent = `${result.changed} ${track} ${result.changed === 1 ? 'step' : 'steps'} changed · ${location}. Undo to compare.${state.playMode === 'timeline' ? ' Choose This loop to hear this edit.' : ''}`;
}

function randomizeSettings() {
  rememberProject();
  const rng = mulberry32(Date.now() % 1000000);
  Object.assign(state.params, {
    key: pick(rng, NOTES),
    scale: pick(rng, Object.keys(SCALES)),
    tempo: Math.floor(85 + rng() * 90),
    bars: pick(rng, [2, 4, 4, 8]),
    swing: +(rng() * 0.28).toFixed(2),
    density: +(0.35 + rng() * 0.58).toFixed(2),
    variation: +(rng() * 0.9).toFixed(2),
    octave: pick(rng, [3, 4, 4, 5]),
    arpBias: +(rng() * 0.95).toFixed(2),
    echo: +(rng() * 0.35).toFixed(2),
    crunch: +(rng() * 0.9).toFixed(2),
    seed: Math.floor(1 + rng() * 999999),
    leadWave: pick(rng, ["square", "triangle", "sawtooth"]),
    bassWave: pick(rng, ["triangle", "square", "sawtooth"]),
    leadOn: chance(rng, 0.92),
    bassOn: chance(rng, 0.95),
    drumsOn: true,
    harmonyOn: chance(rng, 0.85)
  });
  syncInputs();
  generateLoop();
}

function saveCurrentLoop() {
  if (state.savedLoops.length >= MusicProject.MAX_CLIPS) { projectStatus('The library holds 64 clips. Remove an unused clip first.', true); return; }
  rememberProject();
  const name = ui.loopNameInput.value.trim() || `Loop ${state.savedLoops.length + 1}`;
  const loop = state.loop || generateLoopFromParams(state.params);
  state.loop = loop;
  state.savedLoops.unshift({ id: uid("loop"), name, params: clone(state.params), loop: clone(loop) });
  refreshUI();
  ui.clipStatus.textContent = `Saved “${name}”. Add it to your arrangement below.`;
}

function loadLoop(id) {
  const item = state.savedLoops.find(x => x.id === id);
  if (!item) return;
  rememberProject();
  state.params = clone(item.params);
  state.loop = clone(item.loop);
  ui.loopNameInput.value = item.name;
  state.playMode = 'loop';
  stopPlayback();
  syncInputs();
  refreshUI();
  projectStatus(`Editing a copy of “${item.name}”. Save loop to keep a new version.`);
  ui.keySelect.focus();
}

function duplicateToTimeline(id) {
  const item = state.savedLoops.find(x => x.id === id);
  if (!item) return;
  if (state.timeline.length >= MusicProject.MAX_CLIPS) { projectStatus('The arrangement holds 64 clips. Remove a clip first.', true); return; }
  rememberProject();
  state.timeline.push({ ...clone(item), id: uid("clip") });
  refreshUI();
  ui.clipStatus.textContent = `Added “${item.name}” · ${state.timeline.length} ${state.timeline.length === 1 ? 'clip' : 'clips'} in your arrangement.`;
  ui.savedLoops.querySelector(`[data-loop-id="${id}"] button:nth-child(2)`)?.focus({preventScroll:true});
}

function removeTimelineItem(id) {
  if (!state.timeline.some(clip => clip.id === id)) return;
  rememberProject();
  state.timeline = state.timeline.filter(x => x.id !== id);
  if (state.playMode === "timeline" && !state.timeline.length) stopPlayback();
  refreshUI();
}

function moveTimelineItem(fromId, toId) {
  const from = state.timeline.findIndex(x => x.id === fromId);
  const to = state.timeline.findIndex(x => x.id === toId);
  if (from < 0 || to < 0 || from === to) return;
  rememberProject();
  const [moved] = state.timeline.splice(from, 1);
  state.timeline.splice(to, 0, moved);
  refreshUI();
}

function moveTimelineBy(id, direction) {
  const index = state.timeline.findIndex(clip => clip.id === id);
  const target = state.timeline[index + direction];
  if (index < 0 || !target) return;
  moveTimelineItem(id, target.id);
  const item = ui.timelineItems.querySelector(`[data-timeline-id="${id}"]`);
  const preferred = item?.querySelector(`[data-move="${direction}"]`);
  const fallback = item?.querySelector(`[data-move="${-direction}"]`);
  (preferred && !preferred.disabled ? preferred : fallback)?.focus({preventScroll:true});
}

function preserveClipFocus(container, attribute) {
  const active = document.activeElement;
  const card = active?.closest(`[${attribute}]`);
  if (!card || !container.contains(card)) return () => {};
  const id = card.getAttribute(attribute), index = [...container.children].indexOf(card);
  const buttonIndex = [...card.querySelectorAll('button')].indexOf(active);
  return () => {
    const replacement = container.querySelector(`[${attribute}="${id}"]`) || container.children[Math.min(index,container.children.length-1)];
    const buttons = replacement?.querySelectorAll('button') || [];
    const preferred = buttons[buttonIndex];
    (preferred && !preferred.disabled ? preferred : [...buttons].find(button => !button.disabled) || ui.undoProjectBtn).focus({preventScroll:true});
  };
}

// Clip objects are immutable snapshots. Only membership, order or identity
// changes require new cards. Slider gestures and downbeats keep DOM focus.
const drawnClips = new WeakMap();
function unchanged(container, clips) {
  const previous = drawnClips.get(container);
  if (previous?.length === clips.length && clips.every((clip,i) => clip === previous[i])) return true;
  drawnClips.set(container, [...clips]);
  return false;
}
function renderLibrary() {
  if (unchanged(ui.savedLoops, state.savedLoops)) return;
  const restoreFocus = preserveClipFocus(ui.savedLoops,'data-loop-id');
  ui.savedLoops.innerHTML = "";
  if (!state.savedLoops.length) {
    ui.savedLoops.innerHTML = '<div class="small empty-state">No saved loops. Enter a name and select Save loop.</div>';
    restoreFocus();
    return;
  }

  state.savedLoops.forEach(loop => {
    const duration = (loop.loop.totalSteps * (60 / loop.params.tempo / 4)).toFixed(1);
    const card = document.createElement("div");
    card.className = "loop-chip";
    card.draggable = true;
    card.dataset.loopId = loop.id;
    card.innerHTML = `
      <div class="loop-top">
        <div>
          <div class="loop-name"></div>
          <div class="small">${loop.params.key} ${prettyScaleName(loop.params.scale)} · ${loop.params.tempo} BPM</div>
        </div>
        <div class="pill">${loop.params.bars} bars</div>
      </div>
      <div class="loop-meta">
        <span class="pill">${duration}s</span>
      </div>
      <div class="loop-actions">
        <button class="ghost">Edit copy</button>
        <button class="ghost">Add to arrangement</button>
        <button class="stop">Remove</button>
      </div>
    `;
    card.querySelector(".loop-name").textContent = loop.name;
    const [loadBtn, addBtn, deleteBtn] = card.querySelectorAll("button");
    loadBtn.onclick = () => loadLoop(loop.id);
    addBtn.onclick = () => duplicateToTimeline(loop.id);
    deleteBtn.onclick = () => { rememberProject(); state.savedLoops = state.savedLoops.filter(item => item.id !== loop.id); refreshUI(); projectStatus('Removed from saved clips. Arrangement copies are unchanged. Undo restores it.'); ui.undoProjectBtn.focus(); };
    card.addEventListener("dragstart", () => { state.draggedLoopId = loop.id; });
    card.addEventListener("dragend", () => { state.draggedLoopId = null; });
    ui.savedLoops.appendChild(card);
  });
  restoreFocus();
}

function renderTimeline() {
  if (unchanged(ui.timelineItems, state.timeline)) {
    const active = (state.isPlaying || state.isStarting) && state.playMode === 'timeline' ? state.activeTimelineClipIndex : -1;
    [...ui.timelineItems.children].forEach((item, i) => item.classList.toggle('playing', i === active));
    return;
  }
  const restoreFocus = preserveClipFocus(ui.timelineItems,'data-timeline-id');
  ui.timelineItems.innerHTML = "";
  ui.timelineEmpty.classList.toggle("hidden", state.timeline.length > 0);

  state.timeline.forEach((clip, index) => {
    const item = document.createElement("div");
    item.className = "timeline-item" + ((state.isPlaying || state.isStarting) && state.playMode === "timeline" && index === state.activeTimelineClipIndex ? " playing" : "");
    item.draggable = true;
    item.dataset.timelineId = clip.id;
    item.innerHTML = `
      <div class="timeline-order">#${index + 1}</div>
      <div class="loop-name"></div>
      <div class="loop-meta">
        <span class="pill">${clip.params.key} ${prettyScaleName(clip.params.scale)}</span>
        <span class="pill">${clip.params.tempo} BPM</span>
        <span class="pill">${clip.params.bars} bars</span>
      </div>
      <div class="timeline-actions">
        <button class="secondary" data-play-clip>▶ Play from here</button>
        <button class="ghost">Edit copy</button>
        <button class="ghost">Copy</button>
        <button class="stop">Remove</button>
        <button class="ghost" data-move="-1" aria-label="Move clip earlier">↑</button>
        <button class="ghost" data-move="1" aria-label="Move clip later">↓</button>
      </div>
    `;
    item.querySelector(".loop-name").textContent = clip.name;

    const [playBtn, editBtn, copyBtn, removeBtn, earlierBtn, laterBtn] = item.querySelectorAll("button");
    playBtn.setAttribute('aria-label', `Play arrangement from ${clip.name}`);
    playBtn.onclick = () => playTimelineFrom(clip.id);
    earlierBtn.disabled = index === 0;
    laterBtn.disabled = index === state.timeline.length - 1;
    earlierBtn.onclick = () => moveTimelineBy(clip.id, -1);
    laterBtn.onclick = () => moveTimelineBy(clip.id, 1);
    editBtn.onclick = () => {
      rememberProject();
      state.params = clone(clip.params);
      state.loop = clone(clip.loop);
      ui.loopNameInput.value = clip.name;
      state.playMode = "loop";
      stopPlayback();
      syncInputs();
      refreshUI();
      projectStatus(`Editing a copy of “${clip.name}”. Save loop to keep a new version.`);
      ui.keySelect.focus();
    };
    copyBtn.onclick = () => {
      if (state.timeline.length >= MusicProject.MAX_CLIPS) { projectStatus('The arrangement holds 64 clips. Remove a clip first.', true); return; }
      rememberProject();
      state.timeline.splice(index + 1, 0, { ...clone(clip), id: uid("clip") });
      refreshUI();
    };
    removeBtn.onclick = () => removeTimelineItem(clip.id);

    item.addEventListener("dragstart", () => { state.draggedTimelineId = clip.id; });
    item.addEventListener("dragend", () => { state.draggedTimelineId = null; });
    item.addEventListener("dragover", e => e.preventDefault());
    item.addEventListener("drop", e => {
      e.preventDefault();
      if (state.draggedTimelineId) moveTimelineItem(state.draggedTimelineId, clip.id);
    });

    ui.timelineItems.appendChild(item);
  });
  restoreFocus();
}

ui.timelineDropzone.addEventListener("dragover", e => {
  e.preventDefault();
  ui.timelineDropzone.classList.add("dragover");
});

ui.timelineDropzone.addEventListener("dragleave", () => ui.timelineDropzone.classList.remove("dragover"));

ui.timelineDropzone.addEventListener("drop", e => {
  e.preventDefault();
  ui.timelineDropzone.classList.remove("dragover");
  if (state.draggedLoopId) duplicateToTimeline(state.draggedLoopId);
});

function getSequence() {
  return state.playMode === "timeline"
    ? state.timeline
    : [{
        id: "current",
        name: ui.loopNameInput.value.trim() || "Current Loop",
        params: state.params,
        loop: state.loop
      }];
}

function getSequenceTotalSteps() {
  return getSequence().reduce((s, c) => s + c.loop.totalSteps, 0);
}

function clearTimeline() {
  if (state.timeline.length) rememberProject();
  if (state.playMode === "timeline") stopPlayback();
  state.timeline = [];
  refreshUI();
}

function findClipAndLocalStep(globalStep) {
  const seq = getSequence();
  let cursor = 0;
  for (let i = 0; i < seq.length; i++) {
    if (globalStep < cursor + seq[i].loop.totalSteps) {
      return { clip: seq[i], clipIndex: i, localStep: globalStep - cursor };
    }
    cursor += seq[i].loop.totalSteps;
  }
  return { clip: seq[0], clipIndex: 0, localStep: 0 };
}

function playLoopStep(loop, params, step, when) {
  const { ctx, master, sources, synth } = state.audio;
  const samples = synth.step(loop, params, step);
  const buffer = ctx.createBuffer(1, samples.length, ChipAudio.RATE);
  buffer.copyToChannel(samples, 0);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(master);
  sources.add(source);
  source.onended = () => { sources.delete(source); source.disconnect(); };
  source.start(when);
}

function scheduleAhead() {
  if (!state.audio || !state.isPlaying) return;
  const now = state.audio.ctx.currentTime;
  const totalSteps = getSequenceTotalSteps();
  if (!totalSteps) return;
  const repeat = state.playMode === 'loop' && Number.isInteger(state.repeatBar) && state.repeatBar < state.params.bars;
  const first = repeat ? state.repeatBar * 16 : 0;
  const length = repeat ? 16 : totalSteps;
  if (state.stepIndex < first || state.stepIndex >= first + length) state.stepIndex = first;
  // A stalled tab can be minutes behind. Skip whole cycles in constant
  // time and advance through the remainder without bursting missed notes.
  if (state.nextStepTime < now) {
    const cycle = repeat ? 240 / state.params.tempo : getSequence().reduce((sum, c) =>
      sum + Math.round(c.loop.totalSteps * 15 * ChipAudio.RATE / c.params.tempo), 0) / ChipAudio.RATE;
    state.nextStepTime += Math.floor((now - state.nextStepTime) / cycle) * cycle;
    state.audio.synth = new ChipAudio.Synth();
  }
  while (state.nextStepTime < now + .13) {
    const { clip, localStep } = findClipAndLocalStep(state.stepIndex);
    if (state.nextStepTime >= now) {
      playLoopStep(clip.loop, clip.params, localStep, state.nextStepTime);
      const when = state.nextStepTime + ChipAudio.swingFrames(clip.params, localStep) / ChipAudio.RATE;
      state.visualQueue.push({ when, step: state.stepIndex });
    }
    state.nextStepTime += ChipAudio.stepFrames(clip.params, localStep) / ChipAudio.RATE;
    state.stepIndex = first + (state.stepIndex + 1 - first) % length;
  }
}

function transportTick() {
  const totalSteps = getSequenceTotalSteps();
  if (!totalSteps) return;
  const now = state.audio.ctx.currentTime;
  while (state.visualQueue.length && state.visualQueue[0].when <= now) {
    state.audibleStep = state.visualQueue.shift().step;
  }
  const { clip, clipIndex, localStep } = findClipAndLocalStep(state.audibleStep % totalSteps);
  const previous = state.transportVisual;
  if (previous && previous.loop === clip.loop && previous.clipIndex === clipIndex && previous.localStep === localStep) return;
  state.transportVisual = { loop: clip.loop, clipIndex, localStep };
  state.activeTimelineClipIndex = clipIndex;
  state.currentBar = Math.floor(localStep / 16);
  state.currentStepInBar = localStep % 16;
  ui.currentBar.textContent = `${state.currentBar + 1} / ${clip.params.bars}`;
  ui.currentStep.textContent = `${state.currentStepInBar + 1} / 16`;
  refreshPreview(clip);
  renderStepGrids(clip.loop);
  if (!previous || previous.clipIndex !== clipIndex) renderTimeline();
}

function startTransportLoop() {
  if (state.intervalId) clearInterval(state.intervalId);
  function tick() {
    try {
      scheduleAhead();
      transportTick();
    } catch (error) {
      stopPlayback();
      projectStatus('Playback interrupted. Try Play again. ' + error.message, true);
    }
  }
  state.intervalId = setInterval(tick, 25);
  startVisualizer();
  tick();
}

function playTimelineFrom(id) {
  if (!state.timeline.some(clip => clip.id === id)) return;
  stopPlayback();
  state.playMode = 'timeline';
  syncInputs();
  refreshUI();
  return startPlayback(id);
}

async function startPlayback(startClipId = null) {
  if (state.isPlaying || state.isStarting) return;
  const request = ++playRequest;
  if (state.playMode === "timeline" && !state.timeline.length) {
    projectStatus('Add a saved loop to the arrangement, or choose This loop.', true);
    return;
  }
  state.isStarting = true;
  if (startClipId !== null) {
    state.activeTimelineClipIndex = state.timeline.findIndex(clip => clip.id === startClipId);
    refreshPreview(); renderStepGrids(previewClip()?.loop); renderTimeline();
  }
  updatePlaybackControls();
  try {
    initAudio();
    if (state.audio.ctx.state !== 'running') await state.audio.ctx.resume();
  } catch (error) {
    if (request === playRequest) {
      state.isStarting = false; updatePlaybackControls();
      if (startClipId !== null) { refreshPreview(); renderStepGrids(previewClip()?.loop); renderTimeline(); }
      projectStatus('Could not start sound. Try Play again. ' + error.message, true);
    }
    return;
  }

  if (request !== playRequest) return;
  const startIndex = startClipId === null ? 0 : state.timeline.findIndex(clip => clip.id === startClipId);
  if (startIndex < 0) {
    stopPlayback();
    projectStatus('That clip was removed before playback started. Choose another clip.', true);
    return;
  }
  if (!state.loop) generateLoop();
  if (state.isPlaying) return;

  state.audio.master.gain.value = 1;
  state.isStarting = false;
  state.isPlaying = true;
  const from = state.playMode === 'loop' ? (state.repeatBar ?? 0) * 16 : 0;
  state.stepIndex = startClipId === null ? from : state.timeline.slice(0,startIndex).reduce((steps,clip) => steps + clip.loop.totalSteps, 0);
  state.currentBar = 0;
  state.currentStepInBar = 0;
  state.activeTimelineClipIndex = startIndex;
  state.visualQueue = [];
  state.audibleStep = state.stepIndex;
  state.nextStepTime = state.audio.ctx.currentTime + 0.05;
  startTransportLoop();
  updatePlaybackControls();
  if (startClipId !== null) { refreshPreview(); renderStepGrids(previewClip()?.loop); renderTimeline(); }
}

function stopPlayback() {
  playRequest++;
  silenceAudio();
  state.visualQueue = [];
  if (state.vizFrame) {
    cancelAnimationFrame(state.vizFrame);
    state.vizFrame = null;
    ui.viz.getContext('2d').clearRect(0, 0, ui.viz.width, ui.viz.height);
  }
  state.transportVisual = null;
  state.isPlaying = false;
  state.isStarting = false;
  if (state.intervalId) clearInterval(state.intervalId);
  state.intervalId = null;
  state.stepIndex = 0;
  state.currentBar = 0;
  state.currentStepInBar = 0;
  state.activeTimelineClipIndex = 0;
  updatePlaybackControls();
  refreshPreview();
  renderStepGrids(previewClip()?.loop);
  renderTimeline();
}

function silenceAudio() {
  if (!state.audio?.sources) return;
  const audio = state.audio, now = audio.ctx.currentTime;
  // The master is a binary gate. No automation needs to run after the last
  // source disconnects, when browsers may stop pulling this node.
  audio.master.gain.value = 0;
  for (const source of audio.sources) {
    source.onended = null;
    try { source.stop(now); } catch { /* Already ended. */ }
    source.disconnect();
  }
  audio.sources.clear();
  // Replace the note tails and echo line as a unit before the next start.
  audio.synth = new ChipAudio.Synth();
}


const sequencer = Sequencer.connect({
  ui, state, current:previewClip, message: projectStatus, audition, stopAudition, updatePlaybackControls,
  commit(change) {
    rememberProject();
    change();
    scheduleProjectSave();
  }
});
function renderStepGrids(loop) {
  sequencer.render(loop);
}

// Preview has its own source and request ID so a late resume cannot start
// a closed note dialog, and audition cannot corrupt a playing loop's DSP.
let previewRequest = 0, previewSource = null;
function stopAudition() {
  previewRequest++;
  if (previewSource) {
    previewSource.stop();
    previewSource.disconnect();
    previewSource = null;
  }
}
async function audition(track, value) {
  stopAudition();
  const request = previewRequest;
  initAudio();
  const {ctx} = state.audio;
  if (ctx.state !== 'running') await ctx.resume();
  if (request !== previewRequest) return;
  const synth = new ChipAudio.Synth();
  const params = {...state.params, [track+'On']:true};
  const note = {lead:[], bass:[], drums:[], harmony:[]};
  note[track].push(value);
  const samples = synth.step(note, params, 0);
  const tail = synth.mix(params, Math.round(ChipAudio.RATE * 1.1));
  for (let i=0; i<500; i++) tail[tail.length-1-i] *= i/500;
  const buffer = ctx.createBuffer(1, samples.length+tail.length, ChipAudio.RATE);
  buffer.copyToChannel(samples,0);
  buffer.copyToChannel(tail,0,samples.length);
  const source = previewSource = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.onended = () => {
    source.disconnect();
    if (source === previewSource) previewSource = null;
  };
  source.start();
}

function startVisualizer() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const {viz} = ui, pen = viz.getContext('2d');
  function draw() {
    const data = state.analyserData;
    state.audio.analyser.getByteFrequencyData(data);
    pen.clearRect(0,0,viz.width,viz.height);
    for (let i = 0; i < 48; i++) {
      const level = Math.round(data[Math.floor(i ** 1.45)] / 255 * 11);
      for (let y=0; y<level; y++) {
        pen.fillStyle = y > 7 ? '#ffc990' : '#93ffe1';
        pen.fillRect(i*5,41-y*4,4,3);
      }
    }
    state.vizFrame = requestAnimationFrame(draw);
  }
  draw();
}

function exportMidi(arrangement) {
  try {
    const sequence = arrangement ? state.timeline : [{loop:state.loop, params:state.params}];
    const name = arrangement ? 'arrangement' : ui.loopNameInput.value.trim() || 'loop';
    downloadBlob(new Blob([MusicMidi.encode(sequence)], {type:'audio/midi'}), name + '.mid');
    ui.exportStatus.textContent = arrangement ? 'Arrangement MIDI ready.' : 'Loop MIDI ready.';
  } catch (error) { ui.exportStatus.textContent = error.message; }
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportAudio(loopable) {
  if (state.exportJob) return;
  const job = state.exportJob = new AbortController();
  const trigger = loopable ? ui.exportLoopBtn : ui.exportTimelineBtn;
  updatePlaybackControls();
  ui.cancelExportBtn.hidden = false;
  ui.exportStatus.textContent = 'Preparing WAV…';
  try {
    const name = (ui.loopNameInput.value.trim() || 'loop').replace(/\s+/g, '_').toLowerCase();
    const sequence = loopable ? [{ params: state.params, loop: state.loop }] : state.timeline;
    const wav = await ChipAudio.renderWav(clone(sequence), {
      loopable,
      signal: job.signal,
      progress(fraction) {
        const percent = Math.floor(fraction * 10) * 10;
        const text = `Rendering WAV… ${percent}%`;
        if (ui.exportStatus.textContent !== text) ui.exportStatus.textContent = text;
      }
    });
    job.signal.throwIfAborted();
    downloadBlob(wav, loopable ? name + '.wav' : 'timeline_arrangement.wav');
    ui.exportStatus.textContent = loopable ? 'Loop WAV ready.' : 'Arrangement WAV ready.';
  } catch (error) {
    ui.exportStatus.textContent = job.signal.aborted ? 'WAV export canceled.' : 'Could not export WAV. ' + error.message;
  } finally {
    const restoreFocus = document.activeElement === ui.cancelExportBtn;
    state.exportJob = null;
    ui.cancelExportBtn.hidden = true;
    updatePlaybackControls();
    if (restoreFocus) (trigger.disabled ? ui.exportLoopBtn : trigger).focus({preventScroll:true});
  }
}

function bindTooltips() {
  const tooltip = ui.tooltip;
  document.querySelectorAll('[data-tooltip]').forEach((target,index) => {
    const description = document.createElement('span');
    description.id = `help-${index}`; description.className = 'sr-only';
    description.textContent = target.dataset.tooltip; target.after(description);
    const control = target.matches('input,select,button') ? target : target.querySelector('input,select,button');
    control?.setAttribute('aria-describedby',description.id);
  });
  let keyboardTarget = null;
  function show(target) {
    const rect = target.getBoundingClientRect();
    if (!rect.height || rect.bottom < 0 || rect.top > innerHeight) {
      tooltip.classList.remove('visible');
      return;
    }
    tooltip.textContent = target.dataset.tooltip;
    tooltip.classList.add('visible');
    tooltip.style.left = `${Math.max(12,Math.min(rect.left,innerWidth-tooltip.offsetWidth-12))}px`;
    const below = rect.bottom + 8;
    const top = below + tooltip.offsetHeight < innerHeight - 8 ? below : rect.top - tooltip.offsetHeight - 8;
    tooltip.style.top = Math.max(8, top) + 'px';
  }
  function hide() {
    keyboardTarget = null;
    tooltip.classList.remove('visible');
  }
  function reposition() {
    // Native focus scrolling can arrive after focusin. Preserve keyboard help
    // until blur or Escape, while pointer-only hints disappear on scroll.
    if (keyboardTarget) show(keyboardTarget);
    else hide();
  }
  document.addEventListener("mouseover", e => {
    const target = e.target.closest("[data-tooltip]");
    if (!keyboardTarget && target && matchMedia('(hover:hover)').matches) show(target);
  });
  document.addEventListener('focusin', e => {
    const target = e.target.closest('[data-tooltip]');
    if (target && e.target.matches(':focus-visible')) {
      keyboardTarget = target;
      show(target);
    }
  });
  document.addEventListener('mouseout', () => { if (!keyboardTarget) hide(); });
  document.addEventListener('focusout',hide);
  document.addEventListener('keydown',e => { if (e.key === 'Escape') hide(); });
  window.addEventListener('scroll',reposition,true);
  window.addEventListener('resize',reposition);
}

function bindEvents() {
  const compose = [ui.formSelect,ui.keySelect,ui.scaleSelect,ui.barsRange,ui.densityRange,
    ui.variationRange,ui.octaveRange,ui.arpRange,ui.seedInput];
  compose.forEach(el => {
    let editing = false;
    el.addEventListener('input', () => {
      if (!editing) { rememberProject(); editing = true; }
      readInputs(el); generateLoop();
    });
    el.addEventListener('change', () => {
      if (!editing) rememberProject();
      editing = false; readInputs(el); generateLoop(); ui.seedInput.value = state.params.seed;
    });
  });
  const layerToggles = [ui.leadToggle, ui.bassToggle, ui.drumsToggle, ui.harmonyToggle];
  [ui.swingRange,ui.leadWaveSelect,ui.bassWaveSelect,...layerToggles,
    ui.echoRange,ui.bitcrushRange,ui.tempoRange].forEach(el => {
    el.addEventListener('input', () => {
      readInputs(el); refreshUI();
    });
  });
  [ui.modeLoop,ui.modeTimeline].forEach(el => el.addEventListener('change', () => {
    stopPlayback(); readInputs(el); refreshUI();
  }));
  ui.variationTrack.addEventListener('change', updateVariationChoices);
  ui.varyBtn.onclick = varyCurrentLayer;

  ui.playBtn.onclick = () => startPlayback();
  ui.midiLoopBtn.onclick = () => exportMidi(false);
  ui.midiTimelineBtn.onclick = () => exportMidi(true);
  PRESETS.forEach((preset,index) => ui.presetSelect.add(new Option(preset.name,index)));
  ui.presetSelect.onchange = () => {
    const preset = PRESETS[ui.presetSelect.value];
    if (!preset) return;
    const {name,...settings} = preset;
    rememberProject();
    state.params = {...state.params, ...settings};
    ui.presetSelect.value = '';
    syncInputs();
    generateLoop();
    projectStatus(name + ' loaded. Undo restores the previous loop.');
  };
  const closeProject = () => {
    ui.savePanel.open = false;
    ui.savePanel.querySelector('summary').focus();
  };
  document.addEventListener('pointerdown', e => {
    if (!ui.savePanel.contains(e.target)) ui.savePanel.open = false;
  });
  document.addEventListener('keydown', e => {
    if (ui.noteDialog.open || e.defaultPrevented) return;
    if (e.key === 'Escape' && ui.savePanel.open) closeProject();
    if (e.code === 'Space' && !e.repeat && !e.target.closest('button,input,summary,select,a,textarea,[contenteditable]')) {
      e.preventDefault();
      if (state.isPlaying || state.isStarting) stopPlayback();
      else if (!ui.playBtn.disabled) startPlayback();
    }
  });
  window.addEventListener('storage', e => {
    if ((e.key === PROJECT_STORE || e.key === null) && autosaveAllowed) {
      flushProject();
    }
  });

  ui.stopBtn.onclick = stopPlayback;
  ui.unmuteAll.onclick = () => {
    const firstMuted = layerToggles.find(toggle => !toggle.checked);
    for (const toggle of layerToggles) { toggle.checked = true; readInputs(toggle); }
    firstMuted?.focus();
    refreshUI();
  };
  ui.unmuteTrack.onclick = () => {
    const toggle = ui[ui.variationTrack.value + 'Toggle'];
    toggle.checked = true;
    readInputs(toggle);
    refreshUI();
    ui.varyBtn.focus();
  };
  ui.randomBtn.onclick = randomizeSettings;
  ui.rerollBtn.onclick = () => {
    rememberProject();
    state.params.seed = Math.floor(Math.random() * 999999) + 1;
    ui.seedInput.value = state.params.seed;
    generateLoop();
  };
  ui.saveLoopBtn.onclick = saveCurrentLoop;
  ui.exportLoopBtn.onclick = () => exportAudio(true);
  ui.exportTimelineBtn.onclick = () => exportAudio(false);
  ui.cancelExportBtn.onclick = () => state.exportJob?.abort();
  ui.clearTimelineBtn.onclick = clearTimeline;
  ui.undoProjectBtn.onclick = () => restoreHistory();
  ui.redoProjectBtn.onclick = () => restoreHistory(true);
  ui.saveProjectBtn.onclick = () => {
    try {
      const data = MusicProject.serialize(captureProject(), Object.keys(SCALES));
      downloadBlob(new Blob([data], {type:'application/json'}), '8bit-music-project.json');
      projectStatus('Project JSON downloaded.');
    } catch (error) { projectStatus(error.message, true); }
  };
  ui.importProjectBtn.onclick = () => ui.projectFile.click();
  ui.projectFile.onchange = async () => {
    const file = ui.projectFile.files[0]; ui.projectFile.value = ''; if (!file) return;
    const request = ++importRequest, before = JSON.stringify(captureProject());
    try {
      if (file.size > MusicProject.MAX_BYTES) throw Error('Project file exceeds 5 MB.');
      const text = await file.text();
      if (request !== importRequest) return;
      const saved = MusicProject.parse(text, Object.keys(SCALES));
      if (JSON.stringify(captureProject()) !== before) throw Error('The workspace changed while reading the file. Open the backup again when ready.');
      rememberProject(); applyProject(saved); refreshUI();
      projectStatus('Project opened. Undo restores your previous workspace.');
    } catch (error) { if (request === importRequest) projectStatus(error.message + ' Your project is unchanged.', true); }
  };
  ui.keepProjectBtn.onclick = () => {
    try {
      observedDraft = localStorage.getItem(PROJECT_STORE);
      autosaveAllowed = true; lastSaved = ''; flushProject();
      if (lastSaved) {
        ui.keepProjectBtn.hidden = true;
        projectStatus('This project is now saved in this browser.');
      }
    } catch (error) { projectStatus(error.message, true); }
  };
  ui.loopNameInput.addEventListener('input', scheduleProjectSave);
  document.addEventListener('keydown', e => {
    if (ui.noteDialog.open || e.defaultPrevented || e.altKey || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z' || e.target.closest('input,textarea,select,[contenteditable]')) return;
    e.preventDefault(); restoreHistory(e.shiftKey);
  });
  window.addEventListener('pagehide', () => { state.exportJob?.abort(); stopAudition(); stopPlayback(); flushProject(); });
}

bindEvents();
bindTooltips();
loadAutosave();
if (!state.loop) state.loop = generateLoopFromParams(state.params);
syncInputs();
refreshUI();
