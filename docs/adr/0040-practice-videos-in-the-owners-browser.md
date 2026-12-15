# ADR-0040: Practice videos played in the owner's own browser (`--own-browser`)

Status: Proposed (implemented, awaiting owner review)
Date: 2026-12-10
Amends: ADR-0035 (who plays the song in a screen recording).

## Context

- `record-video` starts a Chrome of its own through Playwright, with a fresh, signed-out profile (ADR-0032, ADR-0035).
- On 2026-12-09 and 2026-12-10 YouTube stopped every recording in that Chrome with player error 5 at 0:43 to 0:47: eleven takes of Vortex Surfer (live) and one of Paranoid, from the live site and from a local build, with the screen engine and with headless Chrome, before and after a restart of the PC. Until then the error stopped about one recording in ten (ADR-0035).
- The same video plays to the end in the owner's own Chrome.
- The likely cause: YouTube stops serving a browser it takes for automated after the first buffered stretch. The script does not try to pass for the owner's browser.

## Decision

`--own-browser` (screen engine only): the song plays in the owner's own browser, and the script only serves, listens and records. The capture, the sound and the join are those of ADR-0035, unchanged.

- **The app is served at a local address.** The script answers at `http://localhost:4174/` (`RECORD_PORT` for another port) and passes every request on to `--base` (the live site or a local `npm run preview`). Into each HTML page it adds a helper script, before the app's own. Nothing in `src/` knows about it.
- **The helper does in the page what Playwright does otherwise:**
  - the settings of a recording (play through, the metronome silent), and no stored progress, so the song starts at bar 1. The address is the recorder's own origin: the owner's settings on the live site are not touched;
  - the pixel in the corner that changes on every frame, the window title the capture looks for, and the sync marker (beep and white block) after the song;
  - a cover over the page, clear while recording, so nothing is hovered and the pointer is hidden.
- **The page is opened as a link** (`rundll32 url.dll,FileProtocolHandler`), so it comes up in the default browser with the owner's profile. No remote debugging, no Playwright.
- **Two steps are the owner's:**
  1. A click on the page when it says so. The click takes the page full screen (`requestFullscreen`); the helper waits 6 s for the browser's "press Esc" note to fade.
  2. `Space` at the script's beep. The script starts ffmpeg and OBS, waits for the lead-in, and beeps from another process (`[console]::beep`), which OBS does not record: it records the browser's sound only. The app's own shortcut plays the song.
- **The helper reports four times a second** (`POST /__record/poll`): the phase, the page's size, whether the song plays, the video's status and the current chunk. The reply carries the script's one command at a time: the marker, or the end. The script ends the take as before: the song ended, a YouTube error, `--seconds`, or Ctrl+C.
- **A take is marked `(incomplete)`** also when the page leaves full screen or stops reporting for 8 s (the tab was closed).

## Consequences

- A recording needs the owner at the PC for the click and the key. A batch is no longer unattended: one click and one key per song.
- **Play must be the owner's own key.** In the first test the helper clicked Play 6 s after the owner's click: the count-in ran and YouTube stayed paused. A browser lets a video start only from a real key or click.
- The layout is the browser's own: at 150 % display scaling the page is 2560 × 1440 CSS pixels drawn at 3840 × 2160, where the script's Chrome draws 3840 × 2160 CSS pixels (`--force-device-scale-factor=1`). The stage is scaled to the window either way (ADR-0037).
- OBS records all sound of the browser the page is in. Another tab that plays something is in the recording.
- The first second, before `Space`, shows YouTube's poster with its play button.
- **Results** (2026-12-10, Vortex Surfer (live), local build):
  - a test of 70 s: 4640 frames in 77.3 s, 1 gap, the sound moved by 332 ms (290 to 360 ms with the script's Chrome), and the video played past 0:45;
  - the whole song: 29 304 frames in 488.5 s, 8 gaps, the sound moved by 286 ms, 8:06 long, 448 MB, 3840 × 2160, picture and sound the same length to 0.01 s. It replaced the video of 2026-11-12 in `E:\sifu-videos`.
- Not tried: another browser than Chrome, a batch, and whether `MARKER_SOUND_EARLY_MS` (ADR-0035) is the same in the owner's browser. Nobody has compared the sound's timing with an earlier recording.

## Alternatives

- **The script drives the owner's signed-in Chrome profile.** Rejected: it puts the owner's Google account under automation to get past a check YouTube applies on purpose.
- **The helper as part of the app** (`?record=1` does the marker and the reporting). Rejected: recording code in the deployed app, and the app has no backend to report to. A proxy adds it only while recording.
- **Wait.** The error may go back to one take in ten. Nothing to build, and no videos meanwhile.
