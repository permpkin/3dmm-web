# 3DMM Web

A web-based player and studio for **Microsoft 3D Movie Maker** (`.3mm`) movies,
running entirely in the browser. It parses the original Kauai "chunky" (CHN2)
file format — movies, content libraries, templates, actions, sounds and
bitmaps — and renders scenes with [three.js](https://threejs.org).

No plugins, no emulation: the file-format and scene-playback code is a pure
JavaScript port of the original 1995 engine behavior.

> **Status: early.** This is a work in progress — expect bugs, missing
> editor features and rough edges. Expansion-pack content (e.g. the
> **Nickelodeon Expansion**) can be imported via `?packs=` — see
> [asset packs](#asset-packs). Planned for future releases: built-in support
> for **Frankie's 3DMM Expansion Pack 1**, the **Doraemon Expansion** and
> more TBD.

## Features

- **Movie player** — loads `.3mm` files, plays scenes with backgrounds,
  cameras, actors, actions, transitions, text boxes and sound (MS-ADPCM WAV
  and MIDS MIDI), including pause/scroll/loop semantics from the original.
- **Studio chrome** — recreations of the original editor UI (tool palettes,
  browsers, cursors, sound studio, scene sorter) built from the game's own
  artwork assets.
- **Movie saving** — serializes edited movies back to a valid CHN2 `.3mm`
  file that the original game can open. With enabled addons, saving bundles
  the `.3mm` plus the addon files into a single portable `.zip`.
- **Cloud sharing** — the share easel uploads a movie and hands back a
  `watch.3dmm.app` link (plus an iframe embed snippet) that plays it
  standalone. Links expire after 7 days — they're for sharing, not hosting.
- **Video export** — the same easel renders the movie offline to a `.webm`
  video (WebCodecs encode + muxed audio) with a progress dialog.
- **Talent book** — the studio's per-actor bio pages, filled with the real
  portfolio text (Background + Dream Roles) from the shipped game.
- **Hot help** — the original's in-context help: tooltips on hover, and a
  "More help" gem inside tips that opens the relevant help topic.
- **Modern rendering techniques** — an optional
  [settings menu](#render-settings) layers smooth shading, filtered textures,
  dynamic shadows, high-res rendering and antialiasing on top of the retro
  software-renderer look:

| Original-style rendering | With render settings enabled |
| ------------------------ | ---------------------------- |
| ![original look](.github/img_old.png) | ![modern look](.github/img_new.png) |

## Quick start

The easiest way to try it is the hosted build — no install needed:

**https://3dmm.app**

Or jump straight into a movie — this loads `hospital.3mm` from the
[3DMMEx](https://github.com/benstone/3DMMEx) samples:

```
https://3dmm.app/?3mm=https://raw.githubusercontent.com/benstone/3DMMEx/main/samples/hospital.3mm
```

### Self-hosting

```sh
npm install
npm run dev        # http://localhost:5173
```

All game data files are bundled in the repo — clone and go.

## Usage

The app is link-driven — which movie is loaded, how it's displayed and where
playback starts all come from the URL, so any state you can reach is
shareable as a link. All parameters combine freely.

### Loading a movie

`?3mm=` picks the movie:

- **A bare filename** like `?3mm=MYMOVIE.3MM` resolves to `movies/MYMOVIE.3MM`
  on the same site — drop your own `.3mm` files in a `movies/` folder next to
  the app to link them by name.
- **A path or full URL** loads a remote `.3mm` file. Relative paths resolve
  against the site; absolute `https://` URLs need the remote host to allow
  CORS — for example the sample movies in the
  [3DMMEx](https://github.com/benstone/3DMMEx) repo:

  ```
  ?3mm=https://raw.githubusercontent.com/benstone/3DMMEx/main/samples/hospital.3mm
  ```

- **A `.zip` bundle** — the file picker and `?3mm=` both accept zips. The
  loader scans for a `.3mm` plus addon folders (`addons/<name>/` or loose
  `.vxp` files), imports the addons, then opens the movie — the layout this
  app's own save produces when a movie uses addon content.

A successful load replaces the autosaved working doc; a failed link falls
back to the normal boot and shows an error. With no `?3mm=`, your working
doc opens as usual (or a blank movie on first run).

### MIDI sound

Music in 3DMM is a MIDI event stream — the original played it through
Windows' GM wavetable synth (`gm.dls`). This port renders the same events
through a real SF2/SF3/DLS sound bank, so the music sounds the way it did
in 1995 — including pitch bends, controllers and the full drum kit.

Drop a bank file into `public/local/` (or `dist/local/` on a deployed build)
and it is picked up automatically, checked in this order:

1. `local/gm.dls` — the authentic choice; `C:\Windows\System32\drivers\gm.dls`
   from any Windows install is the exact bank 3DMM used.
2. `local/soundfont.dls` / `local/soundfont.sf3` / `local/soundfont.sf2` — any
   General MIDI bank (`.sf3` is Vorbis-compressed, so it's smaller).
3. `?sf=<url>` — overrides the list with a bank hosted anywhere.

If no bank is found, music falls back to a small built-in oscillator synth
(it plays the right notes, but not with the right instruments).

### View modes

`mode` chooses how the movie opens, and works with or without `?3mm=` — no
movie param means your working doc is what plays:

- `edit` (default) — the full studio editor: tool palettes, browsers, sound
  studio, scene sorter.
- `theatre` — the original's cinema view: theatre backdrop, lights that dim
  on play, projector-lens play/rewind controls and a wall volume slider.
  Autoplays. (The editor's book button opens the current movie in a theatre
  tab the same way.)
- `embed` — only the letterboxed movie screen with minimal floating
  controls, for iframe embeds. Autoplays.

In theatre and embed modes, `Space` toggles play/pause. `?play` starts
playback immediately in the editor (screen modes already autoplay).

### Recipes

| Link | Opens |
| ---- | ----- |
| `?3mm=https://example.com/movie.3mm` | a remote `.3mm` in the editor |
| `?3mm=https://example.com/movie.3mm&mode=theatre` | the same movie in the theatre |
| `?3mm=MYMOVIE.3MM&mode=embed` | a file from your `movies/` folder, screen only |
| `?mode=theatre` | your working doc in the theatre |
| `?3mm=https://example.com/movie.3mm&scene=2&frame=30` | remote movie at scene index 2 / frame 30 |
| `?3mm=https://example.com/movie.3mm&play` | remote movie playing immediately |
| `?packs=https://example.com/nick` | editor reskinned by an interface pack |

### Asset packs

`?packs=` takes comma-separated URLs, each pointing to an `assets.json`
manifest (a bare directory URL works too — `assets.json` is appended
automatically). The manifest is an array of file paths relative to the
manifest's URL — the files that make up an expansion pack, e.g.
`expansions/NICK3D/assets.json`:

```json
["TMPLS.3CN", "BKGDS.3CN", "SNDS.3CN", "ACTOR.NTH", "PROP.NTH", "BKGDS.NTH"]
```

What each file does, routed by extension:

- **`.3cn` / `.chk`** — a content library, registered with the engine. Its
  actors, props, backgrounds, materials and sounds become available everywhere,
  including in movies that tag them. `.chk` expansion patches also carry the
  pack's palette: the first 256-entry `GLCR` color list found in the pack
  becomes the palette its thumbnails are drawn with (list it before the
  thumbnail files, as expansions like NICK3D index their own palette — the
  wrong palette is why pack thumbs otherwise show inverted colors).
- **`.3th` / `.nth`** — a thumbnail file; its entries are appended to the
  actor/prop/background browsers and the spletter easels. This is how the
  Nickelodeon expansion's `.NTH` files (ACTOR.NTH, PROP.NTH, …) slot in.
- **`.png` / `.cur`** — UI texture / cursor overrides, matched by filename
  (`button.png` replaces the stock button, and so on).

Packs are additive — builtin content wins on cno collisions. To try the
bundled Nickelodeon expansion locally:

```
http://localhost:5173/?packs=/expansions/NICK3D
```

(`vite.config.js` serves `expansions/` in dev; on a deployed site, host the
pack somewhere CORS-enabled and use its URL instead.)

The **addons** tab in settings lists every loaded pack/vxp and can import
new ones at runtime — paste an `assets.json`/`.vxp` URL, or **drop files or
a folder** onto the dialog: a lone `.vxp`/`.zip` unzips as one addon, a
single file becomes a file addon, and folders/bulk drops unpack each archive
into its own addon row. Imported addons persist (localStorage + IndexedDB)
across visits. Addons can be enabled/disabled/removed individually —
disabling or removing is refused while the open movie references the
addon's content, and the dialog lists the scenes/actors holding the
references.

### Parameter reference

| Param | Description |
| ----- | ----------- |
| `3mm` | Movie to load — bare filename resolves to `movies/<name>` on the site, path or URL for a remote `.3mm`, or a `.zip` bundle (`.3mm` + addons). |
| `mode` | `edit` (default), `theatre` or `embed` — see [view modes](#view-modes). |
| `scene` | Scene index to open on (e.g. `?scene=2`). |
| `frame` | Frame within the scene (e.g. `?frame=30`). |
| `play` | Start playing immediately (`?play`). |
| `opts` | Comma-separated renderer flags — `modernLighting`, `shadows`, `castOnOthers`, `selfShadow`, `smoothTex`, `smoothVerts`, `scale2x`, `aa`, `wireframe` (e.g. `?opts=modernLighting,shadows`). See [render settings](#render-settings). |
| `menu` | Open the render settings dialog on boot (`?menu`). |
| `packs` | Comma-separated `assets.json` URLs (or directories containing one) — imports [asset packs](#asset-packs) (e.g. `?packs=/expansions/NICK3D` locally, or a remote URL). |
| `vxp` | Comma-separated `.vxp` URLs — v3dmm expansion archives (renamed zips of `.3cn`/`.3th`/`.cfg`). Each is fetched once, cached in IndexedDB (`mmsvxp`), unzipped, and merged like an asset pack — actors/props/sounds/backgrounds appear in the browsers (e.g. `?vxp=https://example.com/mod.vxp`). `{a,b,c}` alternates expand too: `?vxp=https://example.com/{mod1,mod2}.vxp` loads both files from one base URL. |
| `sf` | Sound bank URL for MIDI music (`.sf2`/`.sf3`/`.dls`) — overrides [auto-detection](#midi-sound). |
| `lang` | UI language code (e.g. `?lang=fr`, or `auto` for the browser language) — loads `lang/<code>.json` over the bundled English strings; missing keys fall back to English. Drop additional `<code>.json` files into `public/lang/` to add a language (see `lang/en.json` for the key format). |

## Render settings

Click the **settings** link in the studio status bar (bottom edge, next to the
version number) — or the small **settings** button top-left in theatre/embed
modes — to open the render settings dialog. `?menu` opens it automatically on
boot. The dialog is draggable by its title bar (position is remembered);
closing it with `Esc` or canceling reverts everything changed since it was
opened. All settings persist in `localStorage` across sessions, and the
checkbox flags can also be pre-enabled for a link via `?opts=` (the slider and
dropdown values can't — they're not boolean flags).

| Option | Flag | Description |
| ------ | ---- | ----------- |
| modern lighting (smooth shading) | `modernLighting` | Smooth-shaded actor lighting; enables an `intensity` slider (0–200%) |
| shadow opacity | `selfShadowOp` | Darkness slider shared by all shadow effects |
| ground shadows | `shadows` | Shadow-mapped shadows cast onto the ground/background |
| cast on others | `castOnOthers` | Actors cast shadows onto other actors/props (shadow map) |
| self shadows | `selfShadow` | Actors cast shadows onto themselves |
| smooth textures | `smoothTex` | Bilinear texture filtering instead of the original's chunky nearest-pixel look |
| vertex smoothing | `smoothVerts` | Averages vertex normals so actor meshes shade continuously instead of faceted |
| 2x render resolution | `scale2x` | Renders the 640×480 screen at 2× internally, then downscales |
| antialiasing | `aa` | Smooths jagged edges; `mode` dropdown picks `msaa 2x/4x/8x` or `fsaa (2x supersample)` |
| wireframe | `wireframe` | Draws mesh edges only |

## Commands

| Command            | Description                                    |
| ------------------ | ---------------------------------------------- |
| `npm run dev`      | Vite + `wrangler dev` together (upload API live) |
| `npm run dev:vite` | Vite alone — no `/upload` endpoint             |
| `npm test`         | Vitest unit + integration tests (`test/`)      |
| `npm run typecheck`| `tsc --noEmit`                                 |
| `npm run build`    | Production build to `dist/`                    |

Tools (run with `node`, files relative to repo root):

```sh
node tools/dump.mjs test/WHERE.3MM [CTG]   # chunky index / chunk listing
node tools/inspect.mjs test/WHERE.3MM      # movie/scene/actor event dump
node tools/play.mjs test/WHERE.3MM         # headless playthrough
node tools/calib.mjs                 # calibration helper
node tools/manifest.mjs              # regenerate public/manifest.json (boot preloader)
```

The boot sequence mirrors the original's `APP::_FInit` (`UTEST.CPP`): the
Microsoft Home logo, then the splash screen with a progress bar while the
content libraries, thumbnails and UI bitmaps load. Afterwards an autosaved
working doc opens straight into the studio (`GetPortfolioDoc`), otherwise a
new (sceneless) movie starts — the original's `FLoadMovie()` blank doc. A
normal reload restores the doc at the last scene+frame viewed; a hard
refresh (Cmd/Ctrl+Shift+R or Shift+F5) wipes the cache first.

## Deployment

`vite.config.js` uses a relative `base`, so the built `dist/` works under
any mount point — but the hosted site is more than static assets.

[3dmm.app](https://3dmm.app) deploys on Cloudflare Workers (`wrangler.toml`
→ `worker/index.ts`, assets from `npm run build` → `dist/`). The worker
serves the SPA on `3dmm.app` and `watch.3dmm.app` and backs cloud sharing:

- `POST api.3dmm.app/upload` stores the movie in R2 under a `MMYY-<id>`
  key, verified by Turnstile when `TURNSTILE_SECRET` is set, rate-limited
  per IP (5/day, one upload in flight — `RateLimiter` DO; earlier links
  are kept), and `watch.3dmm.app/<key>` serves the app against it (existence
  checks memoized ~60s via the Cache API).
- Objects expire after 7 days via the bucket's R2 lifecycle rule
  `expire-movies-7d` (configured in Cloudflare, not the repo).

Deploy a checkout with `npx wrangler deploy`, or connect the repo in the
Cloudflare dashboard with `npm run build` as the build command and `dist`
as the output dir. A plain static deploy also works — sharing just won't.

Tests run on every PR and push via `.github/workflows/ci.yml`.

## Monitoring

[Sentry](https://sentry.io) error reporting is built in
but **completely optional** — a checkout with no env vars builds, runs, and
tests identically with all telemetry compiled to no-ops.

| Variable | Used by | Purpose |
| --- | --- | --- |
| `VITE_SENTRY_DSN` | `src/app/sentry.ts` | Runtime error reporting (baked into the bundle — client DSNs are public by design). Sentry → Settings → Projects → *project* → Client Keys. |
| `SENTRY_AUTH_TOKEN` | `vite.config.ts` | Enables sourcemap upload on build (skipped silently without it). Sentry → Settings → Auth Tokens. **Keep secret.** |
| `SENTRY_ORG` / `SENTRY_PROJECT` | `vite.config.ts` | Upload target for the token above. |
| `VITE_SHARE_API` | `src/app/ui/shareEasel.ts` | Upload endpoint for cloud sharing (default `/upload` same-origin; prod `https://api.3dmm.app`). |
| `VITE_SHARE_BASE` | `src/app/ui/shareEasel.ts` | Host shown in generated share links (default `https://watch.3dmm.app`). |
| `VITE_TURNSTILE_SITE_KEY` | `src/app/turnstile.ts` | Turnstile sitekey for the upload bot check (public; unset = no widget). |
| `TURNSTILE_SECRET` | `worker/index.ts` | Worker secret enabling server-side verification of upload tokens (fail-closed; unset = check off). **Keep secret.** |

Local dev: copy `.env.example` → `.env` (gitignored) — the build-time
`SENTRY_*` vars go in `.env.sentry-build-plugin` instead (also gitignored;
the vite plugin reads it natively). CI/deploy builds read them from the
host's env (`GITHUB_`* secrets/vars, Cloudflare env, …).

What's wired once enabled: uncaught errors + `console.error` → Sentry
issues; session replay (10% sessions / 100% with errors); pageload/navigation
tracing; all internal state transitions (playback, tool arming, selections,
view stack) → Sentry breadcrumbs via
`telemetry.track()` in `src/app/telemetry.ts`; production sourcemaps →
readable stack traces (emitted hidden, uploaded, then stripped from `dist/`).

## Project layout

```
src/format/    pure-JS Kauai format ports (chunky, movie, content, kcdc, wav, mids)
src/engine/    scene/actor playback state, content library, sound queue, mat34
src/render/    three.js renderer + canvas textbox layout
src/main.ts    app entry: boot orchestrator — everything else lives in app/
src/app/       state (zustand), res, undo, boot, packs, thumbs, doc, loop,
               opts, sndsrc, turnstile, videoExport, help, i18n
               + edit/ (movie/sound/tbox mutations)
src/app/ui/    the canvas UI — the only UI layer: UiRoot view stack, Element,
               widgets, studio chrome, browsers, easels, bio, tips, theatre,
               share + options easels
worker/        Cloudflare worker — SPA hosting, /upload → R2 sharing,
               RateLimiter DO + Cache API existence memo
tools/         node CLI helpers for inspecting .3mm/.3cn files
test/          vitest suite (unit + headless MoviePlayer integration)
public/        game data files (content libs, thumbnails, UI art)
```

## Credits & references

This project exists thanks to the people who made, released and preserved
3D Movie Maker:

- **The original 3D Movie Maker team at Microsoft** (1995) — the "Kauai"
  engine and its wonderfully weird file formats. The structure comments in
  `src/` reference their source files (`CHUNK.CPP`, `MOVIE.CPP`,
  `SCENE.CPP`, `CODKAUAI.CPP`, `TXT`, etc.).
- **[microsoft/Microsoft-3D-Movie-Maker](https://github.com/microsoft/Microsoft-3D-Movie-Maker)** —
  Microsoft open-sourced the original code under MIT in May 2022. The format
  and playback code here is a port of that source.
- **[foone/3DMMForever](https://github.com/foone/3DMMForever)** — the
  modernized source release and community hub that keeps 3DMM running on
  modern systems.
- **[benstone/3DMMEx](https://github.com/benstone/3DMMEx)** — a source port
  preserving the classic experience with quality-of-life enhancements.
- **BRender** by Argonaut Software — the renderer used by the original game;
  the `mat34` transform conventions here mirror its 4x3 matrix layout.

## License & legal

Code is ISC (see `package.json`). The 3DMM binary content — `.3CN` libraries,
`.3th` thumbnails and UI `.wav` sounds — is **not vendored**: the app streams
it at runtime from the open-sourced
[microsoft/Microsoft-3D-Movie-Maker](https://github.com/microsoft/Microsoft-3D-Movie-Maker)
repo (`assetUrl()` in `src/app/resources.ts` maps `data/*` and `snd/*` to
upstream paths). The textures, cursors and `test/WHERE.3MM` fixture remain
**Microsoft copyrighted game assets from 1995**, kept here for
preservation/interoperability purposes only — they are *not* covered by the
code license. Distribute them at your own discretion; replace them with your
own install's files when in doubt.
