import * as Sentry from '@sentry/browser';
import { name, version } from '../../package.json';
// Sentry init — imported first by main.ts so boot-time failures are captured
// too. No-ops entirely when VITE_SENTRY_DSN isn't set.
// manual snapshot mode — automatic canvas capture would snapshot #ui at its
// fixed 640x480 backing res, but Sentry's replayer never upscales a snapshot
// beyond its bitmap size. replayMirror feeds a display-res copy via
// replayCanvas.snapshot() instead; every other canvas stays empty in replays.
export const replayCanvas = Sentry.replayCanvasIntegration({ enableManualSnapshot: true });

/** Stable opaque installation id for Sentry's user counts — random, no
 *  account/device/personal data. localStorage merely makes it stable; blocked
 *  storage degrades to a per-load id. */
const opaqueUserId = () => {
  const fresh = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    let id = localStorage.getItem('mmsuid');
    if (!id) { id = fresh(); localStorage.setItem('mmsuid', id); }
    return id;
  } catch { return fresh(); }
};

if (import.meta.env.VITE_SENTRY_DSN) {
  Sentry.init({
    dsn: import.meta.env.VITE_SENTRY_DSN,
    release: `${name}@${version}`,
    environment: import.meta.env.MODE, // 'development' | 'production'
    integrations: [
      Sentry.browserTracingIntegration(),
      Sentry.replayIntegration(),
      // the whole UI is canvas — without this replays show a blank page;
      // note canvas pixels are never masked (Sentry can't scrub them)
      replayCanvas,
      Sentry.captureConsoleIntegration({ levels: ['error'] }), // console.error -> Sentry event
      // no floating DOM button — the canvas UI's "report a problem" link opens
      // the dialog via telemetry.report(); the sync variant bundles the modal
      // so it never lazy-loads Sentry's CDN at click time
      Sentry.feedbackSyncIntegration({ autoInject: false, colorScheme: 'system' }),
    ],
    // THREE console.errors once per context-name attempt on devices that can't
    // create a context — createRenderer's own WebGLUnavailableError covers it.
    // NetworkError: browsers surface dropped asset/media fetches as uncatchable
    // global errors — user-side network issues, nothing actionable
    ignoreErrors: [
      'THREE.WebGLRenderer: A WebGL context could not be created',
      'NetworkError: A network error occurred.',
    ],
    tracesSampleRate: 1.0,
    // no trace propagation — the app only talks to third-party hosts
    replaysSessionSampleRate: 0.1,
    replaysOnErrorSampleRate: 1.0,
  });
  Sentry.setUser({ id: opaqueUserId() });
}
