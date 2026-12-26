// Who is signed in on this browser, kept current, for the screens that send a
// Supabase access token to a route (rankings: hide yourself, appeal, a hall's
// rankings desk). Framework-free so node tests run it with a stand-in auth.
//
// It listens to Supabase Auth's own changes (onAuthStateChange): the first
// session, a sign-in or sign-out in this or another tab, a changed user, and
// every refreshed token (supabase-js refreshes the access token before it runs
// out and says so with TOKEN_REFRESHED). It also asks getSession once at the
// start, in case no change is heard; an answer to that ask that comes after a
// change was heard is dropped, because the change is newer.
//
// The state holds the token and the Supabase user id only, never the email.

type Session = { access_token?: string | null; user?: { id?: string | null } | null } | null;

/** The slice of supabase-js's auth this reads. */
export interface AuthWatch {
  getSession(): Promise<{ data: { session: Session } }>;
  onAuthStateChange(callback: (event: string, session: Session) => void): { data: { subscription: { unsubscribe(): void } } };
}

export type SignInState =
  | { kind: "off" } // this build has no Supabase project
  | { kind: "loading" }
  | { kind: "signed-out" }
  | { kind: "in"; token: string; userId: string };

export const OFF: SignInState = Object.freeze({ kind: "off" });
export const LOADING: SignInState = Object.freeze({ kind: "loading" });
export const SIGNED_OUT: SignInState = Object.freeze({ kind: "signed-out" });

/** A session as a state: signed in only with both a token and a user id. */
export function stateOf(session: Session): SignInState {
  const token = session?.access_token;
  const userId = session?.user?.id;
  return typeof token === "string" && token && typeof userId === "string" && userId ? { kind: "in", token, userId } : SIGNED_OUT;
}

const same = (a: SignInState, b: SignInState) =>
  a.kind === b.kind && (a.kind !== "in" || (b.kind === "in" && a.token === b.token && a.userId === b.userId));

/**
 * One person's screen key: changes when someone signs in, out or as someone
 * else, and stays the same when only the token is refreshed, so a screen reads
 * again for a new person but not every hour.
 */
export const signInKey = (s: SignInState): string => (s.kind === "in" ? `in:${s.userId}` : s.kind);

export type SignInSource = {
  subscribe(listener: () => void): () => void;
  get(): SignInState;
  /** The newest token, read at the moment a button sends a call. */
  token(): string | null;
};

/** A store for useSyncExternalStore. It listens only while something is subscribed. */
export function signInSource(auth: AuthWatch | null): SignInSource {
  let state: SignInState = auth ? LOADING : OFF;
  const listeners = new Set<() => void>();
  let stop: (() => void) | null = null;
  let heard = 0;

  const set = (next: SignInState) => {
    if (same(state, next)) return;
    state = next;
    for (const l of [...listeners]) l();
  };

  const start = (watch: AuthWatch) => {
    const { data } = watch.onAuthStateChange((_event, session) => {
      heard++;
      set(stateOf(session));
    });
    let live = true;
    stop = () => {
      live = false;
      data.subscription.unsubscribe();
    };
    const asked = heard;
    watch.getSession().then(
      ({ data: got }) => {
        if (live && heard === asked) set(stateOf(got.session));
      },
      () => {
        // The stored session couldn't be read: signed out, unless a change says otherwise.
        if (live && heard === asked) set(SIGNED_OUT);
      },
    );
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      if (auth && !stop) start(auth);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && stop) {
          stop();
          stop = null;
          // Nothing listened in between, so what was known may be old: read it again next time.
          state = LOADING;
        }
      };
    },
    get: () => state,
    token: () => (state.kind === "in" ? state.token : null),
  };
}
