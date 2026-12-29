# 8-Bit Music

[Open the studio](https://generalgroovy.github.io/8bit_song_generator/) · [Learn how to rebuild it](LEARNING.md) · [Project overview](https://generalgroovy.web.app/apps/8-bit-loop-generator/)

Make a chiptune loop, edit its notes, arrange independent clips and download audio or a multi-track MIDI file. The studio runs in your browser. It needs no account, server-side synthesis, samples or runtime packages.

## From a first loop to a song

1. **Press Play loop.** Pick one of six presets, try **New pattern** for a fresh seed with the same settings, or **Surprise me** to change the settings too. Presets respect your current layer switches.
2. **Choose a bar.** Click a lead or bass step to change its pitch, length and velocity. Click a harmony step to type a chord such as `C4 Eb4 G4`. Use **Preview** before applying. Tap individual kick, snare and hi-hat cells to switch hits. A line marks a longer note. Harmony cells show the first pitch.
3. **Refine the phrase.** A numbered bar pins the view. **Repeat bar** limits playback to the displayed bar. **Follow** restores full-loop playback and follows the playhead. **Copy bar** and **Paste bar** copy all four layers exactly, retaining the destination's generation settings and progression. On small screens swipe the grid or use the arrows below it.
4. **Build a variation.** Open **Shape one layer**, choose the layer and optionally a single bar. A little, Half and All change 25%, 50% or 100% of the steps that differ from a fresh candidate. The other layers stay intact. Muted layers can still be edited.
5. **Save loop** stores a named snapshot. **Add to arrangement** makes another independent copy. Reorder with arrows or drag, repeat with **Copy**, and audition with **Play from here**. Playback wraps at the end. **Edit copy** brings a clip back into the editor without changing its source. Use **This loop** to hear editor changes.
6. **Project & export** offers editable JSON, WAV and MIDI downloads. On small screens this menu is called **Project**. The editor loop and arrangement have separate export buttons. Repeat bar never shortens an export.

### What changes the music?

| Control | Effect |
| --- | --- |
| Key, scale, bars, phrase, seed, density, variation, register, chord tones | Recompose notes. Save the loop or use Undo to keep an earlier version. |
| Tempo, swing, layer switches, tones, echo, crunch | Keep the notes. Changes affect newly scheduled sound. |
| Classic | Preserves the original seeded generator for valid seeds. Out-of-range pitches now move by octaves into the MIDI range. |
| Hook or Answer under Melody & rhythm | Four-bar groups reuse a lead rhythm and contour on new chords. Harmony follows the chosen scale. A prime in A A′ B A or A B A B′ means the ending beat is freshly generated. |

The editor, library and arrangement store the **actual notes**. A seed alone cannot recreate manual edits, bar pastes or variations.

### Keyboard

Tab enters the grid once. Use arrows to move, Home or End to reach a row edge, and Ctrl with Home or End to reach a corner. Enter or Space activates a step. Delete or Backspace clears it. Escape cancels a note edit or dismisses the project menu. Space outside a control starts or stops playback. Ctrl/⌘ Z undoes and Ctrl/⌘ Shift Z redoes outside input controls.

## Keeping your work

Autosave is local to this browser and site. The portfolio, GitHub Pages and localhost each have separate storage. Use **Download project** before switching devices, clearing site data or making important changes. **Open project** validates the whole backup before applying it. Undo restores the previous workspace.

- Version 1 projects retain the editor, settings, notes and up to 64 saved loops plus 64 arranged clips. The import limit is 5 MB. Clip names are limited to 120 characters.
- When possible, autosave preserves the previous valid draft. If a draft is damaged or another tab changes it, automatic writes pause. Download a backup first. Reload to use the other tab's version or select **Keep this project** to replace the stored draft with this tab's work. Simultaneous writes can still race. Storage quotas vary.
- Undo covers generation, variations, manual edits, pastes, clip operations and imports. It stops playback. Sound, mute, tempo, name and view changes have no separate undo step. History is session-only, limited to 30 entries and roughly four million characters, with at least one entry retained.

## Which file should I use?

| File | What travels with it |
| --- | --- |
| JSON | The editable project. Use this for backups. |
| Loop WAV | One full musical cycle rounded to the closest 44.1 kHz sample. Preceding notes and echo are warmed up before the cycle. Test the join in the destination engine. |
| Arrangement WAV | All clips plus a 600 ms ending with a short fade. WAV uses the same synth and effects as live playback, mono 16-bit PCM, up to ten minutes of music. You can cancel a render. |
| MIDI | Format 1 with a tempo map and separate Lead, Bass, Harmony and Drums tracks. Includes swing, note velocities, mutes and clip tempo changes. The receiving instrument determines timbre. Echo and crunch are audio-only. Same-pitch retriggers end the previous note and clip boundaries release held notes. |

The new synthesizer can sound different from older releases. A cold playback start has no preceding notes. Loop export includes a finite warm-up. Background tabs, slow devices and output latency can affect live timing.

## Run and verify

Serve the repository root with `python -m http.server 8080 --bind 127.0.0.1`, then open [the local studio](http://127.0.0.1:8080/). There is no compilation step. For static hosting, keep the root HTML, stylesheet, icon and all root JavaScript files together.

Use Node 22 or newer for the test commands. Only browser tests need Playwright. On Windows, use `npm.cmd` and `npx.cmd` if PowerShell blocks the script wrappers.

```sh
node --test tests/*.test.cjs
npm install --no-save --package-lock=false playwright@1.56.1
npx playwright install chromium
node tests/browser.mjs
node tests/studio.mjs
```

[CI](.github/workflows/quality.yml) runs both browser suites. Set `STUDIO_WIDTHS=1366,390` for desktop and touch-sized editor checks, or `LIVE_URL` to test an existing deployment with a fresh browser profile. The original workflow also covers 320 px and landscape. `CHROMIUM_PATH` and `PLAYWRIGHT_PATH` can select an existing executable and Playwright module. Reports and screenshots go in `test-results/`. Never commit personal projects or test profiles.

See [LEARNING.md](LEARNING.md) for a source map, an event trace, testing exercises and design references. Earlier [quality](PROJECT-QUALITY-2026-10-06.md), [UX](PROJECT-UX-2026-10-07.md) and [arrangement](PROJECT-UX-FLOW-2026-10-07.md) records describe previous versions.
