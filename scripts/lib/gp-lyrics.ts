// Lyrics from the Guitar Pro file (ADR-0024). Node only.
// alphaTab gives each beat its syllable but drops the track's lyrics text, which holds the line
// breaks and the [Section] comments, so that text is read from Content/score.gpif in the .gp zip.
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import type { Syllable } from '../../src/core/lyrics';
import { playOrderOf, writtenScoreOf, type Score, type Track } from './gp-import';

/** One file from a zip archive (stored or deflated), or null when it is not there. */
export function unzipEntry(zip: Buffer, name: string): Buffer | null {
  let eocd = zip.length - 22;
  while (eocd >= 0 && zip.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) return null;
  const count = zip.readUInt16LE(eocd + 10);
  let p = zip.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i++) {
    const method = zip.readUInt16LE(p + 10);
    const size = zip.readUInt32LE(p + 20);
    const nameLen = zip.readUInt16LE(p + 28);
    const extraLen = zip.readUInt16LE(p + 30);
    const commentLen = zip.readUInt16LE(p + 32);
    const offset = zip.readUInt32LE(p + 42);
    if (zip.toString('utf8', p + 46, p + 46 + nameLen) === name) {
      const start = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28);
      const data = zip.subarray(start, start + size);
      return method === 0 ? data : inflateRawSync(data);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

const unwrap = (text: string) => {
  const t = text.trim();
  const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(t);
  return (cdata ? cdata[1]! : t).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
};

/**
 * The first lyrics line of every track, by track index, from a Guitar Pro 7+ file; empty for older
 * formats. Guitar Pro keeps up to five lines per track (for later verses); only the first is used.
 */
export function gpLyricsTexts(file: string): string[] {
  let gpif: string;
  try {
    gpif = unzipEntry(readFileSync(file), 'Content/score.gpif')?.toString('utf8') ?? '';
  } catch {
    return [];
  }
  const texts = new Map<string, string>();
  for (const m of gpif.matchAll(/<Track id="(\d+)"[^>]*>([\s\S]*?)<\/Track>/g)) {
    const text = /<Lyrics[^>]*>\s*<Line>\s*<Text>([\s\S]*?)<\/Text>/.exec(m[2]!)?.[1];
    texts.set(m[1]!, text ? unwrap(text) : '');
  }
  // alphaTab numbers the tracks in the order of the master track's id list.
  const ids = /<MasterTrack>[\s\S]*?<Tracks>([^<]*)<\/Tracks>/.exec(gpif)?.[1]?.trim().split(/\s+/) ?? [...texts.keys()];
  return ids.map((id) => texts.get(id) ?? '');
}

const lyricOf = (beat: Score['tracks'][number]['staves'][number]['bars'][number]['voices'][number]['beats'][number]): string | null => {
  const text = beat.lyrics?.[0]?.trim();
  return text ? text : null;
};

/** Syllables sung on a track's first voice, in written order. */
function countSyllables(track: Track): number {
  let n = 0;
  for (const bar of track.staves[0]!.bars) for (const beat of bar.voices[0]?.beats ?? []) if (lyricOf(beat)) n++;
  return n;
}

/** The vocal track: the sidecar's choice (name or index), else the track with the most sung syllables. */
export function pickLyricsTrack(score: Score, hint?: string | number): Track | null {
  const written = writtenScoreOf(score);
  if (hint !== undefined) {
    const t = typeof hint === 'number' ? written.tracks[hint] : written.tracks.find((tr) => tr.name === hint);
    if (!t) throw new Error(`lyrics.track ${JSON.stringify(hint)} not found`);
    return t;
  }
  let best: Track | null = null;
  let most = 0;
  for (const t of written.tracks) {
    const n = countSyllables(t);
    if (n > most) [best, most] = [t, n];
  }
  return best;
}

/** A correction of where the syllables sit, from a bar of the written score on (`lyrics.nudge`). */
export interface LyricNudge {
  bar: number;
  by: number;
}

type Beat = Score['tracks'][number]['staves'][number]['bars'][number]['voices'][number]['beats'][number];

/** A beat that only holds notes on from the beat before: every note is the end of a tie. */
const isTied = (beat: Beat) => beat.notes.length > 0 && beat.notes.every((n) => n.isTieDestination);

/** A beat Guitar Pro gives no syllable: a tied one, or a grace note (alphaTab makes it a beat of its own). */
const isUnsung = (beat: Beat) => isTied(beat) || beat.graceType !== 0;

/**
 * The syllable of every sung beat of a track's first voice, in written order (ADR-0039).
 *
 * alphaTab hands the entries of a track's lyrics text to the beats that are not rests, one after
 * the other: a syllable, or a blank where the text has an extra space. Guitar Pro does not give a
 * tied note a syllable (it holds the one before), nor a grace note. So in a file with ties or
 * grace notes alphaTab's syllables come early, by one note for each of them so far. They are
 * handed out again here: a syllable goes to the next beat that is neither tied nor a grace note,
 * and a blank skips the next beat of any kind (older tabs have a blank typed for a tied note,
 * newer ones for a note that is sung on the syllable before).
 *
 * This is done only where a tied beat or a grace note carries a syllable, which is alphaTab's
 * hand. Syllables stored on the beats themselves are kept.
 *
 * `nudges` correct a vocal track whose text does not fit its notes (`lyrics.nudge` in song.yaml),
 * from the first syllable that would land in `bar` (a bar of the score as written) or later:
 * - `by: 1`: that syllable and those after it sit one sung note later;
 * - `by: -1`: the last sung note before it that was left without a syllable (a blank had taken
 *   it) gets one: the syllables after that note move one note earlier.
 */
export function beatSyllables(track: Track, nudges: LyricNudge[] = []): Map<Beat, string> {
  const beats: Beat[] = [];
  const barOf: number[] = [];
  track.staves[0]!.bars.forEach((bar, bi) => {
    for (const b of bar.voices[0]?.beats ?? [])
      if (!b.isEmpty && !b.isRest) {
        beats.push(b);
        barOf.push(bi + 1);
      }
  });
  const texts = beats.map(lyricOf);
  const out = new Map<Beat, string>();
  const pending = [...nudges].sort((a, b) => a.bar - b.bar);
  if (pending.length === 0 && !beats.some((b, i) => texts[i] !== null && isUnsung(b))) {
    beats.forEach((b, i) => texts[i] !== null && out.set(b, texts[i]!));
    return out;
  }
  const first = texts.findIndex((x) => x !== null);
  let last = texts.length - 1;
  while (texts[last] === null) last--;
  const given = new Array<string | null>(beats.length).fill(null);
  const sungBefore = (j: number) => {
    do j--;
    while (j >= first && isUnsung(beats[j]!));
    return j;
  };
  let i = first;
  for (const text of texts.slice(first, last + 1)) {
    if (text !== null) while (i < beats.length && isUnsung(beats[i]!)) i++;
    while (text !== null && i < beats.length && pending.length > 0 && barOf[i]! >= pending[0]!.bar) {
      const { bar, by } = pending.shift()!;
      for (let k = 0; k < Math.abs(by); k++) {
        if (by > 0) {
          do i++;
          while (i < beats.length && isUnsung(beats[i]!));
          continue;
        }
        let free = sungBefore(i);
        while (free >= first && given[free] !== null) free = sungBefore(free);
        if (free < first) throw new Error(`lyrics.nudge: no sung note without a syllable before bar ${bar}`);
        // Every syllable after the free note moves onto the sung note before it.
        const chain = [free];
        for (let j = free + 1; j < i; j++) if (!isUnsung(beats[j]!)) chain.push(j);
        for (let c = 0; c + 1 < chain.length; c++) given[chain[c]!] = given[chain[c + 1]!]!;
        i = chain[chain.length - 1]!;
        given[i] = null;
      }
    }
    if (i >= beats.length) break;
    if (text !== null) given[i] = text;
    i++;
  }
  given.forEach((text, j) => text !== null && out.set(beats[j]!, text));
  return out;
}

/**
 * The track's syllables in played order, with absolute ticks of the (unrolled) score. A syllable
 * lasts over its beat and every following note that has no syllable of its own (ties and slurs);
 * a rest ends it. `index` counts syllables in written order, matching `lyricChunks` of the text.
 */
export function lyricSyllables(score: Score, trackIndex: number, nudges: LyricNudge[] = []): Syllable[] {
  const written = writtenScoreOf(score);
  const order = playOrderOf(score) ?? written.masterBars.map((_, i) => i);
  const sung = beatSyllables(written.tracks[trackIndex]!, nudges);
  let index = 0;
  const perBar = written.tracks[trackIndex]!.staves[0]!.bars.map((bar) =>
    (bar.voices[0]?.beats ?? [])
      .filter((b) => !b.isEmpty)
      .map((b) => {
        const text = sung.get(b) ?? null;
        return { text, index: text ? index++ : -1, tick: b.playbackStart, dur: b.playbackDuration, rest: b.isRest };
      }),
  );
  const out: Syllable[] = [];
  order.forEach((w, p) => {
    const barStart = score.masterBars[p]!.start;
    for (const b of perBar[w] ?? []) {
      const start = barStart + b.tick;
      const last = out[out.length - 1];
      if (b.text) out.push({ text: b.text, start, end: start + b.dur, index: b.index });
      else if (!b.rest && last && last.end === start) last.end = start + b.dur;
    }
  });
  return out;
}
