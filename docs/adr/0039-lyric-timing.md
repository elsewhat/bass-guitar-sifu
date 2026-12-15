# ADR-0039: Lyric timing: no syllable on a tied note or a grace note, corrections per song, and a lyrics text timed by the vocal track

Status: Proposed (implemented, awaiting owner review)
Date: 2026-12-08
Amends: ADR-0024 (how the syllables are read, and a third kind of lyrics source).

## Context

- The owner (2026-12-08): the lyrics are not in time in any song.
- The synced lyrics come from the vocal track of `score.gp` (ADR-0024). alphaTab reads the track's lyrics text and hands its entries to the beats that are not rests, one after the other.
- Guitar Pro does not give a tied note a syllable: the tied note holds the syllable before it. alphaTab gives it the next one. So after every tie the rest of the song's syllables are one note early. The 44 vocal tracks have 3 to 188 ties each.
- Guitar Pro gives a grace note no syllable either. alphaTab makes a grace note a beat of its own and gives it one. Found on 2026-12-08 in the songs that still drifted after the tied notes were handled: Smells Like Teen Spirit has 45 grace notes in its vocal track, Go with the Flow 33.
- Measured against lyrics timed by people in the recording (the line times of LRCLIB's synced lyrics, compared with our line starts through the YouTube anchors): our lines were early by a median of 2 to 25 s per song, and by up to 74 s late in a song (About a Girl, Sober, Black Hole Sun, Creep, Enter Sandman).
- The lyrics text can also hold a blank entry (an extra space). It means "no syllable on the next note", in two ways:
  - in older tabs it was typed for a tied note (About a Girl: 160 syllables, 160 notes that are not tied, 6 blanks);
  - in newer ones for a note that is sung on the syllable before (Ænema: 556 syllables and 29 blanks, 585 notes that are not tied).
- Some vocal tracks have wrong words and no lines. Flick Of The Wrist is an AI-made tab: 88 words in the track, 112 in the published lyrics, 64 of them the same.
- ADR-0024 lets the owner type `lyrics.text`, but then nothing is timed.

## Decision

### 1. Syllables are handed out again, without the tied notes and the grace notes

`beatSyllables` in `scripts/lib/gp-lyrics.ts`, used by `lyricSyllables`:

- a syllable goes to the next beat that is neither tied nor a grace note (a beat is tied when every note of it ends a tie);
- a blank skips the next beat of any kind;
- this is done only when a tied beat or a grace note carries a syllable, which shows the syllables were handed out by alphaTab. Syllables stored on the beats themselves are kept.

With this rule the syllables end exactly on the last sung note in 37 of the 44 songs (31 before the grace notes were left out). Counting blanks only for notes that are not tied gave 21 songs, ignoring blanks 27, alphaTab's own rule none of the songs with ties.

Line starts against the LRCLIB line times, after the change and the corrections of decision 2. The words of each LRCLIB line are aligned with our words, and the first word of the line is compared with the line's time, through the YouTube anchors. A release has its own lead-in, so the song's most common offset is taken off; the best matching release of each song is used.

| Song | Line starts compared | Within ±0.4 s | Note |
|---|---|---|---|
| About a Girl | 29 | 29 | |
| Sober | 50 | 46 | |
| Black Hole Sun | 68 | 66 | |
| Enter Sandman | 45 | 44 | |
| Creep | 37 | 37 | 2 grace notes; was 4 s early |
| Go with the Flow | 26 | 26 | 33 grace notes; drifted up to 14 s |
| Smells Like Teen Spirit | 56 | 56 | 45 grace notes; drifted up to 18 s |
| No One Knows | 27 | 27 | 4 grace notes |
| Parabola | 30 | 30 | 2 grace notes |
| The Man Who Sold the World | 30 | 30 | 2 grace notes |
| Paranoid | 23 | 22 | |
| Pneuma | 46 | 46 | 5 nudges; was up to 8 s late |
| Plush | 42 | 42 | 1 nudge |
| Zombie | 19 | 18 | 1 nudge |
| Stinkfist | 32 | 29 | 1 nudge; the other three are within 1 s |

Before the first change no song had more than 23% of its lines within ±1 s of the song's median offset.

### 2. `lyrics.nudge`: corrections for a vocal track that does not fit

Some lyrics texts do not fit their notes under any rule: a blank typed where the note is sung, or a syllable too many. `lyrics.nudge` in `song.yaml` is a list of `{ bar, by }`, applied from the first syllable that would land in `bar` (a bar of the score as written) or later:

- `by: -1`: the last sung note before it that was left without a syllable gets one, and the syllables after that note move one note earlier. The build fails when there is no such note.
- `by: 1`: that syllable and those after it sit one sung note later.

The nudges of Pneuma, Plush, Zombie and Stinkfist were found with the LRCLIB line times: the bar where the line starts begin to be late, by how many sung notes, and the note a blank had taken before it. They put the line starts right; inside a line a syllable can still be one note off.

### 3. `lyrics.source: aligned`: the words of `lyrics.text`, the timing of the vocal track

For a vocal track with wrong words or no lines. `alignLyrics` in `src/core/lyrics.ts`:

- The words of the text and the sung words are aligned as two whole lists (Needleman–Wunsch: the same word 2, a near word 1, another word −1, a word left out −1). A near word is one letter off, or one word starts the other.
- A text word takes the time of the sung word it is aligned with, also when that is another word (a misheard one).
- Text words with no sung word share the time between their neighbours.
- Sung words that are not in the text are left out.
- Lines, `[Section]` labels and stanza breaks are those of the text.
- The build warns with the number of words that were placed between neighbours, and when four or more sung words in a row are not in the text (a part that is sung again has to be written again).

### 4. `[bar N]` marks in `lyrics.text`

A line `[bar 201]` or `[bar 201.3]` (bar and beat) above a lyric line says where that line starts. Its first word is placed there, and the words after it that have no sung word follow an eighth note apart, up to the next timed word. It is for a line the vocal track does not have, and for a line whose first word was aligned with the wrong sung word: the mark wins over that sung word. The other words of the line keep their sung words. A mark that is before the sung word in front of it, or after the next one, is not used, and the build says which line.

The bar number is the one the app shows, so the owner can read it off while the song plays.

## Consequences

- 23 songs' lyrics changed in `public/data/`. Songs without ties in the vocal track, and songs with unsynced lyrics, did not change.
- Lines are cut at different places in songs whose lines come from rests (the rests are now where they are sung). Creep had 44 lines, cut in wrong places by rests that fell inside the lines; it now has the 38 lines of its text.
- The timing is still only as good as the vocal track. After the grace notes and the nudges the syllables do not end on the last sung note in six songs: Stinkfist (5 syllables too many: the last words of the song are missing), Plush (1), Zombie (1), The Less I Know the Better (1), and one note left over in Black Hole Sun and Longview. None of them drifts by more than a note in the lines that could be checked.
- The 29 songs with a vocal track that have no LRCLIB comparison here are checked only by the count of syllables and notes.
- The practice videos recorded before this change show the old lyric timing.
- Claude does not copy published lyrics into `song.yaml` (ADR-0024): the owner pastes `lyrics.text`. For Flick Of The Wrist the owner pasted it on 2026-12-08, and two lines have a bar mark.

## Alternatives and further work

Not built; listed in section 13 of the system description.

- **Line times measured in the recording.** LRCLIB has synced lyrics (a time per line) for the well-known songs, none for Motorpsycho's. They could time the 13 songs with unsynced lyrics, through the YouTube anchors, and could check or replace a vocal track that drifts. Each release has its own lead-in, so an offset per song has to be found (the median against the vocal track, where there is one).
- **A check in the build** that compares a song's lines with such line times and reports the songs that are off.
- **Tapping the lines in the app**: play the song with YouTube and press a key at each line; the app writes `[bar N.B]` marks to paste into `lyrics.text`. It needs no recording to be fetched and works for any song.
- **Forced alignment** of the text to the recording's vocals (Demucs and a speech model). Word times from the recording itself, but it needs the recording to be fetched, with the owner's permission each time (ADR-0029), and tools that are not installed.
- **Fixing the vocal tracks** by hand in the `.gp` files, where the syllables do not fit.
