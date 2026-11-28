# Sentry triage — 3dmm-web

Pulled 2026-11-28 from `3d-movie-maker/3dmm-web` (`is:unresolved`, last 90d,
release `3dmm-web@0.2.14`). Dashboard:
https://3d-movie-maker.sentry.io/issues/?project=3dmm-web&query=is%3Aunresolved

21 issues, ~180 events. They group into 9 fix clusters below, ordered by
event volume. Verified root causes are marked; everything else cites the
observed stack.

**Status (2026-11-28): all clusters implemented** — commits `d606e9e` (G/H/C),
`910dd71` (A), `991b8a1` (D/E/F/B/I). Resolve the issues in Sentry after
the next release ships; new events on `0.2.14` will legitimately recur until
then.

| # | Cluster | Issues | Events | Users |
|---|---------|--------|--------|-------|
| A | Addon import fetch/validation | M, N, R, P | 59 | ~7 |
| C | WAV decode byte normalization | T, W, 10 | 29 | ~12 |
| F | WebGL context (boot) | D, X, Y | 19 | ~10 |
| B | Boot content fetch failures | E, A, G | 16 | ~14 |
| D | Not-a-movie file opens | H, B, K | 15 | ~12 |
| G | textboxAttachment `.tb` field bug | V | 10 | 7 |
| E | Corrupt chunk tolerance (MTRL BOM) | J, 11 | 8 | ~3 |
| H | ActionBrowser on runtime template | Q | 7 | 5 |
| I | replayMirror snapshot guard | 12 | 1 | 1 |

---

## A. Addon import: fetch + payload validation — M (38), N (13), R (4), P (4)

**Observed.** All events carry `extra.op: 'addon_import'`. Users paste URLs
(3dmmfiles.com etc.) into the addon-import field in the options easel.
`expansionPacks._fetchItems` then fails three ways:

- `fetch(url)` rejects outright → `TypeError: Failed to fetch` (M; CORS or
  dead host — 3dmmfiles.com appears to be down/blocked).
- The response is an HTML error page fed to `unzipSync` → `invalid zip data`
  (N) — expansionPacks.ts:177.
- The response is HTML fed to `r.json()` → `Unexpected token '<'` (R, P) —
  expansionPacks.ts:193.

All are reported through `telemetry.error(e, { op: 'addon_import' })` at
optionsEasel.ts:631, so every expected user-facing failure lands in Sentry
as an error even though the UI already surfaces it on the status line.

**Plan.**

1. Add a typed `AddonImportError` in expansionPacks.ts carrying a localized
   message + a `reason` tag (`network`, `http`, `notZip`, `badManifest`).
   `_fetchItems` wraps each step:
   - `fetch` in try/catch → `reason:'network'` (mention possible CORS/offline).
   - `!r.ok` → `reason:'http'` with the status (already thrown, just retype).
   - vxp path: check `PK\x03\x04` magic before `unzipSync` → `reason:'notZip'`.
   - pack path: check content-type or sniff first non-ws char for `<` before
     `r.json()` → `reason:'badManifest'`.
2. In `optionsEasel._doImport`'s catch: `telemetry.track('addon_import_failed',
   { reason })` + a warning-level `crumb`, and only `telemetry.error` for
   errors that aren't `AddonImportError`. Expected failures stop being issues.
3. New strings in `src/lang/en.json` + `public/lang/en.json` per reason
   (`addon.errNetwork`, `addon.errHttp`, `addon.errZip`, `addon.errManifest`).

**Files:** src/app/expansionPacks.ts:165-208, src/app/ui/optionsEasel.ts:629-631,
src/lang/en.json, public/lang/en.json.

## C. `decodeWavAdpcm` assumes Uint8Array — T (21), W (7), 10 (1)

**Verified root cause.** `src/format/wav.ts:13` does
`new DataView(d.buffer, d.byteOffset, d.byteLength)`. RecorderEasel stores
`recording.bytes = await blob.arrayBuffer()` — an **ArrayBuffer**, not a
Uint8Array (easels.ts:407-408). `arrayBuffer.buffer` is `undefined` → the
TypeError. These bytes persist in IndexedDB (`snds` store), so recorded
sounds crash forever on preview (assetBrowser → `previewSoundItem`, T) and
during movie playback (`userSnd` → `_replaySnd`, W). Same trace family.

Separately, when `pcm.frames === 0` (empty/edge WAV),
`ctx.createBuffer(ch, 0, rate)` throws `NotSupportedError` (10,
soundSources.ts:91).

**Plan.**

1. Normalize at the top of `decodeWavAdpcm`:
   `const u8 = d instanceof Uint8Array ? d : new Uint8Array(d)` and use `u8`
   throughout (also tolerates future DataView/Blob-arrayBuffer callers).
2. Guard `wavToBuffer` (soundSources.ts:88-96): skip the `createBuffer` call
   when `!pcm.frames` (fall through to `decodeAudioBytes`, which already
   catches), and wrap the ADPCM attempt so a malformed WAV degrades to the
   browser decoder instead of rejecting.
3. Regression test in test/: decode a synthetic ADPCM header from an
   `ArrayBuffer` input (not just Uint8Array) and a 0-frame WAV.

**Files:** src/format/wav.ts:12-14, src/app/soundSources.ts:88-96.

## F. WebGL context — D (13), X (5), Y (1)

**Observed.** `createRenderer` probes a throwaway canvas for `webgl2 ||
webgl || experimental-webgl` (renderer.ts:193), but three r169's
`THREE.WebGLRenderer` is WebGL2-only. On devices where only a WebGL1 context
materializes (Kindle/Android 5.1, some Linux/Firefox), the probe passes on
the `webgl` fallback, then THREE fails → `console.error` captured by
captureConsoleIntegration (X) plus a thrown "Error creating WebGL context."
(Y). D itself is the intended handled `WebGLUnavailableError`.

**Plan.**

1. Probe `webgl2` only — the fallbacks can't satisfy the renderer, so they
   only produce the confusing double-failure (renderer.ts:193).
2. Wrap the `new Renderer(...)` call: a throw after a successful probe
   rethrows as `WebGLUnavailableError` (keeps issues grouped under D; Y's
   generic "Error creating WebGL context." stops being a separate group).
3. Report D at `warning` level (attach `level: 'warning'` via a scope or
   `captureException` context) — it's a capability fact, not a defect. Then
   it still counts in stats without tripping error alerts.
4. Add `ignoreErrors: ['THREE.WebGLRenderer: A WebGL context could not be
   created']` (or a `beforeSend` drop on `logger: 'console'` + that prefix)
   in sentry.ts — the console capture is redundant once 1–3 land.

**Files:** src/render/renderer.ts:189-197, src/app/sentry.ts:21,
src/main.ts:79 (call site for context).

## B. Boot content fetch — E (6), A (9), G (1)

**Observed.** `Library.load` (library.ts:29-55) fetches `TMPLS.3CN` …
`SNDS.3CN` sequentially from raw.githubusercontent.com at boot (main.ts:72).
Transient network failures abort the whole boot: Safari "Load failed" (E,
iOS), Chrome "network error" with no stack (A), "Failed to fetch" (G). No
retry and no recovery path — a flaky connection is a dead app.

**Plan.**

1. Retry each content file with backoff (2 retries, ~500ms/1.5s) inside
   `Library.load` before throwing.
2. On final failure, report once with file name + attempt count via
   `telemetry.error(e, { op: 'boot_content', file: n })` and show a boot
   screen error state with a Retry button that re-runs `Library.load`
   (currently the boot just dies; check `bootView`/`bootstrap.ts` for the
   failure path).
3. The un-stacked "network error" events (A) likely stop once fetches are
   wrapped; if not, add a `beforeSend` breadcrumb-only policy for
   `TypeError: network error` with zero in-app frames.

**Files:** src/engine/library.ts:29-55, src/main.ts:72-79,
src/app/bootstrap.ts / src/app/ui/bootView.ts.

## D. Not-a-movie file opens — H (12), B (1), K (2)

**Observed.** `openMovieFile` accepts any file; `openMovie`
(movieDocument.ts:102-107) catches the throw, toasts, and calls
`telemetry.error` with the buffer attached. So "user picked a .jpg"
(H: `not a chunky file`), a `.vmm` (B — a legacy variant that isn't CHN2),
and a corrupt-but-CHN2 file that dies mid-parse (K: RangeError inside
`parseScene`) all land as Sentry issues. Expected user errors, not bugs.

**Plan.**

1. Introduce a `MovieParseError` (or reuse a `userFacing` flag) thrown by
   `ChunkyFile._parse` and wrapped around the `parseMovie` path — the
   catch in `openMovie` distinguishes "file isn't a movie" from a real
   defect.
2. Expected failures: toast only + `telemetry.track('movie_open_failed',
   { reason })` at info level; drop the Sentry exception + .3mm attachment.
3. Keep `telemetry.error` for unexpected exceptions (anything not matching
   the known-parse-failure set).
4. Friendlier toast: name the file + say what a valid file looks like
   ("not a 3D Movie Maker movie file"). Consider `.3mm` magic sniff before
   `new ChunkyFile` so the message is instant.
5. `.vmm`: decide support or a targeted "v3dmm movies aren't supported"
   string — it's 1 event but a real extension users hit.

**Files:** src/app/movieDocument.ts:96-107, 208-213,
src/format/chunky.ts:33, src/format/movie.ts (parse boundary),
src/lang/en.json, public/lang/en.json.

## E. Corrupt MTRL chunk inside a valid movie — J (6), 11 (2)

**Observed.** `Library.mtrl` (library.ts:111) calls `parseMtrl` uncached and
unguarded; a movie whose MTRL chunk has a bad byte-order marker (real-world
file variation/corruption) throws out of `Actor._doAevCore` →
`gotoFrame` → the whole frame apply fails mid-pointer-event (J's stack is
`modalSlot.close` → `restore` → `gotoFrame`). One corrupt chunk kills
playback.

**Plan.**

1. Wrap the `parseMtrl` call in `Library.mtrl` — catch, `console.warn` once
   per chunk id, return null (actors already handle a null material).
2. Audit the sibling resolvers for the same exposure: `parseCmtl`'s
   per-kid loop (content.ts:372-373), `bkgd`/`tdf`/`msnd` paths in
   `_cached` — a throw inside `fn(chunkyFile, cno)` propagates identically.
   Either guard in `_cached` (catch → warn → null) or per-parser.
3. Track catch events via `telemetry.crumb` (warning) rather than
   `telemetry.error` — corrupt embedded chunks are data problems, not code
   bugs, but the count is worth keeping.

**Files:** src/engine/library.ts:84-115, src/format/content.ts:382-401.

## G. `textboxAttachment.tb` vs `.textbox` — V (10)

**Verified root cause.** The attachment record is created as
`{ textbox, moved }` (textboxEdits.ts:141) and destructured the same way at
studio.ts:151 and :610, but the pointer-move handler reads
`appState.textboxAttachment.tb` (studio.ts:337) → `undefined` →
`textbox.r` crashes on every mouse-move while a new textbox is attached.
Same wrong field at playbackLoop.ts:31 (`textboxAttachment?.tb` — silently
always falsy there, so `chromeTb` falls back to the selected textbox).

**Plan.**

1. `.tb` → `.textbox` at studio.ts:337 and playbackLoop.ts:31.
2. Check for other stale `.tb` reads (`rg '\.tb\b'` — only these two at
   time of writing).
3. Optional smoke test: set `appState.textboxAttachment` via `__mms` and
   fire a pointermove — the handler must not throw and the box must track.

**Files:** src/app/ui/studio.ts:337, src/app/playbackLoop.ts:31.

## H. ActionBrowser on runtime (3D-text) template — Q (7)

**Verified root cause.** `ActionBrowser.show` reads
`template.chunkyFile.kidsOf('TMPL', template.cno, 'ACTN')` (easels.ts:771).
Runtime TDT templates are built with `chunkyFile: null, cno: -1`
(`makeTdtTemplate`, content.ts:163) and registered through
`Library.addTemplate` — clicking the action tool with a 3D-text actor
selected dereferences null. File-backed TDTs keep a chunkyFile but have no
ACTN kids anyway, so the right behavior is to bail.

**Plan.**

1. In `ActionBrowser.show`, after resolving `a`, bail when
   `!a.template?.chunkyFile` (or `a.template.isTdt` — no actions exist
   either way). Optionally play the failure sound the easel normally plays
   when there's nothing to browse, matching `if (!actions.length) return`
   at line 772.
2. Sweep for other `template.chunkyFile` derefs reachable from UI actions
   — `templateModel`/`templateCmtl` already early-return for `isTdt`
   (content.ts:87,107), so the action browser was the outlier.

**Files:** src/app/ui/easels.ts:765-774.

## I. `replayMirror` snapshot on 0-size canvas — 12 (1)

**Observed.** `replayCanvas.snapshot` → `createImageBitmap(canvas)` throws
when handed a canvas with a 0-size backing store (Windows/Chrome 145).
`_fit` keeps the last size when the rect is <1 (replayMirror.ts:35), so the
mirror can stay 0×0 until first layout — and `_tick` doesn't check.

**Plan.**

1. Guard `_tick`: skip when `!this.canvas.width || !this.canvas.height`
   (and keep the existing `document.hidden`/`ui.width` checks).
2. Wrap the `replayCanvas.snapshot` call in try/catch → `telemetry.crumb`
   at warning on failure — snapshotting is best-effort and should never
   produce an error event.
3. Initialize the mirror at a sane default (640×480) in `start()` so the
   first ticks before layout have a valid bitmap.

**Files:** src/app/replayMirror.ts:26-49.

---

## Cross-cutting: telemetry policy

Several clusters are the same pattern: an expected, user-facing failure is
routed through `telemetry.error` and becomes a Sentry issue. Worth one
small addition to `telemetry.ts` rather than ad-hoc drops everywhere:

- `telemetry.userError(err, context)` — breadcrumb + GA `exception` event
  with `level: 'warning'`, no Sentry exception. Use at the addon-import
  catch (A), the openMovie catch (D), and the Library.load catch (B).
- `beforeSend`/`ignoreErrors` in sentry.ts for: the THREE console-error
  prefix (F.4) and stackless `TypeError: network error` global handlers
  (B.3) if they survive the wrapped fetches.

## Suggested order

1. **G + H + C** — verified root causes, tiny diffs, ~46 events.
2. **A + D + E** — expected-failure policy + tolerant parsing, ~82 events.
3. **F** — probe tightening + level/ignore tuning, ~19 events.
4. **B** — retry + boot recovery UI, ~16 events.
5. **I** — one-line guard, 1 event.

After each cluster ships: resolve the Sentry issues with
`update_issue` so regressions reopen instead of making new groups.
