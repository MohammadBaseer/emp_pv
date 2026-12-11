// Headers every page of the web app carries (SEC-17, SEC-21). A full script policy (SEC-17 asks for nonces) needs a
// per-request nonce and is not set yet: Next.js writes inline scripts. These rules stop other sites from framing the
// app, change its base address, or submit its forms elsewhere. The one form that leaves is the GitHub setup, which
// posts the new app's description to github.com.
export const securityHeaders = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self' https://github.com" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), geolocation=(), payment=()" },
  // Browsers ignore this over plain http, so it only takes effect where the site really uses https.
  { key: "Strict-Transport-Security", value: "max-age=15552000" },
];
