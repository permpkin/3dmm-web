// base './' keeps built asset URLs relative so the SPA works under any
// mount point (e.g. a GitHub Pages project site at /<user>.github.io/<repo>/)
import { createReadStream, readFileSync, statSync, readdirSync } from 'node:fs';
import { resolve, sep } from 'node:path';
const { name: pkgName, version: pkgVersion } = JSON.parse(readFileSync(resolve('package.json'), 'utf8'));
import { visualizer } from 'rollup-plugin-visualizer';
import { sentryVitePlugin } from '@sentry/vite-plugin';

const EXP_DIR = resolve('expansions'); // dev: ?packs=/expansions/<dir> tests local packs
// public/packages/*.vxp|zip|3cn… — bundled addons, listed in the addons panel
// disabled by default. Baked into __BUNDLED_PACKAGES__ at build time.
let bundledPackages: string[] = [];
try { bundledPackages = readdirSync(resolve('public/packages')).filter((f) => !f.startsWith('.')); } catch {}
const MIME = { '.json': 'application/json', '.png': 'image/png', '.cur': 'application/octet-stream' };

// the dev proxy follows a live health flag — `wrangler dev` boots slower than
// vite, so a one-shot probe at startup raced it and the share-path fetches
// fell through to the SPA (returned index.html as "movie bytes"). Keep
// probing; bypass lets requests through only while our worker answers.
// The marker check still means a foreign project's wrangler dev on 8787
// never gets the proxy.
let wranglerOk = false;
const probe = () => fetch('http://localhost:8787/api/health', { signal: AbortSignal.timeout(500) })
  .then(async (r) => { wranglerOk = r.ok && (await r.json() as any).app === '3dmm-share'; })
  .catch(() => { wranglerOk = false; });
await probe();
const probeTimer = setInterval(probe, 2000); probeTimer.unref();
const quiet503 = (proxy: any) => proxy.on('error', (_e: any, _r: any, res: any) => { try { res.writeHead?.(503); res.end?.('share worker offline — is wrangler dev running?'); } catch {} });

export default {
  base: './',
  build: {
    target: 'es2022',
    sourcemap: 'hidden', // maps for Sentry upload — no sourceMappingURL ships
    assetsInlineLimit: 0, // never inline runtime blobs — data/ textures live in public/
    rollupOptions: {
      input: { main: resolve('index.html') },
      output: {
        manualChunks(id) { // split heavy deps into cacheable chunks
          if (!id.includes('node_modules')) return;
          if (id.includes('three')) return 'three';
          if (id.includes('spessasynth')) return 'synth';
          return 'vendor';
        },
      },
    },
  },
  esbuild: { target: 'es2022' },
  define: { __BUNDLED_PACKAGES__: JSON.stringify(bundledPackages) },
  server: { // share worker — proxied only while the health flag says ours is up; otherwise requests fall to vite
    proxy: {
      '/api/movies': { target: 'http://localhost:8787', bypass: (req: any) => wranglerOk ? undefined : req.url, configure: quiet503 },
      '^/\\d{4}-[a-z0-9]{4,16}': { // /<MMYY-id> — fetch() (sec-fetch-mode: cors) gets bytes; navigations get the SPA
        target: 'http://localhost:8787',
        bypass: (req: any) => wranglerOk && req.headers?.['sec-fetch-mode'] === 'cors' ? undefined : req.url,
        configure: quiet503,
      },
    },
  },
  optimizeDeps: { rolldownOptions: { transform: { target: 'es2022' } } }, // dep pre-bundle target — esbuildOptions is deprecated under Rolldown
  plugins: [
  // source-map upload — org/project/token all come from SENTRY_* env vars;
  // skipped entirely when SENTRY_AUTH_TOKEN isn't set (plain OSS builds)
  ...(process.env.SENTRY_AUTH_TOKEN ? [sentryVitePlugin({
    // the upload's release must equal sentry.ts's init release or the maps never apply
    release: { name: `${pkgName}@${pkgVersion}` },
    sourcemaps: { filesToDeleteAfterUpload: ['./dist/**/*.map'] }, // public app — don't ship maps
    errorHandler(err) { if (process.env.CI) throw err; console.warn(`[sentry] ${err.message}`); }, // loud in CI, soft locally
  })] : []),
  // ANALYZE=1 npx vite build -> dist/stats.html treemap (rollup-plugin-visualizer)
  ...(process.env.ANALYZE ? [visualizer({ filename: 'dist/stats.html', template: 'treemap', gzipSize: true })] : []),
  {
    name: 'serve-expansions',
    configureServer(server) {
      server.middlewares.use('/expansions', (req, res, next) => {
        const f = resolve(EXP_DIR, decodeURIComponent((req.url || '').split('?')[0]).replace(/^\/+/, ''));
        if (!f.startsWith(EXP_DIR + sep)) return next(); // stay inside expansions/
        try { if (!statSync(f).isFile()) return next(); } catch { return next(); }
        res.setHeader('Content-Type', MIME[f.slice(f.lastIndexOf('.'))] || 'application/octet-stream');
        createReadStream(f).pipe(res);
      });
    },
  }],
};
