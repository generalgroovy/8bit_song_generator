/* Bar selection and the clipboard are views of the editor, never project data. */
(function(root) {
  'use strict';
  const lanes = [
    ['lead', 'Lead'], ['bass', 'Bass'], ['harmony', 'Harmony'],
    ['kick', 'Kick'], ['snare', 'Snare'], ['hat', 'Hi-hat']
  ];
  const tracks = ['lead', 'bass', 'harmony', 'drums'];
  const trackAt = row => row < 3 ? lanes[row][0] : 'drums';

  function parseChord(text) {
    const parts = text.trim().split(/[\s,]+/);
    if (parts.length > 8) throw Error('Use up to eight notes.');
    return parts.map(part => {
      const match = /^([a-g])([#b]?)(-1|[0-9])$/i.exec(part);
      if (!match) throw Error('Include an octave for each pitch, such as F#3 or Bb4.');
      const semitone = {C:0,D:2,E:4,F:5,G:7,A:9,B:11}[match[1].toUpperCase()];
      const midi = 12 * (Number(match[3]) + 1) + semitone + ({'#':1, b:-1, '':0})[match[2].toLowerCase()];
      if (midi < 0 || midi > 127) throw Error('Use pitches from C-1 to G9.');
      return midi;
    });
  }

  function copyBar(loop, bar) {
    return Object.fromEntries(tracks.map(track =>
      [track, structuredClone(loop[track].slice(bar * 16, bar * 16 + 16))]));
  }

  function pasteBar(loop, bar, notes) {
    for (const track of tracks) loop[track].splice(bar * 16, 16, ...structuredClone(notes[track]));
  }

  function connect({ui, state, current, commit, message, audition, stopAudition, updatePlaybackControls}) {
    const {noteNameFromMidi: label, getScaleMidis} = root.Composer;
    let pinned = null, clipboard = null, target = null, focusIndex = 0;
    let previousSwitches, previousLoop, previousBar, previousMode, previousStep;
    const bars = () => current()?.params.bars || 0;
    const shown = () => Math.min(bars() - 1, pinned ?? state.currentBar);
    const editable = () => state.playMode === 'loop';
    const cells = [], numbers = [];
    const line = () => {
      const row = document.createElement('div');
      row.className = 'steps';
      row.setAttribute('role','row');
      ui.grid.append(row);
      return row;
    };
    const header = (row, text, type) => {
      const h = document.createElement('span');
      h.textContent = text;
      h.setAttribute('role', type + 'header');
      row.append(h);
      return h;
    };
    const headings = line();
    header(headings, 'Step', 'column');
    for (let i = 1; i <= 16; i++) numbers.push(header(headings, String(i).padStart(2,'0'), 'column'));
    const rows = lanes.map(([key, name]) => {
      const row = line();
      row.id = key + 'Steps';
      row.dataset.lane = key;
      header(row, name, 'row');
      return row;
    });

    function buildCells() {
      rows.forEach((row, r) => {
        for (let i = 0; i < 16; i++) {
          const slot = document.createElement('div');
          slot.setAttribute('role', 'gridcell');
          const button = document.createElement('button');
          button.className = 'step';
          button.dataset.index = cells.length;
          button.tabIndex = cells.length === focusIndex ? 0 : -1;
          button.onclick = () => activate(r, i);
          slot.append(button);
          row.append(slot);
          cells.push(button);
        }
      });
    }

    function paint(loop, bar) {
      const p = current().params;
      rows.forEach((row,r) => {
        const [key, name] = lanes[r], track = trackAt(r);
        row.classList.toggle('muted', !p[track + 'On']);
        row.firstChild.title = p[track + 'On'] ? name : name + ' muted';
        for (let i = 0; i < 16; i++) {
          const button = cells[r*16+i];
          const entry = loop[track][bar * 16 + i];
          const value = r >= 3 ? entry[key] : entry;
          const pitches = !value ? 'Rest' : r >= 3 ? 'Hit' : r === 2 ? value.map(label).join(' ') : label(value.midi);
          const title = name + ', bar ' + (bar+1) + ', step ' + (i+1) + ', ' + pitches + (p[track+'On'] ? '' : ', muted');
          const text = value && r < 3 ? (r === 2 ? label(value[0]) : pitches) : '';
          if (button.textContent !== text) button.textContent = text;
          button.title = title;
          button.setAttribute('aria-label', title);
          button.setAttribute('aria-disabled', !editable());
          if (r >= 3) button.setAttribute('aria-pressed', !!value);
          else if (editable()) button.setAttribute('aria-haspopup','dialog');
          else button.removeAttribute('aria-haspopup');
          button.classList.toggle('active', !!value);
          if (r < 2) button.classList.toggle('long', value?.len > 1);
        }
      });
    }

    function showBar(bar) {
      pinned = bar;
      if (state.repeatBar !== null) state.repeatBar = bar;
      render(current()?.loop, true);
    }

    function render(loop, force = false) {
      const count = bars();
      if (!editable() || pinned >= count) {
        pinned = null;
        state.repeatBar = null;
      }
      const bar = shown();
      const switches = tracks.map(key=>current()?.params[key+'On']).join();
      const changed = force || previousSwitches !== switches || previousLoop !== loop || previousMode !== state.playMode || previousBar !== bar;
      const step = state.isPlaying && bar === state.currentBar ? state.currentStepInBar : -1;
      if (changed) {
        ui.gridWrap.hidden = !loop;
        ui.barTools.hidden = ui.copyBar.hidden = ui.pasteBar.hidden = !editable();
        ui.barActions.hidden = !loop;
        ui.gridHelp.textContent = editable() ? 'Select a note to edit it. Tap a drum step to toggle it.' :
          loop ? 'Arrangement preview. Choose Edit copy on a clip to change its notes.' : 'Save a loop, then choose Add to arrangement.';
        ui.repeatBtn.setAttribute('aria-pressed', Number.isInteger(state.repeatBar));
        updatePlaybackControls();
        if (editable()) {
          if (ui.barList.children.length !== count) {
            ui.barList.replaceChildren();
            for (let i = 0; i < count; i++) {
              const btn = document.createElement('button');
              btn.textContent = i + 1;
              btn.setAttribute('aria-label', 'Show bar ' + (i+1));
              btn.onclick = () => showBar(i);
              ui.barList.append(btn);
            }
          }
          [...ui.barList.children].forEach((btn, i) => btn.setAttribute('aria-pressed', i === bar));
          ui.followBtn.setAttribute('aria-pressed', pinned === null);
          ui.pasteBar.disabled = !clipboard;
        }
        if (!loop) {
          for (const cell of cells) cell.parentElement.remove();
          cells.length = 0;
        } else {
          if (!cells.length) buildCells();
          paint(loop, bar);
        }
        previousSwitches = switches;
        previousLoop = loop;
        previousBar = bar;
        previousMode = state.playMode;
      }
      if (!state.isPlaying && loop) ui.currentBar.textContent = (bar+1) + ' / ' + count;
      if (step !== previousStep || changed) {
        for (const i of [previousStep, step]) {
          if (i == null || i < 0) continue;
          numbers[i].classList.toggle('playing', i === step);
          rows.forEach((_,r) => cells[r*16+i]?.classList.toggle('playing', i === step));
        }
        previousStep = step;
      }
    }

    function setStep(row, index, value) {
      const track = trackAt(row);
      if (row >= 3) value = {...state.loop.drums[index], [lanes[row][0]]:value};
      if (JSON.stringify(value) === JSON.stringify(state.loop[track][index])) return;
      commit(() => { state.loop[track][index] = value; });
      render(state.loop, true);
    }

    function activate(row, i, clear = false) {
      if (!editable()) return;
      const bar = shown(), index = bar * 16 + i, note = state.loop[trackAt(row)][index];
      if (row >= 3) return setStep(row, index, clear ? false : !note[lanes[row][0]]);
      if (clear) return setStep(row, index, null);
      const p = state.params, degree = state.loop.progression[bar];
      const scale = getScaleMidis(p.key,p.scale,row === 1 ? Math.max(1,p.octave-2) : p.octave);
      target = {row, index, note, loop:state.loop};
      ui.editTitle.textContent = lanes[row][1] + ' · Bar ' + (bar+1) + ' · Step ' + (i+1);
      ui.pitched.hidden = row === 2;
      ui.chordField.hidden = row !== 2;
      ui.restBtn.disabled = !note;
      ui.noteError.textContent = '';
      if (row === 2) {
        ui.chord.value = (note || [0,2,4].map(n=>scale[(degree+n)%scale.length]-12)).map(label).join(' ');
      } else {
        ui.pitch.value = note?.midi ?? scale[degree % scale.length];
        ui.noteLength.value = note?.len ?? (row ? 2 : 1);
        ui.velocity.value = Math.round((note?.vel ?? .8) * 100);
        ui.velocity.oninput();
      }
      ui.noteDialog.showModal();
      (row === 2 ? ui.chord : ui.pitch).focus();
    }

    function readNote() {
      if (target.row === 2) return parseChord(ui.chord.value);
      const original = target.note?.vel;
      const vel = Math.round(original * 100) === +ui.velocity.value ? original : +ui.velocity.value / 100;
      return {midi:+ui.pitch.value, len:+ui.noteLength.value, vel};
    }

    for (let n = 127; n >= 0; n--) ui.pitch.add(new Option(label(n), n));
    for (let n = 1; n <= 16; n++) ui.noteLength.add(new Option(n + (n === 1 ? ' step' : ' steps'), n));
    ui.velocity.oninput = () => { ui.velocityLabel.textContent = ui.velocity.value + '%'; };
    ui.closeEdit.onclick = () => ui.noteDialog.close();
    ui.noteDialog.onclose = () => { target = null; stopAudition(); };
    ui.listenBtn.onclick = async () => {
      const editing = target;
      try {
        ui.noteError.textContent = '';
        await audition(trackAt(editing.row), readNote());
      } catch (error) {
        if (target === editing) ui.noteError.textContent = error.message;
      }
    };
    function finish(clear) {
      try {
        if (!editable() || state.loop !== target.loop) throw Error('The loop changed. Close this step and reopen it.');
        setStep(target.row, target.index, clear ? null : readNote());
        ui.noteDialog.close();
      } catch (error) { ui.noteError.textContent = error.message; }
    }
    ui.restBtn.onclick = () => finish(true);
    ui.noteForm.onsubmit = event => { event.preventDefault(); finish(false); };
    ui.followBtn.onclick = () => showBar(null);
    ui.repeatBtn.onclick = () => {
      state.repeatBar = state.repeatBar === null ? shown() : null;
      showBar(state.repeatBar);
    };
    ui.copyBar.onclick = () => {
      clipboard = copyBar(state.loop, shown());
      ui.pasteBar.disabled = false;
      message('Copied bar ' + (shown()+1) + '. Choose another bar, then Paste bar.');
    };
    ui.pasteBar.onclick = () => {
      const bar = shown();
      if (!clipboard || !editable()) return;
      if (JSON.stringify(copyBar(state.loop,bar)) === JSON.stringify(clipboard)) return message('This bar already matches the copy.');
      commit(() => pasteBar(state.loop, bar, clipboard));
      render(state.loop, true);
      message('Pasted all four layers into bar ' + (bar+1) + '. Undo restores it.');
    };
    // Leave all 16 cells in the keyboard grid. Narrow views can also move
    // a full page with a tap, without relying on a visible OS scrollbar.
    const wrap = ui.gridWrap;
    function pageSize() {
      return Math.max(0,wrap.clientWidth - rows[0].firstChild.offsetWidth);
    }
    function pageStatus() {
      const remaining = wrap.scrollWidth - wrap.clientWidth - wrap.scrollLeft;
      ui.stepPages.hidden = wrap.scrollWidth <= wrap.clientWidth + 2;
      ui.previousSteps.disabled = wrap.scrollLeft < 2;
      ui.nextSteps.disabled = remaining < 2;
    }
    ui.previousSteps.onclick = () => { wrap.scrollLeft -= pageSize(); };
    ui.nextSteps.onclick = () => { wrap.scrollLeft += pageSize(); };
    wrap.addEventListener('scroll', pageStatus, {passive:true});
    const observer = new ResizeObserver(pageStatus);
    observer.observe(wrap);
    observer.observe(ui.grid);
    ui.grid.addEventListener('focusin', event => {
      const index = Number(event.target.dataset.index);
      if (!Number.isInteger(index)) return;
      cells[focusIndex].tabIndex = -1;
      focusIndex = index;
      cells[focusIndex].tabIndex = 0;
    });
    ui.grid.onkeydown = event => {
      const index = Number(event.target.dataset.index);
      if (!Number.isInteger(index)) return;
      const r = Math.floor(index / 16), i = index % 16;
      const next = {
        ArrowLeft: Math.max(0,i-1)+16*r, ArrowRight: Math.min(15,i+1)+16*r,
        ArrowUp: Math.max(0,r-1)*16+i, ArrowDown: Math.min(5,r+1)*16+i,
        Home: event.ctrlKey ? 0 : 16*r, End: event.ctrlKey ? 95 : 16*r+15
      }[event.key];
      if (next != null) {
        event.preventDefault();
        cells[next].focus();
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        activate(r,i,true);
      }
    };
    return {render};
  }

  const api = {connect, parseChord, copyBar, pasteBar};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Sequencer = api;
})(globalThis);
