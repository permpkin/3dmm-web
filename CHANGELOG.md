# Changelog

## 0.2.15 — 2026-11-28

Sentry triage pass — fixes for every unresolved production issue
(see `docs/sentry-triage.md` for the full plan):

- Fixed a crash when moving a newly created textbox — the attachment record
  was read as `.tb` instead of `.textbox` in the studio pointer handler and
  the playback chrome (3DMM-WEB-V)
- Fixed a crash opening the action browser with a 3D-text object selected —
  runtime templates have no backing chunky file (3DMM-WEB-Q)
- Fixed recorded sounds failing to decode or play — recorder bytes persist
  as `ArrayBuffer`, which the ADPCM decoder rejected; malformed or 0-frame
  WAVs now fall back to the browser decoder (3DMM-WEB-T/W/10)
- Addon imports now surface friendly localized failures (unreachable host,
  HTTP error, not a zip, bad manifest) instead of raw errors, and expected
  failures no longer open Sentry issues (3DMM-WEB-M/N/R/P)
- Opening a non-movie or corrupt file toasts a message without reporting an
  error (3DMM-WEB-H/B/K)
- A corrupt chunk inside an otherwise valid movie (e.g. a bad material)
  degrades to a missing asset instead of crashing the frame (3DMM-WEB-J/11)
- WebGL probing now requires WebGL2 — the renderer's actual requirement —
  and context-creation failures group under one warning-level issue instead
  of three separate error groups (3DMM-WEB-D/X/Y)
- Content files retry with backoff at boot, and an unreachable content host
  shows a proper failure message instead of dying silently (3DMM-WEB-E/A/G)
- The Sentry replay mirror skips zero-size canvases and can no longer throw
  out of its snapshot timer (3DMM-WEB-12)

## Earlier versions

Changes before 0.2.15 live in the commit log:
https://github.com/permpkin/3dmm-web/commits
