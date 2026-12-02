// Print the notes of every track of a Guitar Pro file for a range of bars, one line per bar and track.
//   npx tsx scripts/transcribe/dump-bars.ts <file.gp> <from bar> <to bar>
import { readFileSync } from 'node:fs';
import * as alphaTab from '@coderline/alphatab';

const [path, from, to] = process.argv.slice(2);
const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(readFileSync(path!)));
const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const name = (pitch: number) => `${names[pitch % 12]}${Math.floor(pitch / 12) - 1}`;

for (let n = Number(from); n <= Number(to); n++) {
  const mb = score.masterBars[n - 1];
  if (!mb) break;
  console.log(`bar ${n} ${mb.timeSignatureNumerator}/${mb.timeSignatureDenominator}`);
  for (const track of score.tracks) {
    if (track.staves[0]!.isPercussion) continue;
    const bar = track.staves[0]!.bars[n - 1]!;
    const beats = bar.voices[0]!.beats.map((beat) => {
      const at = beat.playbackStart / 960;
      if (beat.isRest) return `${at}:r`;
      const notes = [...beat.notes].sort((a, b) => a.realValue - b.realValue);
      return `${at}:${notes.map((x) => `${name(x.realValue)}${x.isTieDestination ? '~' : ''}`).join('+')}`;
    });
    console.log(`  ${track.name.padEnd(24)} ${beats.join(' ')}`);
  }
}
