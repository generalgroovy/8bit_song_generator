# Rebuild 8-Bit Music

The studio makes original, repeatable patterns and lets a musician turn them into a song. The distinction that matters most is between a recipe and a performance. A key, seed and density describe how to start. The note arrays describe exactly what the musician chose to keep.

## Read the source in this order

| File | Question to answer |
| --- | --- |
| [index.html](index.html), [studio.css](studio.css) | Which controls exist before JavaScript runs? How does the desktop sidebar become a phone layout? |
| [composer.js](composer.js) | How does an integer seed turn into four arrays of sixteenth notes? |
| [pattern-tools.js](pattern-tools.js) | How can one part change while preserving the other layers? |
| [project-state.js](project-state.js) | Which data can cross a file boundary? What constitutes an undo step? |
| [sequencer.js](sequencer.js) | How do pinning, keyboard focus, editing and bar copies map to array offsets? |
| [app.js](app.js) | Who owns the editor, clip lists, autosave, event bindings and scheduling clocks? |
| [audio-engine.js](audio-engine.js), [midi.js](midi.js) | How do the same notes become either samples or timed instructions? |
| [skyline.js](skyline.js), [icon.svg](icon.svg) | How does the instrument get its visual identity without network requests? |
| [tests/](tests/), [Quality workflow](.github/workflows/quality.yml) | Which invariants run in Node, and which require a real browser? |

All production scripts are ordinary browser scripts. Their order at the end of the HTML makes dependencies explicit. Pure modules also expose CommonJS exports so Node can test the same functions. There is no bundler or runtime dependency. Playwright drives Chromium in development.

## State and execution

```text
controls → params → composer → editor loop ← manual edits / layer variations
                                  │
                             save a copy
                                  ↓
                              library → copy → arrangement
                                  │                 │
                         Edit copy └──→ editor ←────┘

editor or arrangement → ordered clips ┬→ Synth.step → Web Audio playback
                                      ├→ Synth.step → PCM16 WAV
                                      └→ MusicMidi.encode → format 1 MIDI
```

1. The entry script builds a UI lookup and state, connects the grid and binds events. It restores a validated local project or generates a starting loop, then synchronizes the controls and view. Audio is created on a Play or Preview gesture.
2. A project has `format: "8bit-music"`, version 1, an editor name, playback mode, parameters, the loop, `savedLoops` and `timeline`. Each clip holds its own ID, name, parameters and loop. Duplicate and load operations copy note data. The render cache can therefore compare clip references.
3. A loop has `bars × 16` entries per layer. Lead and bass use `{midi, len, vel}` or null. Harmony uses up to eight MIDI pitches or null. Each drum step stores three independent booleans. One progression degree per bar guides future generation. Hand-edited pitches can be outside the scale.
4. Save the previous project with `rememberProject()` once per logical edit. Rendering updates Undo and Redo and schedules a write after 400 ms. A direct grid edit refreshes just the grid and save controls. The clipboard, pinned bar, repeat selection, audio nodes, timers and history are temporary.
5. The validator rebuilds allowed fields, checks ranges, lengths, identities and clip counts before applying imports. Compact UTF-8 keeps dense backups under the 5 MB cap. A request number and a before/after comparison reject stale asynchronous reads. On page hide the controller stops playback, aborts export and flushes pending edits.

### Trace one edit

Pin bar 4. Move right from the first Lead cell and enter C♯5 with length 4. The zero-based offset is `(4 - 1) × 16 + (2 - 1) = 49`. Pitch 73 goes into `state.loop.lead[49]`. Preview creates a separate source. Cancel leaves the project intact. Apply snapshots history and changes one entry. Save loop, add that snapshot to the arrangement and clear the original step. Both copies still contain pitch 73. Undo restores the editor step.

### Safety and storage

A browser origin has separate current and backup keys. The last observed raw draft is compared against storage before writing. A different draft pauses saving and offers a choice. Recovery leaves unreadable data alone until the user explicitly keeps the current project. This check is useful for sequential edits in two tabs. Local storage has no atomic compare-and-swap, and a quota failure can prevent saving. JSON is the portable backup.

Snapshots trade CPU and memory for straightforward recovery. History trims to 30 entries and about four million characters, with at least one entry retained. A very large project may justify command-based undo or IndexedDB. Keep tests for exact-note recovery if changing either mechanism.

## How generation works

- `mulberry32(seed)` supplies a deterministic stream. Draw order matters. Adding a random draw before the drum logic changes every later result. The classic fixtures detect this.
- Build three octaves of scale pitches, choose a progression, then choose melody candidates with density, strong-beat, chord-tone and variation biases. Move candidates by octaves toward the previous pitch. A final octave fold keeps the result between 0 and 127.
- Classic retains the old harmony rules. Hook and Answer build harmony from scale degrees. They repeat selected bars after the main pass. Map a note to its scale degree, shift by the closest signed difference between the two chord roots, then reconstruct a MIDI pitch. The primed bar keeps a new last beat. Incomplete groups use the available bars.
- To vary only one layer, generate a candidate on the existing progression. Collect differing steps in the requested region, shuffle deterministically, then copy `ceil(differences × amount)` entries. The actual result travels in JSON.

## Two clocks, three outputs

At 120 BPM a quarter lasts 0.5 seconds and a sixteenth lasts 0.125 seconds. One 4/4 bar is 88,200 frames at 44,100 Hz. Rounding each sixteenth independently would drift because each is 5,512.5 frames long. Instead round absolute positions and subtract.

```text
frame(i) = round(i × 15 × sampleRate / tempo)
framesInStep(i) = frame(i + 1) - frame(i)
oddStepOffset = round(swing × 15 × sampleRate / tempo)
```

**Play.** A timer wakes roughly every 25 ms. It schedules about 130 ms ahead against the Web Audio clock. Each step becomes a short mono buffer with swing applied inside it. A queue of timestamps advances the display when those events are due. Late timers skip missed steps. A request ID cancels pending starts. Stop mutes the master, disconnects sources and resets the synth's ringing notes and delay. The playhead follows audio time with timer granularity. Hardware latency is additional.

**Synthesize.** The DSP keeps future contributions in a circular note buffer. A pitch maps to `440 × 2^((midi−69)/12)` Hz. Phase produces a triangle, pulse or saw. Polynomial corrections soften pulse and saw discontinuities. A descending sine makes the kick and seeded filtered noise makes the snare and hat. A delay line, low-pass smoothing, sample hold and quantization add character. The same step code runs for playback and WAV.

**WAV.** Freeze a copy at export start. For a loop, process about nine seconds of preceding steps and discard their samples to warm the effects. Emit one cycle. For an arrangement, emit each clip and append 600 ms including a final 10 ms fade. Write little-endian 16-bit samples into a RIFF file. The renderer yields between batches and honors cancellation. A ten-minute file needs about 53 MB for its PCM bytes, plus temporary buffers and the download blob. Finite tails cannot guarantee an inaudible join on every patch.

**MIDI.** Format 1 separates a 4/4 tempo map and four instrument tracks. At 960 ticks per quarter each sixteenth uses 240 ticks. Tempo changes alter time per tick. MIDI channel 10 carries drums. Encode nonnegative deltas as variable-length integers. End the old note before retriggering the same pitch, and release remaining notes at clip boundaries. The receiving synthesizer determines the sound.

## Rebuild and test incrementally

Start with `python -m http.server 8080 --bind 127.0.0.1` and [localhost](http://127.0.0.1:8080/). Use Node 22+ and the [browser setup in README](README.md#run-and-verify). For debugging, break on `setStep`, `scheduleAhead`, `Synth.step` or `flushProject` in browser developer tools. Inspect `captureProject()` and `state.audio?.sources.size`. Debug storage with a temporary profile so personal work stays intact.

| Stage | Build or modify | Independent acceptance check |
| --- | --- | --- |
| 1 | Generate a single seeded bar, then add all four tracks | Identical parameters produce identical arrays. Seed 133 in B major, register 6, eight bars, density and variation 1, chord bias .42 yields 116 at lead index 39. |
| 2 | Render a 16-step grid with roving keyboard focus | One Tab enters it. ArrowRight then Delete affects only step 2. Add a chord and verify a malformed pitch cannot close the editor. |
| 3 | Add snapshot copies, history and JSON | Mutating the editor leaves saved and placed notes intact. Save, import, Undo and Redo give exact equality. Try a broken file in a disposable profile. |
| 4 | Build the streaming voice and scheduler | The first displayed step remains 1 until the second onset. Stop leaves zero queued sources. Pin and repeat bar 3 for two passes. |
| 5 | Write PCM and MIDI | At 120 BPM a one-bar loop WAV has 176,444 bytes including the header. All five MIDI tracks end at tick 3,840. |
| 6 | Add a seventh preset in `PRESETS` | Selecting it twice yields identical notes. Undo restores prior notes, and muted switches are preserved. |
| 7 | Add a new waveform | Update both tone selectors, the project allowlist, synthesis and MIDI patch mapping. Test a valid round-trip, a rejected unknown shape and different rendered samples. |

Run `node --test tests/*.test.cjs` after each change. The VM tests extract targeted controller functions, so update their boundaries if renaming those functions. Run `node tests/browser.mjs` for library, arrangement and recovery journeys. Run `node tests/studio.mjs` for direct editing, repeated bars, sound, downloads and conflicting tabs. Neither suite evaluates human preference or physical speakers.

## Design references

[BeepBox](https://www.beepbox.co/3_0/) and [FamiStudio](https://famistudio.org/doc/basics/) informed direct editing and repeatable patterns. The grid follows the [WAI keyboard pattern](https://www.w3.org/WAI/ARIA/apg/patterns/grid/). The scheduling split is explained by [web.dev](https://web.dev/articles/audio-scheduling) and [MDN](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API/Advanced_techniques). See the [MIDI Association's file overview](https://midi.org/standard-midi-files), [message definitions](https://midi.org/summary-of-midi-1-0-messages) and [MDN's storage event reference](https://developer.mozilla.org/en-US/docs/Web/API/Window/storage_event) for interoperability and persistence.
