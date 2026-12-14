// Cloudflare Turnstile — managed (interaction-only) bot check on share uploads. The sitekey is
// public by design (it ships in the bundle anyway); enforcement activates
// server-side only when the worker has TURNSTILE_SECRET set. With no sitekey
// configured the client stays a no-op so dev/self-hosted builds are unaffected.

/** Public widget sitekey — build-time override via VITE_TURNSTILE_SITE_KEY. */
export const TURNSTILE_SITE_KEY: string = import.meta.env.VITE_TURNSTILE_SITE_KEY || '';

declare global { interface Window { turnstile?: any; } }

let _promise: Promise<any> | null = null;

/** Load the Turnstile api.js once — resolves to the `turnstile` global. */
const loadApi = () => {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!_promise) {
    _promise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.async = true;
      s.onload = () => resolve(window.turnstile);
      s.onerror = () => { _promise = null; reject(new Error('turnstile script failed to load')); };
      document.head.appendChild(s);
    });
  }
  return _promise;
};

/** Run one Turnstile verification — returns the token for the upload's
 *  cf-turnstile-response header, or null when no sitekey is configured
 *  (verification disabled). Throws if the check itself fails.
 *  The sitekey is in Managed mode, so the widget renders 'interaction-only'
 *  (no `size: 'invisible'` — that's only valid for Invisible sitekeys) in a
 *  visible host: it stays hidden unless Cloudflare needs a click. The widget
 *  is removed by id before its host leaves the DOM, once, after it settles. */
export const turnstileToken = async (action: string): Promise<string | null> => {
  if (!TURNSTILE_SITE_KEY) return null;
  const turnstile = await loadApi();
  return new Promise((resolve, reject) => {
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:2147483647';
    document.body.appendChild(host);
    let id: string | undefined;
    let settled = false;
    const cleanup = () => {
      if (id !== undefined) turnstile.remove(id);
      id = undefined;
      host.remove();
    };
    // callbacks fire from inside Turnstile's own handlers — tear down on the next tick
    const settle = (fn: (v?: any) => void) => (v?: any) => {
      if (settled) return;
      settled = true;
      setTimeout(cleanup, 0);
      fn(v);
    };
    try {
      id = turnstile.render(host, {
        sitekey: TURNSTILE_SITE_KEY,
        action,
        appearance: 'interaction-only',
        callback: settle(resolve),
        'error-callback': settle(() => reject(new Error('turnstile verification failed'))),
        'expired-callback': settle(() => reject(new Error('turnstile verification expired'))),
        'timeout-callback': settle(() => reject(new Error('turnstile challenge timed out'))),
      });
    } catch (e) { // bad params throw synchronously — no widget id to remove
      settled = true;
      host.remove();
      reject(e);
    }
  });
};
