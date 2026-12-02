// Read a Guitar Pro file written by write-score.ts back into its notes.json, to correct a score by hand
// when the recording's features are gone.
//   npx tsx scripts/transcribe/read-score.ts <in.gp> <notes.json>
// Sixteenth grid only (div 4). write-score.ts on the result gives the same file again.
import { readFileSync, writeFileSync } from 'node:fs';
import * as alphaTab from '@coderline/alphatab';

const [inPath, outPath] = process.argv.slice(2);
const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(readFileSync(inPath!)));
const track = score.tracks[0]!;
const staff = track.staves[0]!;
const strings = staff.stringTuning.tunings.length;

interface NoteOut { s: number; d: number; string: number; fret: number; tie?: boolean }
let bpm = 0;
const bars = score.masterBars.map((mb, index) => {
  const notes: NoteOut[] = [];
  for (const beat of staff.bars[index]!.voices[0]!.beats) {
    if (beat.isRest) continue;
    if (beat.playbackStart % 240 !== 0 || beat.playbackDuration % 240 !== 0 || beat.notes.length !== 1) {
      throw new Error(`Bar ${index + 1}: not one voice on a sixteenth grid`);
    }
    const note = beat.notes[0]!;
    const s = beat.playbackStart / 240;
    const d = beat.playbackDuration / 240;
    const last = notes[notes.length - 1];
    // A note write-score.ts cut into several values comes back as one.
    if (note.isTieDestination && last && last.s + last.d === s) last.d += d;
    else notes.push({ s, d, string: note.string, fret: note.fret, ...(note.isTieDestination ? { tie: true } : {}) });
  }
  const tempo = mb.tempoAutomations[0]?.value;
  const changed = tempo !== undefined && tempo !== bpm;
  if (changed) bpm = tempo;
  return {
    ts: [mb.timeSignatureNumerator, mb.timeSignatureDenominator],
    ...(changed && index > 0 ? { bpm } : {}),
    ...(mb.section ? { section: mb.section.text } : {}),
    notes,
  };
});

const out = {
  title: score.title,
  artist: score.artist,
  album: score.album,
  notices: score.notices,
  trackName: track.name,
  tuning: [...staff.stringTuning.tunings].reverse(),
  bpm: score.masterBars[0]!.tempoAutomations[0]?.value ?? score.tempo,
  bars,
};
if (out.tuning.length !== strings) throw new Error('tuning');
writeFileSync(outPath!, JSON.stringify(out));
console.log(`${outPath}: ${bars.length} bars, ${bars.reduce((n, b) => n + b.notes.filter((x) => !x.tie).length, 0)} notes`);
