/* Seeded composition has no DOM, audio clock or storage dependencies. */
(function(root) {
  'use strict';
  const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const SCALES = {
    major: [0, 2, 4, 5, 7, 9, 11],
    minor: [0, 2, 3, 5, 7, 8, 10],
    harmonic_minor: [0, 2, 3, 5, 7, 8, 11],
    melodic_minor: [0, 2, 3, 5, 7, 9, 11],
    dorian: [0, 2, 3, 5, 7, 9, 10],
    phrygian: [0, 1, 3, 5, 7, 8, 10],
    lydian: [0, 2, 4, 6, 7, 9, 11],
    mixolydian: [0, 2, 4, 5, 7, 9, 10],
    locrian: [0, 1, 3, 5, 6, 8, 10],
    pentatonic_major: [0, 2, 4, 7, 9],
    pentatonic_minor: [0, 3, 5, 7, 10],
    blues: [0, 3, 5, 6, 7, 10],
    whole_tone: [0, 2, 4, 6, 8, 10],
    chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    double_harmonic: [0, 1, 4, 5, 7, 8, 11],
    hungarian_minor: [0, 2, 3, 6, 7, 8, 11],
    persian: [0, 1, 4, 5, 6, 8, 11],
    ukrainian_dorian: [0, 2, 3, 6, 7, 9, 10],
    romanian_minor: [0, 2, 3, 6, 7, 9, 10],
    phrygian_dominant: [0, 1, 4, 5, 7, 8, 10],
    lydian_dominant: [0, 2, 4, 6, 7, 9, 10],
    altered: [0, 1, 3, 4, 6, 8, 10],
    diminished_whole_half: [0, 2, 3, 5, 6, 8, 9, 11],
    diminished_half_whole: [0, 1, 3, 4, 6, 7, 9, 10],
    hirajoshi: [0, 2, 3, 7, 8],
    in_sen: [0, 1, 5, 7, 10],
    iwato: [0, 1, 5, 6, 10],
    yo: [0, 2, 5, 7, 9],
    enigmatic: [0, 1, 4, 6, 8, 10, 11],
    bebop_major: [0, 2, 4, 5, 7, 8, 9, 11],
    bebop_dominant: [0, 2, 4, 5, 7, 9, 10, 11]
  };

  function mulberry32(seed) {
    let t = seed >>> 0;
    return function() {
      t += 0x6D2B79F5;
      let r = Math.imul(t ^ (t >>> 15), 1 | t);
      r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }

  const pick = (rng, a) => a[Math.floor(rng() * a.length)];
  const chance = (rng, p) => rng() < p;

  function noteNameFromMidi(midi) {
    const name = NOTES[((midi % 12) + 12) % 12];
    const octave = Math.floor(midi / 12) - 1;
    return `${name}${octave}`;
  }

  function prettyScaleName(scale) {
    return scale
      .split("_")
      .map(part => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ");
  }

  function getScaleMidis(root, scale, octave) {
    const rootIndex = NOTES.indexOf(root);
    const intervals = SCALES[scale] || SCALES.minor;
    const base = 12 * (octave + 1) + rootIndex;
    const out = [];
    for (let oct = 0; oct < 3; oct++) intervals.forEach(i => out.push(base + i + oct * 12));
    return out;
  }


  // Phrase forms reuse a rhythm and contour, shifted by scale degrees to suit
  // the new chord. They consume no extra random numbers in the classic stream.
  function shapePhrase(notes, p, progression) {
    const intervals = SCALES[p.scale], n = intervals.length;
    const tonic = NOTES.indexOf(p.key);
    for (let bar = 1; bar < p.bars; bar++) {
      const phraseStart = bar - bar % 4;
      const slot = bar % 4;
      // Hook: A A' B A. Answer: A B A B'. A prime keeps a fresh final beat.
      if (!slot || slot === (p.form === 'hook' ? 2 : 1)) continue;
      const source = phraseStart + (p.form === 'answer' && slot === 3 ? 1 : 0);
      const shift = (progression[bar] - progression[source]) % n;
      const closest = Math.abs(shift) > n / 2 ? shift - Math.sign(shift) * n : shift;
      const length = (p.form === 'hook' ? slot === 1 : slot === 3) ? 12 : 16;
      for (let i = 0; i < length; i++) {
        const note = notes[source * 16 + i];
        if (!note) { notes[bar * 16 + i] = null; continue; }
        const offset = note.midi - tonic;
        const degree = intervals.indexOf((offset % 12 + 12) % 12) + closest;
        const octave = Math.floor(offset / 12) + Math.floor(degree / n);
        const midi = tonic + octave * 12 + intervals[(degree + n) % n];
        notes[bar * 16 + i] = {...note, midi: fitPitch(midi)};
      }
    }
  }

  function fitPitch(midi) {
    while (midi > 127) midi -= 12;
    while (midi < 0) midi += 12;
    return midi;
  }

  // A preset is a reproducible parameter recipe, never a stored recording.
  const PRESETS = [
    {name:'Arcade rush', key:'E', scale:'minor', tempo:158, octave:4, bars:4, form:'hook',
      density:.79, variation:.56, swing:.03, arpBias:.68, echo:.12, crunch:.4, seed:3075, leadWave:'square', bassWave:'triangle'},
    {name:'Cloud garden', key:'F', scale:'pentatonic_major', tempo:96, octave:4, bars:4, form:'answer',
      density:.42, variation:.18, swing:.17, arpBias:.36, echo:.29, crunch:.11, seed:521, leadWave:'triangle', bassWave:'triangle'},
    {name:'Neon drive', key:'A', scale:'dorian', tempo:128, octave:4, bars:8, form:'hook',
      density:.61, variation:.39, swing:.09, arpBias:.51, echo:.24, crunch:.29, seed:9063, leadWave:'sawtooth', bassWave:'square'},
    {name:'Boss fight', key:'C#', scale:'harmonic_minor', tempo:176, octave:4, bars:4, form:'answer',
      density:.88, variation:.82, swing:.01, arpBias:.72, echo:.08, crunch:.62, seed:7012, leadWave:'square', bassWave:'sawtooth'},
    {name:'Crystal cave', key:'D', scale:'hirajoshi', tempo:84, octave:4, bars:4, form:'hook',
      density:.38, variation:.29, swing:.06, arpBias:.28, echo:.38, crunch:.19, seed:6404, leadWave:'triangle', bassWave:'triangle'},
    {name:'Victory lap', key:'G', scale:'major', tempo:145, octave:4, bars:2, form:'hook',
      density:.72, variation:.33, swing:.1, arpBias:.81, echo:.13, crunch:.25, seed:864, leadWave:'square', bassWave:'triangle'}
  ];

  function generateLoopFromParams(p, fixedProgression = null) {
    const rng = mulberry32(Number(p.seed) || 1);
    const totalSteps = p.bars * 16;
    const leadScale = getScaleMidis(p.key, p.scale, p.octave);
    const bassScale = getScaleMidis(p.key, p.scale, Math.max(1, p.octave - 2));
    const chordDegrees = [0, 3, 4, 5];
    const generatedProgression = Array.from({ length: p.bars }, () => pick(rng, chordDegrees));
    const progression = fixedProgression ? [...fixedProgression] : generatedProgression;
    const lead = [];
    const bass = [];
    const drums = [];
    const harmony = [];
    let prevLead = leadScale[0];

    for (let step = 0; step < totalSteps; step++) {
      const bar = Math.floor(step / 16);
      const pos = step % 16;
      const strongBeat = pos % 4 === 0;
      const offbeat = pos % 2 === 1;
      const degree = progression[bar % progression.length];
      const chordPool = [degree, degree + 2, degree + 4].map(i => leadScale[i % leadScale.length]);
      const melodicPool = [...new Set([
        leadScale[degree % leadScale.length],
        leadScale[(degree + 1) % leadScale.length],
        leadScale[(degree + 2) % leadScale.length],
        leadScale[(degree + 4) % leadScale.length],
        leadScale[(degree + 6) % leadScale.length]
      ])].sort((a, b) => a - b);

      let leadNote = null;
      const shouldPlay = chance(rng, Math.min(0.97, p.density + (strongBeat ? 0.16 : 0) - (offbeat ? 0.06 : 0)));
      if (shouldPlay) {
        let candidate = pick(rng, chance(rng, p.arpBias) ? chordPool : melodicPool);
        if (chance(rng, p.variation * 0.65)) candidate += pick(rng, [-12, 0, 0, 12]);
        while (Math.abs(candidate - prevLead) > 8) candidate += candidate > prevLead ? -12 : 12;
        // Keep all previously valid seeds unchanged, even after long octave walks.
        candidate = fitPitch(candidate);
        prevLead = candidate;
        leadNote = {
          midi: candidate,
          len: strongBeat ? 1 : (chance(rng, 0.14) ? 2 : 1),
          vel: strongBeat ? 0.9 : 0.74
        };
      }
      lead.push(leadNote);

      let bassNote = null;
      if (strongBeat || chance(rng, 0.16 + p.variation * 0.24)) {
        const bassDegree = chance(rng, 0.18 + p.variation * 0.3) ? degree + 4 : degree;
        bassNote = {
          midi: bassScale[bassDegree % bassScale.length] - 12,
          len: strongBeat ? 2 : 1,
          vel: strongBeat ? 0.86 : 0.68
        };
      }
      bass.push(bassNote);

      drums.push({
        kick: strongBeat || (pos === 10 && chance(rng, 0.45 + p.variation * 0.3)),
        snare: pos === 4 || pos === 12 || (chance(rng, p.variation * 0.16) && (pos === 7 || pos === 15)),
        hat: chance(rng, 0.52 + p.density * 0.3) || pos % 4 === 2
      });

      let harmonyNotes = null;
      if (pos === 0 || pos === 8 || (chance(rng, p.variation * 0.12) && pos === 12)) {
        const root = leadScale[degree % leadScale.length] - 12;
        const minorish = [
          "minor", "harmonic_minor", "melodic_minor", "dorian", "phrygian",
          "locrian", "hungarian_minor", "persian", "romanian_minor",
          "ukrainian_dorian", "blues", "phrygian_dominant", "altered",
          "iwato", "in_sen"
        ];
        harmonyNotes = p.form && p.form !== 'free'
          ? chordPool.map(pitch => fitPitch(pitch - 12))
          : [root, root + (minorish.includes(p.scale) ? 3 : 4), root + 7];
      }
      harmony.push(harmonyNotes);
    }

    if (p.form === 'hook' || p.form === 'answer') shapePhrase(lead, p, progression);
    return { lead, bass, drums, harmony, progression, totalSteps };
  }

  const api = {NOTES, SCALES, PRESETS, mulberry32, pick, chance, noteNameFromMidi, prettyScaleName, getScaleMidis, generateLoopFromParams};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Composer = api;
})(globalThis);
