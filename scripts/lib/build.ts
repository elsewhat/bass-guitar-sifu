// songs/<slug>/{score.gp,song.yaml} → SongData + CatalogEntry (system description §6).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { findTacet } from '../../src/core/chunks';
import { chunkPositions, solveFingering } from '../../src/core/fingering';
import { alignLyrics, lyricBarMarks, parseLyricsText, syncedLyrics } from '../../src/core/lyrics';
import type { BeatEvent, CatalogEntry, Chunk, ImportedSong, SongData, SongLyrics, SongStats } from '../../src/core/model';
import { syncProblems } from '../../src/core/sync';
import { scoreDurationSeconds } from '../../src/core/timing';
import { tuningName } from '../../src/core/tuning';
import { importBassTrack, loadScore, pickBassTrack, type Score } from './gp-import';
import { gpLyricsTexts, lyricSyllables, pickLyricsTrack } from './gp-lyrics';
import { loadSidecar, type Sidecar } from './sidecar';

export interface BuiltSong {
  song: SongData;
  catalog: CatalogEntry;
  warnings: string[];
}

export function buildSongFromDir(dir: string, slug: string): BuiltSong {
  const sidecar = loadSidecar(join(dir, 'song.yaml'));
  const score = loadScore(join(dir, 'score.gp'));
  const { song: imported, warnings } = importBassTrack(score, pickBassTrack(score, sidecar.bassTrack));
  const hasAudio = existsSync(join(dir, 'audio.mp3'));
  if (sidecar.media?.music && !hasAudio) throw new Error('media.music is set but audio.mp3 is missing');
  if (hasAudio && !sidecar.media?.music) warnings.push('audio.mp3 exists but media.music is not set; the Music source stays off');
  const hasCover = existsSync(join(dir, 'cover.jpg'));
  if (sidecar.cover && !hasCover) throw new Error('cover is set but cover.jpg is missing');
  if (hasCover && !sidecar.cover) warnings.push('cover.jpg exists but cover is not set; the header shows the placeholder');
  if (!hasCover) warnings.push('No album cover; run npm run fetch-cover');
  const lyrics = loadLyrics(join(dir, 'score.gp'), score, sidecar, warnings);
  return buildSong(slug, imported, sidecar, warnings, lyrics);
}

/**
 * Lyrics (ADR-0024): synced from the vocal track of score.gp, else unsynced from `lyrics.text` in
 * song.yaml. `lyrics.source` limits this to one of them, or turns lyrics off.
 */
export function loadLyrics(scoreFile: string, score: Score, sidecar: Sidecar, warnings: string[]): SongLyrics | null {
  const source = sidecar.lyrics?.source;
  if (source === 'none') return null;
  const text = sidecar.lyrics?.text ?? '';
  const hasText = text.trim() !== '';
  const track = source === 'text' ? null : pickLyricsTrack(score, sidecar.lyrics?.track);
  if (track) {
    const syllables = lyricSyllables(score, track.index, sidecar.lyrics?.nudge ?? []);
    if (syllables.length > 0) {
      const { lines, fromText } = syncedLyrics(syllables, gpLyricsTexts(scoreFile)[track.index] || null);
      if (source === 'aligned' && hasText) {
        // The words and lines of lyrics.text, timed by the sung words (ADR-0039).
        const pins = new Map<number, number>();
        for (const [line, { bar, beat }] of lyricBarMarks(text)) {
          const masterBar = score.masterBars[bar - 1];
          if (!masterBar) throw new Error(`lyrics.text: [bar ${bar}] is not a bar of the song`);
          pins.set(line, masterBar.start + (beat - 1) * 960);
        }
        const a = alignLyrics(parseLyricsText(text), lines.flatMap((l) => l.words), pins);
        if (a.misplacedMarks.length) warnings.push(`Lyrics: the bar mark of ${a.misplacedMarks.length} line(s) of lyrics.text is not between the sung words around it and is not used (line ${a.misplacedMarks.map((l) => l + 1).join(', ')})`);
        if (a.placed > 0) warnings.push(`Lyrics: ${a.placed} of the ${a.words} words of lyrics.text have no sung word and are placed between their neighbours`);
        if (a.longestDropped >= 4) warnings.push(`Lyrics: ${a.dropped} sung words are not in lyrics.text, up to ${a.longestDropped} in a row (a part that is sung again must be written again)`);
        return { synced: true, source: track.name, lines: a.lines };
      }
      if (source === 'aligned') warnings.push('Lyrics: lyrics.source is aligned but lyrics.text is empty; the vocal track is used as it is');
      if (!fromText) warnings.push(`Lyrics: the lyrics text of "${track.name}" gives no line breaks; lines are cut at rests, sentence ends and capitals`);
      if (hasText && source !== 'aligned') warnings.push('Lyrics: lyrics.text is ignored, the score has synced lyrics (set lyrics.source: text to use it)');
      return { synced: true, source: track.name, lines };
    }
    if (source === 'score' || sidecar.lyrics?.track !== undefined) warnings.push(`Lyrics: track "${track.name}" has no lyrics`);
  } else if (source === 'score') warnings.push('Lyrics: the score has no lyrics');
  if (source === 'score' || !hasText) return null;
  const lines = parseLyricsText(text);
  return lines.length ? { synced: false, source: 'song.yaml', lines } : null;
}

export function buildSong(slug: string, imported: ImportedSong, sidecar: Sidecar, warnings: string[] = [], lyrics: SongLyrics | null = null): BuiltSong {
  const { bars, tuning } = imported;
  const tacet = findTacet(bars, imported.events);
  validateChunks(sidecar.chunks, bars.length, tacet, warnings);

  const sync = sidecar.media?.youtube?.sync ?? [];
  const syncErrors = syncProblems(sync, bars);
  if (syncErrors.length) throw new Error(`media.youtube.sync is invalid:\n  ${syncErrors.slice(0, 5).join('\n  ')}`);
  if (sidecar.media?.youtube?.videoId && !sync.length) warnings.push('media.youtube has no sync anchors: the video is taken to start with the score at 0:00 (npm run fetch-video)');

  const overrides = sidecar.fingeringOverrides ?? [];
  for (const o of overrides) {
    if (!imported.events.some((e) => e.bar === o.bar && e.tick === o.tick && e.notes.some((n) => !n.tieFromPrev && !n.dead))) {
      warnings.push(`fingeringOverride at bar ${o.bar} tick ${o.tick} does not point at a plucked note`);
    }
  }
  const sourceMaxFret = maxFret(imported.events);
  const unusedStrings = sidecar.strings?.unused ?? [];
  const placements = sidecar.strings?.place ?? [];
  for (const s of [...unusedStrings, ...placements.map((p) => p.string)]) {
    if (s >= tuning.length) throw new Error(`strings: the bass has no string ${s} (0 = lowest, ${tuning.length - 1} = highest)`);
  }
  const events = solveFingering(imported.events, { tuning, maxFret: Math.min(24, sourceMaxFret + 2), overrides, unusedStrings, placements });
  for (const s of unusedStrings) {
    const placed = (bar: number) => placements.some((p) => p.string === s && bar >= p.bars[0] && bar <= p.bars[1]);
    const bars = [...new Set(events.filter((e) => !placed(e.bar) && e.notes.some((n) => n.string === s)).map((e) => e.bar))];
    if (bars.length) warnings.push(`strings.unused: string ${s} is still played in bar ${bars.slice(0, 8).join(', ')}${bars.length > 8 ? ', …' : ''} (the notes exist on no other string)`);
  }

  const chunks: Chunk[] = sidecar.chunks.map((c, i) => ({
    id: i + 1,
    name: c.name,
    bars: c.bars,
    ...chunkPositions(events, c.bars),
  }));

  const stats = songStats(imported, events);
  const song: SongData = {
    slug,
    title: sidecar.title,
    artist: sidecar.artist,
    track: imported.track,
    tracks: imported.tracks,
    tuning,
    tuningName: tuningName(tuning),
    ppq: imported.ppq,
    tempoMap: imported.tempoMap,
    bars,
    events,
    tacet,
    chunks,
    stats,
    media: {
      youtube: sidecar.media?.youtube ? { videoId: sidecar.media.youtube.videoId ?? null, sync } : null,
      music: sidecar.media?.music ? { url: `data/audio/${slug}.mp3`, offsetMs: sidecar.media.music.offsetMs } : null,
    },
    tempoNote: sidecar.tempo?.note ?? null,
    ...(sidecar.cover ? { cover: { url: `data/covers/${slug}.jpg`, album: sidecar.cover.album } } : {}),
    ...(lyrics ? { lyrics } : {}),
    ...(imported.playOrder ? { playOrder: imported.playOrder } : {}),
  };
  const catalog: CatalogEntry = {
    slug,
    title: song.title,
    artist: song.artist,
    bpm: imported.tempoMap[0]!.bpm,
    durationSec: stats.durationSec,
    tuning,
    tuningName: song.tuningName,
    maxFret: stats.maxFret,
    bars: bars.length,
    chunks: chunks.length,
    music: song.media.music !== null,
  };
  return { song, catalog, warnings };
}

function validateChunks(chunks: Sidecar['chunks'], barCount: number, tacet: [number, number][], warnings: string[]) {
  let prevEnd = 0;
  for (const c of chunks) {
    const [a, b] = c.bars;
    if (a > b) throw new Error(`Chunk "${c.name}": first bar ${a} is after last bar ${b}`);
    if (b > barCount) throw new Error(`Chunk "${c.name}": bar ${b} is beyond the last bar (${barCount})`);
    if (a <= prevEnd) throw new Error(`Chunk "${c.name}" (${a}–${b}) overlaps or precedes the previous chunk (ends ${prevEnd})`);
    prevEnd = b;
    const silent = tacet.filter(([ta, tb]) => ta <= b && tb >= a);
    if (silent.some(([ta, tb]) => ta <= a && tb >= b)) throw new Error(`Chunk "${c.name}" (${a}–${b}) lies entirely in a tacet range`);
    for (const [ta, tb] of silent) if (tb - ta >= 1) warnings.push(`Chunk "${c.name}" (${a}–${b}) contains tacet bars ${ta}–${tb}`);
  }
}

function maxFret(events: BeatEvent[]): number {
  return Math.max(0, ...events.flatMap((e) => e.notes.filter((n) => !n.dead).map((n) => n.fret)));
}

function songStats(imported: ImportedSong, events: BeatEvent[]): SongStats {
  const plucked = events.flatMap((e) => e.notes.filter((n) => !n.tieFromPrev));
  const firstNote = events.find((e) => e.kind === 'note');
  return {
    durationSec: Math.round(scoreDurationSeconds(imported.tempoMap, imported.bars) * 10) / 10,
    noteCount: plucked.length,
    maxFret: maxFret(events),
    strings: [...new Set(plucked.filter((n) => !n.dead).map((n) => n.string))].sort((a, b) => a - b),
    firstBar: firstNote?.bar ?? 1,
  };
}
