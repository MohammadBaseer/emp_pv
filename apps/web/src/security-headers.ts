// Headers every page of the web app carries (SEC-17, SEC-21). These rules stop other sites from framing the app,
// change its base address, or submit its forms elsewhere. The one form that leaves is the GitHub setup, which posts
// the new app's description to github.com.
const BASE_POLICY = "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self' https://github.com";

/**
 * The policy of a page (proxy.ts): the base rules, and only scripts that carry this request's nonce, or that such a
 * script loads, may run. `dev` adds eval, which React needs for debugging and never in production. Workers (PDF text)
 * come from this site.
 */
export const pagePolicy = (nonce: string, dev = false) =>
  `${BASE_POLICY}; script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}; worker-src 'self' blob:`;

export const securityHeaders = [
  { key: "Content-Security-Policy", value: BASE_POLICY },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), geolocation=(), payment=()" },
  // Browsers ignore this over plain http, so it only takes effect where the site really uses https.
  { key: "Strict-Transport-Security", value: "max-age=15552000" },
];
