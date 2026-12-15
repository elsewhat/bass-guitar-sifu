// Lyrics (ADR-0024): syllables from the Guitar Pro vocal track → words and lines, plain lyrics.text
// → lines, and the playhead's place in the lyrics. Pure; shared by the build scripts and the app.
import type { LyricLine, LyricWord } from './model';
import { PPQ } from './model';

/** One sung syllable in played order, as the importer reads it from the vocal track. */
export interface Syllable {
  text: string; // the beat's lyric in Guitar Pro form: "Ki-" continues into the next syllable, "-" holds the last one
  start: number; // absolute tick
  end: number; // absolute tick, tied and slurred notes included
  index: number; // position among the track's lyric beats in written order (repeats play an index again)
}

export interface TextChunk {
  text: string;
  line: number; // 0-based line of the lyrics text
}

/**
 * The track's lyrics text cut into beat syllables, the way Guitar Pro hands them out: spaces and
 * line breaks end a syllable, a dash ends it and stays on it, every further dash is a held syllable
 * of its own ("oh--" → "oh-", "-"), and `[…]` is a comment. Same rules as alphaTab's `Lyrics`, plus
 * the line each syllable is on; empty syllables are dropped.
 */
export function lyricChunks(text: string): TextChunk[] {
  const out: TextChunk[] = [];
  const str = text.replace(/\r\n?/g, '\n');
  const add = (t: string, line: number) => t !== '' && out.push({ text: t, line });
  let state: 'between' | 'start' | 'word' | 'comment' | 'dash' = 'start';
  let skipSpace = false;
  let start = 0;
  let startLine = 0;
  let line = 0;
  let p = 0;
  while (p < str.length) {
    const c = str[p]!;
    if (state === 'between') {
      if (c === ' ' ? !skipSpace : c !== '\n' && c !== '\t') {
        skipSpace = false;
        state = 'start';
        continue;
      }
    } else if (state === 'start') {
      if (c === '[') state = 'comment';
      else {
        start = p;
        startLine = line;
        state = 'word';
        continue;
      }
    } else if (state === 'comment') {
      if (c === ']') state = 'start';
    } else if (state === 'word') {
      if (c === '-') state = 'dash';
      else if (c === ' ' || c === '\n') {
        add(str.slice(start, p), startLine);
        state = 'between';
      }
    } else if (c !== '-') {
      // After one or more dashes: the syllable keeps the first, each extra dash is a held syllable.
      const dashes = /-+$/.exec(str.slice(start, p))![0].length;
      add(str.slice(start, p - dashes + 1), startLine);
      for (let k = 1; k < dashes; k++) add('-', startLine);
      skipSpace = true;
      state = 'between';
      continue;
    }
    if (c === '\n') line++;
    p++;
  }
  if (state === 'word' || state === 'dash') add(str.slice(start, p), startLine);
  return out;
}

interface LineMeta {
  section: string | null;
  gap: boolean;
  /** `[bar 12]` or `[bar 12.3]` above the line: where it starts, as a bar and a beat (ADR-0039). */
  at?: { bar: number; beat: number };
}

const BAR_MARK = /^bar\s+(\d+)(?:\.(\d+))?$/i;

/**
 * Section comments and stanza breaks of a lyrics text, per line that has words: a line that is only
 * `[Verse 1]` names the next line's section, a blank line between two lines marks a stanza break.
 */
function lineMeta(text: string): Map<number, LineMeta> {
  const meta = new Map<number, LineMeta>();
  let section: string | null = null;
  let at: LineMeta['at'];
  let blank = false;
  let seen = false;
  text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .forEach((raw, i) => {
      const line = raw.trim();
      const comment = /^\[([^\]]*)\]$/.exec(line);
      const mark = comment && BAR_MARK.exec(comment[1]!.trim());
      if (mark) at = { bar: Number(mark[1]), beat: Number(mark[2] ?? 1) };
      else if (comment) section = comment[1]!.trim() || section;
      else if (line.replace(/\[[^\]]*\]/g, '').trim() === '') blank = true;
      else {
        meta.set(i, { section, gap: seen && (blank || section !== null), ...(at ? { at } : {}) });
        section = null;
        at = undefined;
        blank = false;
        seen = true;
      }
    });
  return meta;
}

/** Plain lyrics (`lyrics.text` in song.yaml): one line per text line, `[Chorus]` lines and blank lines as in `lineMeta`. */
export function parseLyricsText(text: string): LyricLine[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  return [...lineMeta(text)].map(([i, m]) => ({ text: lines[i]!.trim().replace(/\s+/g, ' '), section: m.section, gap: m.gap, words: [] }));
}

/**
 * The `[bar N]` and `[bar N.B]` marks of a lyrics text (bar, and beat in quarter notes), by the
 * index of the line they stand above, as `parseLyricsText` counts the lines.
 */
export function lyricBarMarks(text: string): Map<number, { bar: number; beat: number }> {
  const out = new Map<number, { bar: number; beat: number }>();
  [...lineMeta(text).values()].forEach((m, i) => m.at && out.set(i, m.at));
  return out;
}

/** Rules for cutting lines when the lyrics text gives none, or gives lines longer than `maxWords`. */
export const LINE_SPLIT = {
  /** Always a new line after a rest this long. */
  longRest: 4 * PPQ,
  /** A new line after a rest this long, or after a sentence end, once the line has `minWords` words. */
  rest: PPQ,
  minWords: 4,
  /** A new line before a capitalised word (not "I", "I'm", …) once the line has this many words. */
  capitalWords: 3,
  /** A new line after a comma once the line has this many words. */
  commaWords: 6,
  /** A new line once a line has this many words. */
  maxWords: 12,
} as const;

/**
 * Words and lines of synced lyrics. Syllables join into words ("Ki-" + "lling"), a lone "-" holds
 * the previous syllable. The lines come from the lyrics text when its syllables match the beat
 * syllables one to one; otherwise, or when the text has no line breaks, they are cut at rests,
 * punctuation and capitals (`LINE_SPLIT`). A long rest ends a line in either case, and a repeat (the index
 * going back) starts a new line.
 */
export function syncedLyrics(syllables: Syllable[], text: string | null): { lines: LyricLine[]; fromText: boolean } {
  const chunks = text ? lyricChunks(text) : [];
  const fromText =
    chunks.length > 1 &&
    chunks[chunks.length - 1]!.line > chunks[0]!.line &&
    syllables.every((s) => chunks[s.index]?.text === s.text) &&
    new Set(syllables.map((s) => s.index)).size === chunks.length;
  const meta = fromText ? lineMeta(text!) : new Map<number, LineMeta>();
  const textWords = new Map<number, number>(); // words per text line
  chunks.forEach((c, i) => {
    const joined = i > 0 && chunks[i - 1]!.line === c.line && chunks[i - 1]!.text.endsWith('-');
    if (c.text !== '-' && !joined) textWords.set(c.line, (textWords.get(c.line) ?? 0) + 1);
  });

  const lines: LyricLine[] = [];
  let words: LyricWord[] = [];
  let lineMetaOf: LineMeta = { section: null, gap: false };
  let lineId = -1;
  let prevIndex = -1;
  let joinNext = false;

  const endLine = () => {
    if (words.length) lines.push({ text: words.map((w) => w.text).join(' '), section: lineMetaOf.section, gap: lineMetaOf.gap, words });
    words = [];
    joinNext = false;
  };

  for (const s of syllables) {
    const last = words[words.length - 1];
    if (s.text === '-') {
      if (last) last.end = Math.max(last.end, s.end);
      prevIndex = s.index;
      continue;
    }
    const rest = last ? s.start - last.end : 0;
    const id = fromText ? chunks[s.index]!.line : -1;
    const clean = s.text.replace(/\+/g, ' ').replace(/_+$/, '');
    // Text lines longer than `maxWords` are cut by the same rules as lyrics without line breaks.
    const byRules = !fromText || (textWords.get(id) ?? 0) > LINE_SPLIT.maxWords;
    const newLine =
      !last ||
      s.index < prevIndex ||
      (fromText && id !== lineId) ||
      (!joinNext && (rest >= LINE_SPLIT.longRest || (byRules && softBreak(words, rest, clean))));
    if (newLine) {
      endLine();
      // A text line cut by a long rest keeps its section and stanza break on the first part only.
      lineMetaOf = fromText && id !== lineId ? (meta.get(id) ?? { section: null, gap: false }) : { section: null, gap: false };
      lineId = id;
    }
    const continues = clean.endsWith('-');
    const parts = clean.replace(/-+$/, '').split(/\s+/).filter(Boolean);
    const tail = words[words.length - 1];
    parts.forEach((part, k) => {
      if (k === 0 && joinNext && tail) {
        tail.text += part;
        tail.end = Math.max(tail.end, s.end);
      } else words.push({ text: part, start: s.start, end: s.end });
    });
    joinNext = continues;
    prevIndex = s.index;
  }
  endLine();
  return { lines, fromText };
}

function softBreak(words: LyricWord[], rest: number, next: string): boolean {
  const n = words.length;
  const prev = words[n - 1]?.text ?? '';
  const capital = /^["'(]?\p{Lu}/u.test(next) && !/^I(?:'\w+)?\b/.test(next);
  return (
    n >= LINE_SPLIT.maxWords ||
    (n >= LINE_SPLIT.capitalWords && capital) ||
    (n >= LINE_SPLIT.minWords && (rest >= LINE_SPLIT.rest || /[.!?;:]["')]?$/.test(prev))) ||
    (n >= LINE_SPLIT.commaWords && /,["')]?$/.test(prev))
  );
}

/** How long before its first word a line becomes the current one, so it can be read ahead. */
export const LINE_LEAD = 2 * PPQ;

/**
 * Tick at which each line becomes the current line: when the previous line's last word has ended,
 * but at most `LINE_LEAD` before its own first word. The first line is current from the start.
 */
export function lineSwitchTicks(lines: LyricLine[]): number[] {
  return lines.map((line, i) => {
    if (i === 0) return -Infinity;
    const start = line.words[0]?.start ?? 0;
    const prevEnd = lines[i - 1]!.words.at(-1)?.end ?? start;
    return Math.min(start, Math.max(prevEnd, start - LINE_LEAD));
  });
}

export interface LyricsCursor {
  line: number; // current line
  sung: number; // words of the current line that have started
  active: boolean; // the last started word is still being sung
}

/** The current line and word at a tick (synced lyrics). `switches` is `lineSwitchTicks(lines)`. */
export function lyricsCursor(lines: LyricLine[], switches: number[], tick: number): LyricsCursor {
  let lo = 0;
  let hi = switches.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (switches[mid]! <= tick) lo = mid;
    else hi = mid - 1;
  }
  const words = lines[lo]?.words ?? [];
  let sung = 0;
  while (sung < words.length && words[sung]!.start <= tick) sung++;
  return { line: lo, sung, active: sung > 0 && tick < words[sung - 1]!.end };
}

/** What `alignLyrics` did with the words, for the build's warnings. */
export interface LyricsAlignment {
  lines: LyricLine[];
  /** Words of the text. */
  words: number;
  /** Words of the text that took the time of the same sung word. */
  same: number;
  /** Words of the text that took the time of a different sung word in their place. */
  replaced: number;
  /** Words of the text with no sung word: they are spread between their neighbours. */
  placed: number;
  /** Sung words that are not in the text, and the longest run of them. */
  dropped: number;
  longestDropped: number;
  /** Lines whose bar mark is before the sung word in front of it or after the next one: the mark is not used. */
  misplacedMarks: number[];
}

const wordKey = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** 2 for the same word, 1 for a near one (one letter off, or one starts the other), −1 otherwise. */
function wordScore(a: string, b: string): number {
  if (a === '' || b === '') return -1;
  if (a === b) return 2;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  if (s.length >= 3 && l.startsWith(s)) return 1;
  if (s.length < 4 || l.length - s.length > 1) return -1;
  // One substitution, insertion or deletion.
  let i = 0;
  while (i < s.length && s[i] === l[i]) i++;
  const rest = s.length === l.length ? s.slice(i + 1) === l.slice(i + 1) : s.slice(i) === l.slice(i + 1);
  return rest ? 1 : -1;
}

/**
 * Synced lyrics with the words and lines of a lyrics text and the timing of the sung words
 * (ADR-0039): for a vocal track whose words are wrong or have no lines. The two word lists are
 * aligned as a whole (Needleman–Wunsch: same word 2, near word 1, other word −1, a word left out
 * −1). A text word takes the time of the sung word it is aligned with, also when that is another
 * word (a misheard one). Text words without a sung word share the time between their neighbours;
 * sung words without a text word are left out.
 *
 * `pins` gives the start tick of lines that are marked with a bar (`lyricBarMarks`), by line
 * index. A pin places the line's first word, also when that word was aligned with a sung word (the
 * sung word is then left out); the words after it that have no sung word follow an eighth note apart.
 */
export function alignLyrics(text: LyricLine[], sung: LyricWord[], pins: Map<number, number> = new Map()): LyricsAlignment {
  const tokens = text.flatMap((line, li) => line.text.split(/\s+/).filter(Boolean).map((t) => ({ text: t, key: wordKey(t), line: li })));
  const keys = sung.map((w) => wordKey(w.text));
  const n = tokens.length;
  const m = sung.length;
  const GAP = -1;
  const score = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  for (let i = 1; i <= n; i++) score[i]![0] = i * GAP;
  for (let j = 1; j <= m; j++) score[0]![j] = j * GAP;
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++)
      score[i]![j] = Math.max(score[i - 1]![j - 1]! + wordScore(tokens[i - 1]!.key, keys[j - 1]!), score[i - 1]![j]! + GAP, score[i]![j - 1]! + GAP);

  const partner = new Array<number>(n).fill(-1);
  let same = 0;
  let replaced = 0;
  const droppedAt: number[] = [];
  for (let i = n, j = m; i > 0 || j > 0; ) {
    const s = i > 0 && j > 0 ? wordScore(tokens[i - 1]!.key, keys[j - 1]!) : 0;
    if (i > 0 && j > 0 && score[i]![j] === score[i - 1]![j - 1]! + s) {
      partner[i - 1] = j - 1;
      if (s > 0) same++;
      else replaced++;
      i--;
      j--;
    } else if (i > 0 && score[i]![j] === score[i - 1]![j]! + GAP) i--;
    else droppedAt.push(--j);
  }

  // A bar mark must lie between the sung words around its line, and after the mark before it.
  const marks = new Map<number, number>();
  const misplacedMarks: number[] = [];
  let floor = -Infinity;
  for (let x = 0; x < n; x++) {
    const line = tokens[x]!.line;
    const p = partner[x]!;
    if ((x > 0 && tokens[x - 1]!.line === line) || !pins.has(line)) {
      if (p >= 0) floor = Math.max(floor, sung[p]!.end);
      continue;
    }
    const pin = pins.get(line)!;
    let y = x + 1;
    while (y < n && partner[y]! < 0) y++;
    if (pin >= floor && (y === n || pin <= sung[partner[y]!]!.start)) {
      // The mark is the owner's word: it wins over a sung word the line's first word was aligned with.
      if (p >= 0) {
        if (wordScore(tokens[x]!.key, keys[p]!) > 0) same--;
        else replaced--;
        droppedAt.push(p);
        partner[x] = -1;
      }
      marks.set(line, pin);
      floor = pin;
    } else {
      misplacedMarks.push(line);
      if (p >= 0) floor = Math.max(floor, sung[p]!.end);
    }
  }

  // Times: from the partner, else shared out between the timed neighbours.
  const STEP = PPQ / 2; // for words before the first or after the last timed word
  const times: { start: number; end: number }[] = new Array(n);
  for (let i = 0; i < n; ) {
    if (partner[i]! >= 0) {
      times[i] = { start: sung[partner[i]!]!.start, end: sung[partner[i]!]!.end };
      i++;
      continue;
    }
    // A run of words without a sung word; it ends before the next pinned line.
    const pinned = (x: number) => (x === 0 || tokens[x - 1]!.line !== tokens[x]!.line) && marks.has(tokens[x]!.line);
    let k = i + 1;
    while (k < n && partner[k]! < 0 && !pinned(k)) k++;
    const count = k - i;
    const pin = pinned(i) ? marks.get(tokens[i]!.line)! : null;
    const before = pin ?? (i > 0 ? times[i - 1]!.end : null);
    const next = k < n ? (partner[k]! >= 0 ? sung[partner[k]!]!.start : marks.get(tokens[k]!.line)!) : null;
    // After a pin the words run an eighth note apart, unless the next timed word comes sooner.
    const after = pin !== null && (next === null || next > pin + count * STEP) ? pin + count * STEP : next;
    const from = before ?? Math.max(0, (after ?? 0) - count * STEP);
    const to = after ?? from + count * STEP;
    for (let x = 0; x < count; x++) {
      const start = from + ((to - from) * x) / count;
      times[i + x] = { start: Math.round(start), end: Math.round(from + ((to - from) * (x + 1)) / count) };
    }
    i = k;
  }

  const lines: LyricLine[] = text.map((line) => ({ ...line, words: [] }));
  tokens.forEach((t, i) => lines[t.line]!.words.push({ text: t.text, ...times[i]! }));
  let longestDropped = 0;
  droppedAt.sort((a, b) => a - b);
  for (let i = 0, run = 0; i < droppedAt.length; i++) {
    run = i > 0 && droppedAt[i] === droppedAt[i - 1]! + 1 ? run + 1 : 1;
    longestDropped = Math.max(longestDropped, run);
  }
  return { lines: lines.filter((l) => l.words.length > 0), words: n, same, replaced, placed: n - same - replaced, dropped: droppedAt.length, longestDropped, misplacedMarks };
}
