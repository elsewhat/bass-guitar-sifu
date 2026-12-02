# ADR-0038: A song can say which strings its part is played on

Status: Proposed (implemented, awaiting owner review)
Date: 2026-12-02
Amends: ADR-0007 (the candidates of the fingering solver) and ADR-0013 (a new sidecar key).

## Context

- The fingering solver (ADR-0007) chooses string and fret by hand movement only. It likes open strings: a shift is saved, and the open string earns a bonus in low positions.
- The Golden Core is in E♭ standard (E♭ A♭ C♯ F♯) and is eight eighth notes to the bar on one pitch. The tab plays F♯ at fret 10 of the A♭ string. The solver moved it to the open F♯ string (286 notes), first in bars 17–24. The owner (2026-12-02): the lightest string does not match the tone of the part and should not be used; a section uses too many different strings; the A♭ string is the most common one.
- `fingeringOverrides` pins one note at a time. A string choice for a section of this song is eight overrides a bar.
- The same pitch sounds different on each string. That is a property of the part, which the tab knows in places and the solver does not.

## Decision

A sidecar key `strings` with two lists, both read by the solver when it lists the candidates of a note:

```yaml
strings:
  unused: [2, 3]                       # strings the part is not played on (0 = lowest)
  place:
    - { bars: [37, 40], string: 2 }    # in these bars, every note the string has is played on it
    - { bars: [1, 99], string: 1, pitch: 40 }   # with a pitch (MIDI): only that pitch
```

- **`unused`.** The candidates on these strings are removed. A note that exists on no other string within `maxFret` stays where it is, and the build warns with the bars.
- **`place`.** In the bars of a rule the candidates are narrowed to the rule's string, for the rule's pitch or, without a pitch, for every pitch the string has. A rule with a pitch goes before one without. A pitch the string does not have is not affected.
- **A placement wins over `unused`.** So a string can be unused except in the bars where a rule places notes on it; the build does not warn about those bars.
- Notes that ring together keep their source tab as before (ADR-0007), whatever `strings` says.
- `retabFrom` is written as before, when the chosen string or fret differs from the tab.
- `fingeringOverrides` still pins single notes. An override that contradicts `strings` leaves no candidate and fails the build, like an override no finger can reach.

### The Golden Core

`unused: [2, 3]`, the C♯ string placed for the verse figure (bars 37–40, 45–49, 70–73, 78–82: F–F♯–G♯–A♯, and B and C♯ in bar 73), and the A♭ string placed for bars 123–130.

- The E♭ and A♭ strings carry the song: 734 and 1082 notes. The C♯ string has the 144 notes of the verse figure, the F♯ string none. Before: 734, 628, 312 and 286.
- The verse figure is on one string each time. The tab had it on the C♯ string in bars 37–40 and on the A♭ string, frets 9 to 14, in bars 46–48.
- Without the rule for bars 123–130 the solver saved shifts by playing C♯ at fret 10 and E at fret 13 of the E♭ string.

## Consequences

- A song without `strings` solves as before: the generated data of the other songs did not change.
- The rules are per song and by hand. They belong to step 8 of the preprocess-song skill, with the overrides, and the reason goes into the song's `notes`.
- A song with fewer strings in use has more and longer shifts along the neck. The Golden Core changes pitch every one to four bars, so the shifts are few.

## Alternatives

- **A cost per string in `COSTS`.** It would change the fingering of every song, and which string is wrong depends on the song.
- **No open strings.** It would have fixed bars 17–24, but the open A♭ string is right for this song (the tab uses it), and the C♯ string would still be used wherever it saves a shift.
- **Changing the tab.** The solver re-tabs a changed tab the same way, and `score.gp` is the source.
