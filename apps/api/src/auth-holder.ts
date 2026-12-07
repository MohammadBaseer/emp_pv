// The auth instance can change while the server runs: "Sign in with Google" appears or goes away when a super admin
// enters or removes the Google app on the admin page. Everything else holds `auth`, which always answers with the
// current instance, so nothing has to be restarted.
import type { Auth } from "./auth.js";

export interface AuthHolder {
  /** Looks and behaves like the current auth instance. */
  auth: Auth;
  /** Builds a new instance from the app's current settings. Called once at start and after the Google app changes. */
  refresh(): Promise<void>;
}

export function createAuthHolder<Google>(make: (google: Google | undefined) => Auth, lookup: () => Promise<Google | undefined>): AuthHolder {
  let current: Auth = make(undefined);
  const auth = new Proxy({} as Auth, {
    get: (_target, key) => Reflect.get(current, key),
    has: (_target, key) => Reflect.has(current, key),
  });
  return {
    auth,
    async refresh() {
      current = make(await lookup());
    },
  };
}
