# Changelog

## 0.8.9 — 2026-12-14

Stability fixes and share-link hardening:

- Fixed a crash when redoing a Move action after undoing edits —
  the actor's event list could be left pointing past its end
- Saving a movie on browsers that block the save-file picker
  (some Linux setups, embedded contexts) now falls back to a
  normal download instead of failing — you always get your file
- Uploads are friendlier under the hood: rate-limited retries
  tell the app how long to wait, share links cache movie bytes
  properly so replays don't re-download, and the bot check runs
  before your movie is read so rejected uploads cost nothing

Behind the scenes: the share worker's existence-check cache moved
to Cloudflare's free Cache API (one less metered hop per link),
per-IP upload limiting can no longer be double-booked by
simultaneous uploads, and several docs were resynced with the
current app.

## 0.8.8 — 2026-12-14

Share-upload verification fixes:

- The bot check (Turnstile) now renders correctly — it was
  configured with an option only valid for a different widget
  type, so a challenge could never appear when Cloudflare asked
  for one
- Sharing waits for the check to finish (spinner while verifying)
  and can't send an upload without it
- Cleaning up the widget no longer logs a "Cannot find Widget"
  warning

Behind the scenes: deploys now clear the retired cron trigger, and
test runs retry flaky upstream downloads instead of failing.

## 0.8.7 — 2026-12-12

Fixes and backend housekeeping:

- Fixed a crash in the route-recording tool when pressing it a
  second time mid-session — the recording timer could be orphaned
  and keep ticking against a finished session
- Share uploads now send the bot-check header correctly (the
  Turnstile token was being stripped by CORS preflight, which
  could reject legitimate uploads)

Behind the scenes: the daily share-link cleanup cron is retired —
expiry is now handled by the storage bucket's own lifecycle rule.

## 0.8.6 — 2026-12-10

A playback freeze fix:

- Movies that pause to wait for a sound no longer freeze forever
  when a *looping* sound is still playing — the wait now only
  listens for one-shot sounds to finish. This is what made
  VOLCANO stick on frame 104 (a looping rumble had started at
  frame 77); it now plays straight through
- The same fix applies to video export, which could previously
  hang on the same kind of movie

## 0.8.5 — 2026-12-07

One sceneless-mode fix:

- On a fresh movie (before picking a scene), buttons hidden under
  the disabled strips could still be clicked and still showed
  tooltips — they're now properly inert

## 0.8.4 — 2026-12-07

Tooltip fixes and cleanup:

- Removed the old red-arrow callout balloons entirely — only the
  regular hover tooltips remain
- Tooltip and hot-help text no longer renders with the heavy
  movie-text effect, which mangled small UI text
- Fixed the stray empty line between a tooltip's title and body
- Fixed tooltips sometimes never appearing at all

## 0.8.3 — 2026-12-07

Crash fix and quieter error reporting:

- Fixed a crash that could hit during startup when a font finished
  downloading before the renderer existed
- Exporting a movie with no frames now just shows the failure toast
  instead of also reporting an error

Behind the scenes: client-side network drops (flaky connections,
asset fetches failing) are no longer sent to error reporting — they
were noise the app can't act on.

## 0.8.2 — 2026-12-05

A fix for wrong-font text on slow or cold loads:

- If a font finishes downloading after the page first paints, text
  now re-renders in the correct face — previously the fallback
  (Comic Relief / Comic Neue) stayed baked in for the whole
  session, which is what made deployed copies sometimes show the
  wrong font

## 0.8.1 — 2026-12-05

Movie text gets thinner still — now a true match for the original's
light stroke weight:

- Text is rasterized at 3x size and downscaled when drawn, so small
  glyphs keep smooth, well-hinted edges instead of chunky pixels
- A morphological erosion pass physically removes a fraction of a
  pixel from every stroke edge — the coverage curve alone couldn't
  get strokes this thin without losing antialiasing

## 0.8.0 — 2026-12-05

Experimental v3dmm movie support, plus a text-rendering refinement:

- Movies saved by v3dmm (`.vmm` files) now open — from the file
  picker or a `?3mm=` link — with the expansion packs embedded in
  the file imported automatically, so actors and props from mods
  like the 3DMM Expansion Pack resolve the way they did under
  v3dmm. Experimental: unusual mod content may still surface gaps
- Movie text keeps its antialiasing while matching the original's
  thin stroke weight — coverage erosion replaces the hard bilevel
  cutoff, so glyphs stay smooth but slim like 1995 GDI rendered
  them

Behind the scenes: the `.vmm` container format was reverse-
engineered from wild samples — a header naming the expansions,
their `.vxp` archives concatenated behind it, and an ordinary
CHN2 movie as the tail. Since the header's size table proves
unreliable in real files, the parser validates zip boundaries
through their central directories instead of trusting it.

## 0.7.0 — 2026-12-05

Original-fidelity pass across the studio — interactive help,
selection looks, and the sounds the original actually played:

- Easels and browsers now show the original's interactive help
  tooltips: hover over the words dialog, scene sorter, sound
  pickers, or action browser and the tip ends in the little gem
  and a "More help" link — click it for the original's hot-help
  panel with its purple headings, bullets, and clickable topics,
  exactly as the 1995 hypertext help system rendered them
- Tooltips use the original's flat gray balloon with purple
  headings at the correct small size — no more oversized text or
  red callout arrows where the original had none
- The selection box is the original's orange and tilts with the
  actor instead of staying screen-aligned, and time-frozen actors
  show the original's blue frozen hilite
- Selecting text in a text box inverts it the way the original's
  256-color display did — through the palette, not RGB — so a
  dark scene's highlight can come out green just like the original
- UI sounds now match the original everywhere: grabbing an actor
  plays the move sounds on mouse-down, drags chirp only when
  direction flips, roll-call paging and browsers use the right
  clicks, and many buttons that were noisy are correctly silent
- The talent book is hidden by default and can be re-enabled from
  the settings window (the tab is now called "info"), and its
  formatting matches the original — centered actor names, purple
  section headers, bold body text
- Roll call lists actors in the original's movie-wide insertion
  order instead of scene order

Behind the scenes: the help topics are compiled offline from the
original's open-source .cht files into a data bundle, so the
balloon text, links, and layout are the original's own content
rather than rewrites.

## 0.6.4 — 2026-12-05

Movie text now renders in the real era-correct Comic Sans MS:

- Text boxes use the actual Comic Sans MS v2 faces that shipped on
  the 3DMM disc — regular and a true bold — instead of a modern
  substitute, so letterforms match what the original drew pixel for
  pixel in weight and shape
- Glyphs are crisp and thin like the original's GDI rendering
  instead of thick and fuzzy — the browser's heavy antialiasing is
  reshaped to the thin, sharp-edged stems Windows produced, while
  keeping smooth edges
- Multi-line text spaces correctly now — lines share a proper
  typographic baseline like the original instead of each being
  centered in its row, which had squeezed lines together and let
  descenders collide with the line below

Behind the scenes: each text run is rasterized once into a cached
bitmap with gamma-corrected alpha and blitted at integer positions,
so repeated text costs no extra measurement and stays pixel-stable
while credits scroll. The system Comic Sans remains as an automatic
fallback if the bundled fonts fail to load.

## 0.6.3 — 2026-12-04

Transition behavior fixes and a sturdier version strip:

- Static text no longer vanishes during scene transitions — text
  boxes dissolve along with the scene pixel by pixel, matching the
  original's bitmap-to-bitmap dissolve
- The pixel dissolve looks properly noisy now — consecutive pixels
  flip in random-looking order instead of a visible repeating
  pattern
- Pausing mid-transition and scrubbing the timeline no longer gets
  stuck — the transition cancels cleanly and text, actors, and sound
  come back instead of staying hidden until you pressed play
- The version strip in the corner always sits on a solid black plate,
  so the loading screen can no longer leak through and break up its
  text — and the version now shows on the loading screen itself too

## 0.6.2 — 2026-12-04

Original-fidelity fixes for text and transitions:

- Text boxes lay out like the original now — tabs jump to real tab
  stops and authored leading spaces are kept, so titles and credits
  sit where the movie's author put them instead of hugging the left
- Scene transitions are pixelated dissolves like the original — even
  the fades dissolve to black or white pixel by pixel and back, over
  the original's four seconds, instead of a smooth modern crossfade
- Bold and italic text actually render bold and italic — the fallback
  font stack preferred a system Comic Sans that lacks those faces;
  the bundled Comic Neue (which ships proper bold and italic) now
  leads
- Font tool popups tidy up: size samples stay inside their rows
  instead of sprawling over the neighbors, and the style rows show
  visibly distinct normal, bold, italic, and bold-italic samples

Behind the scenes: the textbox work also fixed a wrap bug that
double-counted the final word's width and could drop phantom blank
lines, and corrected the wrap width to the original's border-inset
measure

## 0.6.1 — 2026-12-04

Export polish fixes:

- Exporting or uploading a movie with no frames is no longer possible —
  both buttons sit disabled in the share window instead of exporting a
  broken empty video or failing after the render
- Exported videos no longer show editor chrome — the selection bounding
  box and textbox editing outlines are hidden from the render, matching
  what playback looks like

## 0.6.0 — 2026-12-04

Export your movie as a video file:

- The share window is now two columns — sharing on the left, video
  export on the right. Click export video, pick where to save it, and
  the movie renders straight to a .webm file with its sound — no
  waiting through a realtime playback, a minute of movie takes a few
  seconds. A progress window shows the render with a cancel button
- Dialog windows (share, settings, changelog) can be dragged around by
  their title bars — they stay inside the canvas
- Long toast messages wrap onto multiple lines instead of running off
  the pill, so errors are actually readable
- The share window tidies up: project size shows its "mb" and hides
  when the project rounds to zero, and the expiry note is centred

Behind the scenes: export steps the movie deterministically at its 6fps
clock — no realtime capture — encoding frames with WebCodecs (VP9/VP8)
and mixing audio in an OfflineAudioContext that replays the sound
queue's channel semantics against a virtual timeline, muxed into webm
in memory. UntilClick pauses hold two seconds in videos since there's
nobody to click

## 0.5.0 — 2026-12-04

Share-upload hardening + a changelog viewer:

- Click the version strip in the studio's bottom corner to open a
  scrollable changelog — everything in this file, inside the app
- Share uploads are now protected by an invisible bot check (Cloudflare
  Turnstile) once the site keys are configured — real users see no
  extra steps
- Booting tells you what to do when things go wrong: WebGL being off
  shows the hardware-acceleration fix with a link to instructions, and
  a connection failure offers a click-to-retry button — neither one
  reports a false alarm error
- Flaky boot fetches now move to the back of the queue and retry up to
  three times before giving up, so one slow asset pack doesn't hold up
  the rest
- Fixed a crash that broke actor placement entirely when the pointer
  lock was active (InvalidStateError on click)

Behind the scenes: crafted zip bombs are rejected before inflating —
the 50mb cap now measures decompressed size correctly and entries over
100:1 compression are refused — upload outcomes (ok/busy/limit/too
large/bad file/bot) are recorded to an Analytics Engine dataset so a
429 spike can alert, and share uploads verify the Turnstile token
server-side when configured

## 0.4.0 — 2026-12-04

Actors place and move like the original 3D Movie Maker:

- Picking an actor, prop, or 3D text drops it at the scene's authored
  placement spot, facing the camera — no more actors landing facing
  away in the flat/2D scenes. Repeated picks cycle through the scene's
  authored spots, and moving one during placement reuses its spot
- The new actor follows the mouse right away — move it where you want,
  then click to finish placing, or press Escape to cancel. It turns to
  face the direction you move it, just like the original
- Dragging, placing, and animating actors now works in every scene —
  flat scenes like the black backdrop no longer trap actors or animate
  them in place. Up/down arrows lift and drop actors while dragging or
  recording, and the cursor hides while moving so drags don't stop at
  the screen edge. The respect-ground toggle now only stops actors at
  the floor instead of pinning them to their starting height
- Redrawn button chrome, gears, and marks throughout the studio
- Booting retries flaky asset fetches before giving up, shows a retry
  button when loading fails, and explains what to do when the browser
  can't run 3D graphics

Behind the scenes: share-upload hardening — rate limits survive UTC day
rollovers and key IPv6 visitors by their /64, the share-existence cache
is sharded instead of a single chokepoint, navigations to expired share
links and non-API paths on api.3dmm.app now reach the worker, and error
reports carry an opaque user id instead of just an IP

## 0.3.0 — 2026-12-01

Cloud sharing + a proper embed mode:

- Share a movie straight from the map screen — the share button opens an
  easel that uploads the project (zip of the .3mm + only the addons it
  references, 5mb cap) and gives back a watch.3dmm.app link plus a
  copyable iframe embed snippet. Links live for 7 days, then the file is
  deleted automatically
- Share links open in a trimmed viewer: `?mode=theatre` for the full
  player, `?mode=embed` for just the movie — cropped canvas, controls
  only on hover, movie dims when paused, starts paused
- The link can start playback at a chosen scene/frame and carry the
  movie's graphics settings
- Uploads are rate-limited per visitor — one at a time, five per day,
  one live link (a new share replaces the old one)
- Removed the volume slider from theatre/embed views and the smooth
  playback option

Behind the scenes: a Cloudflare Worker serves the app, the upload API on
api.3dmm.app, the share links, and a daily cleanup sweep — uploads only
answer to the app's own origins, and movie bytes only leave through the
app's own fetch (no public download URL)

## 0.2.19 — 2026-11-28

- Talent book text column repositioned — shifted right and narrowed
  (x240/w176, 160px wrap) so it clears the spiral rings and the collage's
  taped corners

## 0.2.18 — 2026-11-28

- Talent book now shows the real actor bios — the open-source snapshot's
  bio pages still held "text to come" placeholders, but the shipped game
  had a real Background paragraph + Dream Roles list for each of the 40
  actors. Transcribed from the retail portfolios — source:
  https://3dmm.miraheze.org/wiki/Portfolios — and rendered under bold
  section headers in the page's text column, replacing the nine
  hand-written blurbs

## 0.2.17 — 2026-11-28

- Fixed bulk addon drops doing nothing — a dropped zip of mods (e.g. 16
  .vxp files) imported as a single addon whose items were the archives
  themselves, all skipped as unrecognized files. Bulk drops now unpack
  per-archive into individual addon rows, nested archives recurse, and
  re-dropping the same file dedupes instead of stacking rows
- Expanded addon rows now show a `files:` list of the pack's contents,
  and the status line caps long ignored-file lists instead of overflowing

## 0.2.16 — 2026-11-28

Addon management + portable movies:

- Drag-and-drop addon import — drop files or a folder onto the settings
  easel to install them: a lone .vxp/.zip unzips like a URL archive, one
  file becomes a file addon, and folders/multi-file drops become packs
  that keep their relative paths. Dropped payloads persist in IndexedDB
  so they re-apply on boot, and the addons panel lights a drop target
  while dragging
- Zip movie bundles — saving with enabled addons writes a .zip containing
  the .3mm plus each addon's files under `addons/<name>/`, and opening a
  .zip (file picker or URL) scans it for the movie + addons, installs the
  packs, then opens the movie. Reopening the same bundle dedupes instead
  of stacking addons
- Removed Google Analytics — `track()` is Sentry-breadcrumb only; the
  `VITE_GA_MEASUREMENT_ID` env var is gone from code, env files, and docs

## 0.2.15 — 2026-11-28

Sentry triage pass — fixes for every unresolved production issue:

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
