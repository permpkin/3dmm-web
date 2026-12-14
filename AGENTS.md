# 3DMM Web — agent guide

A web port of Microsoft 3D Movie Maker's studio/editor, reconstructed from the
original's behavior (`.cht` control positions, GORT tiling, TDT text boxes,
GUID-chunk actor references). The whole app renders into **one canvas at a
fixed 640×480 virtual space**, CSS-stretched to fit — coordinates are always
logical pixels, never percentages.

## Commands

- `npm run dev` — Vite + `wrangler dev` together via concurrently (expansion
  packs served from `/expansions`; `/upload` proxies to the local worker).
  `npm run dev:vite` is vite alone — no upload API.
- `npm test` — Vitest (`test/*.test.ts`, node env)
- `npx vite build` — production build (emits `index.html`)
- `npx tsc --noEmit` — TypeScript typecheck, **clean** (all source is `.ts`,
  `allowImportingTsExtensions`; `strict:false`/`noImplicitAny:false` is the
  deliberate migration posture — don't weaken further).

## Env vars

All optional — a repo with none of these builds and runs fine (telemetry
fully disabled):

- `VITE_SENTRY_DSN` — runtime error reporting (build-time, public; baked into the bundle)
- `SENTRY_AUTH_TOKEN` — secret; enables the vite plugin's sourcemap upload on build
- `SENTRY_ORG` / `SENTRY_PROJECT` — upload target, read by the plugin
- `VITE_SHARE_API` — cloud-share upload endpoint (default same-origin `/upload`, prod `https://api.3dmm.app`)
- `VITE_SHARE_BASE` — displayed share-link host (default `https://watch.3dmm.app`)
- `VITE_TURNSTILE_SITE_KEY` — Turnstile sitekey for the share-upload bot check
  (public, baked into the bundle; unset = no widget, share sends no token)
- `TURNSTILE_SECRET` — worker-side secret; when set, `/upload` requires a
  `cf-turnstile-response` token verified via siteverify (fail-closed on
  verify errors; unset = bot check off)

`app/telemetry.ts` is the single fan-out point — `track(action, data)`
emits a Sentry breadcrumb (use snake_case names), `error()`
captures exceptions, `span()` wraps traced work, and `_wireStores` diffs
the zustand stores into events automatically. CI reads env from repo
secrets/variables; Cloudflare builds from env vars.

## Layout

```
src/main.ts            boot orchestrator (only import graph + URL params)
src/app/
  appState.ts          `appState` singleton facade over zustand stores (useAppState/useUiState/useEditState)
  resources.ts         baseUrl/packTextures/textureUrl/cursorUrl/elementById/sleep + toastHost
                       + assetUrl() — `data/*` and `snd/*` resolve to the upstream
                       microsoft/Microsoft-3D-Movie-Maker repo (raw.githubusercontent,
                       pinned commit); all other paths stay local under baseUrl
  editHistory.ts  bootstrap.ts  expansionPacks.ts  thumbnails.ts  movieDocument.ts
  playbackLoop.ts  renderOptions.ts  soundSources.ts  localization.ts  sentry.ts
  turnstile.ts         Turnstile widget wrapper (share-upload bot check)
  videoExport.ts       offline WebCodecs video render + AudioTimeline (sound-queue mirror)
  help.ts              hot-help window (`hotHelp`) + helpTopics.json
  replayMirror.ts      CAF-free replay state mirror
  edit/                movieEdits.ts / soundEdits.ts / textboxEdits.ts (singleton classes)
  ui/                  canvas UI — the ONLY UI layer (ui-dom/ is gone)
    root.ts            UiRoot (`uiRoot`): 640x480 canvas, view stack, pointer dispatch, toast, tips layer
    element.ts         Element (hitTest/pickable/cursor/dirty), animator.ts Animator
    widgets.ts         ImageElement ImageButton TextLink StudioButton VerticalSlider TextElement MovieScreen
    studio.ts          StudioView + `studioHost` (chrome sync); all editor pointer events
    modal.ts           ModalView + `modalSlot` (leaf: no imports back into app/)
    assetBrowser.ts    AssetBrowserView book browsers (scene/actor/prop/sound pickers)
    easel.ts/easels.ts EaselView shell + easels, each with a static `.show()`:
                       SorterEasel RecorderEasel ListenerEasel WordsDialog
                       SpletterEasel ActionBrowser CostumeEasel (GL previews via CanvasEl)
    shareEasel.ts      ShareEasel — cloud upload + embed snippet + video export section
    optionsEasel.ts    OptionsEasel settings + ChangelogEasel + DepsDialog
    talentBook.ts  tooltips.ts  bootView.ts  theatre.ts  cursorManager.ts  uiSounds.ts
    textureCache.ts    `textureCache` singleton (image cache + decode prewarm)
    styles.ts          injectAppStyles() — all app CSS lives here (no style.css)
worker/              Cloudflare worker — SPA on 3dmm.app + watch.3dmm.app,
                       share uploads → R2 (7-day links on watch.3dmm.app, API on api.3dmm.app), RateLimiter DO, R2 lifecycle expiry
src/engine/            chunky-file parse, library, player, sound (spessasynth MIDI)
src/format/            .3mm/.3cn/.chk parsing + writing
src/render/            three.js renderer (renders into #view)
```

## Architecture rules

- **One canvas.** `#ui` (640×480) is the only interactive surface; `#view` is
  the WebGL canvas, blitted by `MovieScreen` (needs `preserveDrawingBuffer`).
  No absolutely-positioned DOM UI except the `#boot` splash and `#rotMsg`
  rotate prompt — settings is the canvas `OptionsEasel`. Text entry uses the canvas `TextField`
  element (widgets.ts — caret/selection/editing modelled on the textbox
  editor); file pickers are the only remaining `<input>`s.
- **View stack.** `uiRoot.push(view, 'none'|'fade')`, `uiRoot.pop()`,
  `uiRoot.replace()`. `onEnter`/`onExit` fire on cover/uncover AND push/pop —
  check `uiRoot.stack.includes(this)` to distinguish.
- **Class-first UI.** Views and elements are named classes with behavior in
  methods — subclass `View`/`Element`/`StudioButton` instead of assigning
  `el.draw = …`/`el.onPointerDown = …` closures or growing a function body.
  Stateful services are singleton classes (`appState`, `movieDocument`,
  `soundSources`, `thumbnails`, `editHistory`, `movieEdits`, `textboxEdits`,
  `soundEdits`, `studioHost`, `modalSlot`, `tooltips`, `talentBook`,
  `toastHost`, `textureCache`, `bootSequence`, `bootView`, `uiSounds`,
  `hotHelp`, `playbackLoop`, `expansionPacks`, `cursorManager`).
  Modals open via `modalSlot.open(view)` or `SomeEasel.show()`. Free functions
  are factories, boot wiring, or pure utilities only.
- **Modal slot.** `modalSlot` in `modal.ts` (leaf module — never import app/ui
  modules from it) is the single browser-or-easel slot: `modalSlot.open(v)`
  closes whatever is up and pushes; `modalSlot.close()` tears down
  (`modalSlot.cleanup`); Escape routes through `modalSlot.view._onEsc`.
- **State.** Mutable singletons live in zustand stores behind the `appState`
  facade — write via the `set*` setters, never assign imports. Per-frame sim
  state stays out of the stores.
- **Hit testing.** `pickable=false` exempts only the element itself; children
  remain testable. Pointer events bubble up via `_walkUp` until a handler
  returns true.
- **i18n.** `localizer.translate('section.key', vars)` from `src/lang/en.json`
  (bundled) merged with `public/lang/<lang>.json` via `?lang=`. Sync both
  en.json files. Texture-baked text is art, not strings.
- **Type style.** TypeScript. Ad-hoc element fields ride on `Element`'s
  index signature (the codebase's documented transient-prop idiom);
  `Record<…,any>`/`any[]` annotations mark narrow-literal seams.

## URL params

`?3mm=<url>` remote movie (.3mm, zip bundle, or v3dmm `.vmm` — embedded expansion zips import as session addons before the appended CHN2 movie parses) · `?mode=theatre|embed` · `?scene= ?frame= ?play`
· `?packs=a,b` expansion pack paths · `?vxp=a,b` .vxp expansion URLs (`{a,b}` brace alternates expand; zip —
fetched once, cached in IDB `mmsvxp`, unzipped into the same routing) · `?lang=` dictionary · `?opts=a,b`
render flags · `?menu` open settings.

Addons (`expansionPacks`): every applied pack/vxp is a record `{type, spec,
name, enabled, source:'url'|'stored', items, contrib}` in
`expansionPacks.addons`; `contrib` holds the ChunkyFiles/thumbnail-scan
records/texture names it added so `setEnabled(false)`/`remove` can reverse
them (`Library.evict` drops name-keyed parse caches; `thumbnails.unscan`
removes catalog entries). Imported addons persist in localStorage
(`mmsaddons`); URL-sourced ones are session-only. `dependencies(addon)`
walks the open movie's scenes/actor/roll-call tags — disable/remove is
gated on it returning [].

## Gotchas

- `pop()` does NOT call `onExit` — callers that remove a view directly must
  call it (see `modalSlot.close`).
- Tuple destructuring widens — annotate `[El, number, string][]` loops.
- `new Promise(r => r())` needs a `Promise<void>` type arg for tsc.
- Test hooks for automation live on `window.__mms` (movieDocument.ts).
- iOS: the long-press magnifier is only suppressed by `preventDefault` on the
  canvas `touchstart` (root.ts `_bindInput`) — `pointerdown` preventDefault
  and `user-select:none` alone don't stop it. Do NOT prevent `touchmove`:
  canceling one mid-gesture fires `pointercancel` and kills hold-drags.
- Canvas text never reflows when a webfont lands — `main.ts` awaits
  `document.fonts.load` for Comic Neue before first paint (bundled in
  `public/fonts/`, wired via `@font-face` in index.html + styles.ts).

## Font fidelity attempts (movie text vs original 3DMM)

Goal: match the original's thin-looking Comic Sans text. Tried, in order:

1. Comic Neue bundled webfont — too narrow/light AND wrong letterforms.
2. System Comic Sans MS leading the stack — correct font + metrics, but
   macOS/CoreText rasterizes ~2px strokes vs the original's ~1px.
3. Comic Relief (SIL OFL metric-compatible clone) bundled — kept as the
   Linux fallback (pixel-identical advance widths); does NOT fix weight.
4. posterizeRegion binary alpha — matched the 8bpp look but killed AA.
   User wants AA kept, just ~1 weight lighter.

Landed: alpha-erosion in runBitmap's ALPHA_MAP (was a binary >=200 posterize
that made text binary/aliased AND was the real source of the heavy look).
K_ALPHA_CUT=110 drops faint coverage and rescales the rest 0..255 — strokes
thin ~1px with AA retained. NOTE: the textbox code has BOTH a run cache and
a layout cache; the runs are blitted from cached bitmaps, so alpha changes
only affect new run renders — bust via reload when A/B testing.
