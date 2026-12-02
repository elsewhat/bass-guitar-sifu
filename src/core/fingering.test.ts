import { describe, expect, it } from 'vitest';
import { boxFinger, solveFingering, type FingeringOverride } from './fingering';
import type { BeatEvent } from './model';

const E_STANDARD = [28, 33, 38, 43];
const DROP_D = [26, 33, 38, 43];
const E = 0;
const A = 1;
const D = 2;
const G = 3;

type Spec = [string: number, fret: number] | [string: number, fret: number][] | 'rest';

/** One event per spec, eighth notes, 8 per bar. A spec is a note, a double stop or a rest. */
function events(specs: Spec[], tuning = E_STANDARD): BeatEvent[] {
  return specs.map((spec, id) => {
    const start = id * 480;
    const base = { id, bar: 1 + Math.floor(id / 8), tick: start % 3840, start, dur: 480 };
    if (spec === 'rest') return { ...base, kind: 'rest', notes: [] };
    const notes = (typeof spec[0] === 'number' ? [spec as [number, number]] : (spec as [number, number][])).map(([string, fret]) => ({
      string,
      fret,
      pitch: tuning[string]! + fret,
      tieFromPrev: false,
      dead: false,
      finger: null,
      position: null,
    }));
    return { ...base, kind: 'note', notes };
  });
}

function solve(specs: Spec[], opts: { tuning?: number[]; overrides?: FingeringOverride[] } = {}) {
  const tuning = opts.tuning ?? E_STANDARD;
  return solveFingering(events(specs, tuning), { tuning, maxFret: 14, overrides: opts.overrides }).filter((e) => e.kind === 'note');
}

/** `string/fret finger p position` for every note, in order. */
function show(evts: BeatEvent[]) {
  return evts.flatMap((e) => e.notes.map((n) => `${'EADG'[n.string]}${n.fret} f${n.finger} p${n.position ?? '-'}`));
}

describe('boxFinger', () => {
  it('uses 1-2-4 in low positions and one finger per fret higher up', () => {
    expect([2, 3, 4, 5].map((f) => boxFinger(f, 2))).toEqual([1, 2, 4, null]);
    expect([7, 8, 9, 10, 11].map((f) => boxFinger(f, 7))).toEqual([1, 2, 3, 4, null]);
    expect(boxFinger(4, 5)).toBeNull();
  });
});

describe('solveFingering', () => {
  it('plays a dense low phrase 1-2-4 in one position', () => {
    expect(show(solve([[A, 2], [A, 3], [A, 4], [A, 3], [A, 2], [A, 3], [A, 4], [A, 2]]).slice(0, 3))).toEqual(['A2 f1 p2', 'A3 f2 p2', 'A4 f4 p2']);
  });

  it('plays a dense high phrase one finger per fret', () => {
    expect(show(solve([[A, 7], [A, 8], [A, 9], [A, 10], [A, 9], [A, 8], [A, 7], [A, 10]]).slice(0, 4))).toEqual(['A7 f1 p7', 'A8 f2 p7', 'A9 f3 p7', 'A10 f4 p7']);
  });

  it('leads with the index and micro-shifts in rests when the passage is sparse', () => {
    expect(show(solve([[A, 5], 'rest', [A, 7], 'rest', [A, 5], 'rest', [A, 7]]))).toEqual(['A5 f1 p5', 'A7 f1 p7', 'A5 f1 p5', 'A7 f1 p7']);
  });

  it('reaches up with the little finger when there is no break', () => {
    expect(show(solve([[E, 3], [E, 3], [E, 5], [E, 5]]))).toEqual(['E3 f1 p3', 'E3 f1 p3', 'E5 f4 p3', 'E5 f4 p3']);
  });

  it('plays the upper note with the little finger before a descent without a break', () => {
    expect(show(solve([[E, 5], [E, 5], [E, 3], [E, 3]]))).toEqual(['E5 f4 p3', 'E5 f4 p3', 'E3 f1 p3', 'E3 f1 p3']);
  });

  it('does not roll a finger between the E and A strings at the same fret', () => {
    const notes = solve([[E, 7], [E, 8], [E, 10], [A, 10], [E, 7], [E, 8], [E, 10], [A, 10]]).flatMap((e) => e.notes);
    for (let i = 1; i < notes.length; i++) {
      const [x, y] = [notes[i - 1]!, notes[i]!];
      if (x.fret === y.fret && x.string !== y.string) expect(x.finger).not.toBe(y.finger);
    }
  });

  it('lays one finger across two strings for notes that go back and forth at the same fret', () => {
    // Forty Six & 2: F on the low D string and C on the A string, both fret 3, without a break.
    const out = solve([[E, 3], [A, 3], [E, 3], [A, 3], [E, 3], [A, 3], [E, 3], [A, 3]], { tuning: DROP_D });
    expect(new Set(show(out).map((s) => s.slice(s.indexOf(' '))))).toEqual(new Set([' f1 p3']));
  });

  it('allows the little finger to roll between D and G', () => {
    expect(show(solve([[D, 6], [D, 7], [D, 9], [G, 9], [D, 6], [D, 7], [D, 9], [G, 9]]).slice(0, 4))).toEqual(['D6 f1 p6', 'D7 f2 p6', 'D9 f4 p6', 'G9 f4 p6']);
  });

  it('keeps a one-finger barre for a same-fret double stop', () => {
    const chord: Spec = [
      [E, 3],
      [A, 3],
      [D, 3],
    ];
    const [first] = solve([chord, chord, 'rest', chord], { tuning: DROP_D });
    expect(first!.notes.map((n) => [n.fret, n.finger])).toEqual([
      [3, 1],
      [3, 1],
      [3, 1],
    ]);
  });

  it('keeps a note doubled on two strings on both strings', () => {
    // Drop D octaves with the D on both the A string and the open D string (Sober, Forty Six & 2).
    const chord: Spec = [
      [E, 0],
      [A, 5],
      [D, 0],
      [G, 7],
    ];
    const [first] = solve([chord, chord, 'rest', chord], { tuning: DROP_D });
    expect(show([first!])).toEqual(['E0 f0 p-', 'A5 f1 p5', 'D0 f0 p-', 'G7 f4 p5']);
    expect(first!.notes.some((n) => n.retabFrom)).toBe(false);
  });

  it('keeps notes that ring together on the source tab', () => {
    // Intension: each root on the low D string rings while its fifth is plucked on the A string.
    const specs: Spec[] = [];
    for (const fret of [7, 5, 10, 5, 8, 2, 7, 5, 10, 5, 8, 2]) specs.push([E, fret], [A, fret]);
    const evts = events(specs, DROP_D);
    for (let i = 1; i < evts.length; i += 2) evts[i]!.notes.unshift({ ...evts[i - 1]!.notes[0]!, tieFromPrev: true });
    const out = solveFingering(evts, { tuning: DROP_D, maxFret: 14 });
    expect(out.filter((e) => new Set(e.notes.map((n) => n.string)).size !== e.notes.length)).toEqual([]);
    expect(out.flatMap((e) => e.notes).filter((n) => n.retabFrom)).toEqual([]);
    // The hand stays while the root rings, and the fifth at the same fret is a barre.
    for (const e of out.filter((x) => x.notes.length === 2)) {
      const [root, fifth] = e.notes;
      expect([fifth!.position, fifth!.finger]).toEqual([root!.position, root!.finger]);
    }
  });

  it('plans around an override and slides the pinned finger to the next note', () => {
    const out = solve([[E, 3], [E, 3], [E, 5], [E, 5]], { overrides: [{ bar: 1, tick: 0, finger: 2 }] });
    // Guide finger: the pinned middle finger slides up the E string.
    expect(show(out)).toEqual(['E3 f2 p2', 'E3 f2 p2', 'E5 f2 p4', 'E5 f2 p4']);
  });

  describe('strings of the sidecar (ADR-0038)', () => {
    // The Golden Core, bars 16–21: on the second string D♯ at fret 7, F♯ at fret 10 and B at fret 3, eight each.
    const E_FLAT = [27, 32, 37, 42];
    const phrase = (): BeatEvent[] => events([...Array(8).fill([A, 7]), ...Array(8).fill([A, 10]), ...Array(8).fill([A, 3])] as Spec[], E_FLAT);
    const strings = (evts: BeatEvent[], bar: number) => [...new Set(evts.filter((e) => e.bar === bar).flatMap((e) => e.notes.map((n) => `${n.string}/${n.fret}`)))];

    it('moves a note to an open string, and not when the string is unused', () => {
      expect(strings(solveFingering(phrase(), { tuning: E_FLAT, maxFret: 14 }), 2)).toEqual(['3/0']);
      expect(strings(solveFingering(phrase(), { tuning: E_FLAT, maxFret: 14, unusedStrings: [3] }), 2)).toEqual(['1/10']);
    });

    it('keeps a note on an unused string when no other string has it', () => {
      const out = solveFingering(events([[G, 12], [G, 12]]), { tuning: E_STANDARD, maxFret: 14, unusedStrings: [3] });
      expect(out[0]!.notes[0]).toMatchObject({ string: 3, fret: 12 });
    });

    it('places the notes of a range of bars on a string, also an unused one', () => {
      const opts = { tuning: E_FLAT, maxFret: 14, unusedStrings: [2, 3] };
      const out = solveFingering(phrase(), { ...opts, placements: [{ bars: [2, 2], string: 2 }] });
      expect([strings(out, 1), strings(out, 2)]).toEqual([['1/7'], ['2/5']]);
      // With a pitch, only that pitch is placed.
      const other = solveFingering(phrase(), { ...opts, placements: [{ bars: [1, 2], string: 2, pitch: 39 }] });
      expect([strings(other, 1), strings(other, 2)]).toEqual([['2/2'], ['1/10']]);
    });
  });
});
