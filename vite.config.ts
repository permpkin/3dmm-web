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

// the dev proxy only exists when `npx wrangler dev` is up — probing keeps
// ECONNREFUSED spam out of the console when it isn't
// the health check must answer with our app's marker — another project's
// wrangler dev on 8787 shouldn't get the proxy
const wranglerUp = await fetch('http://localhost:8787/api/health', { signal: AbortSignal.timeout(500) })
  .then((r) => r.ok && r.json().then((b: any) => b.app === '3dmm-share')).catch(() => false);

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
  server: wranglerUp ? { // share worker — uploads via /api/movies, share links resolve their ?dl byte fetches the same way
    proxy: {
      '/api/movies': 'http://localhost:8787',
      '^/\\d{4}-[a-z0-9]{4,16}': { // /<MMYY-id>?dl — the app's byte fetch for a share path
        target: 'http://localhost:8787',
        bypass: (req: any) => req.url?.includes('dl') ? undefined : req.url, // no ?dl -> vite serves the SPA like the worker does
      },
    },
  } : {},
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
