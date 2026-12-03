// Cloudflare Turnstile — invisible bot check on share uploads. The sitekey is
// public by design (it ships in the bundle anyway); enforcement activates
// server-side only when the worker has TURNSTILE_SECRET set. With no sitekey
// configured the client stays a no-op so dev/self-hosted builds are unaffected.

/** Public widget sitekey — build-time override via VITE_TURNSTILE_SITE_KEY. */
export const TURNSTILE_SITE_KEY = (import.meta as any).env?.VITE_TURNSTILE_SITE_KEY || '';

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

/** Run one invisible Turnstile verification — returns the token for the
 *  upload's cf-turnstile-response header, or null when no sitekey is
 *  configured (verification disabled). Throws if the check itself fails. */
export const turnstileToken = async (action: string): Promise<string | null> => {
  if (!TURNSTILE_SITE_KEY) return null;
  const turnstile = await loadApi();
  return new Promise((resolve, reject) => {
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;bottom:0;right:0;z-index:-1;opacity:0;pointer-events:none';
    document.body.appendChild(host);
    const done = (fn) => (v) => { host.remove(); fn(v); };
    turnstile.render(host, {
      sitekey: TURNSTILE_SITE_KEY,
      action,
      size: 'invisible',
      callback: done(resolve),
      'error-callback': done(() => reject(new Error('turnstile verification failed'))),
      'expired-callback': done(() => reject(new Error('turnstile verification expired'))),
    });
  });
};
