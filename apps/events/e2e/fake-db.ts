import type { BrowserContext } from "@playwright/test";

// The suite is built against a database address nothing listens on (see the
// test:e2e script). Here the database is replaced by an in-memory stand-in that
// follows the same rules as packages/db/supabase/migrations (packages/db/tests/db.test.ts checks the
// real script): key check, a save based on an old revision is refused, private
// data only with the key. Each browser context is a separate device.

export type FakeRegistration = {
  id: string;
  playerId: string;
  name: string;
  contact: string;
  fargoId: string | null;
  fargoRating: number | null;
  skill: number | null;
  status: "confirmed" | "waitlisted" | "withdrawn";
  at: number;
};
export type Row = {
  key: string;
  state: { id: string; updatedAt: number; name?: string; date?: string; entryFee?: number; status?: string };
  priv: unknown;
  rev: number;
  /** Set once the director has opened sign-ups, as the database does with signup_settings. */
  signup?: { open: boolean; cap: number | null; registrations: FakeRegistration[] };
};
export type Db = Map<string, Row>;
export type Options = {
  down?: () => boolean;
  /** Behave like a database where the script has not been re-run since revisions were added. */
  beforeRevisions?: boolean;
};

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
const NO_SUCH_FUNCTION = { code: "PGRST202", message: "Could not find the function" };
const NO_SUCH_COLUMN = { code: "42703", message: "column tournaments.rev does not exist" };

export async function connect(context: BrowserContext, db: Db, opts: Options = {}) {
  await context.route("**/rest/v1/**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    if (opts.down?.()) return route.abort("connectionfailed");
    const url = new URL(request.url());
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify(body) });

    if (url.pathname.endsWith("/rpc/save_tournament")) {
      const body = request.postDataJSON();
      const { p_id, p_key, p_state, p_private } = body;
      const sendsRevision = "p_base_rev" in body;
      if (sendsRevision && opts.beforeRevisions) return json(404, NO_SUCH_FUNCTION);
      const row = db.get(p_id);
      if (row && row.key !== p_key) return json(400, { message: "wrong key" });
      const stale = row && (sendsRevision ? body.p_base_rev !== row.rev : p_state.updatedAt < row.state.updatedAt);
      if (stale) return json(200, opts.beforeRevisions ? null : { status: "stale", rev: row.rev });
      const rev = (row?.rev ?? 0) + 1;
      db.set(p_id, { key: p_key, state: p_state, priv: p_private, rev });
      return json(200, opts.beforeRevisions ? null : { status: "saved", rev });
    }
    if (url.pathname.endsWith("/rpc/load_event")) {
      if (opts.beforeRevisions) return json(404, NO_SUCH_FUNCTION);
      const { p_id, p_key } = request.postDataJSON();
      const row = db.get(p_id);
      return row && row.key === p_key ? json(200, { private: row.priv, state: row.state, rev: row.rev }) : json(400, { message: "wrong key" });
    }
    if (url.pathname.endsWith("/rpc/load_private")) {
      const { p_id, p_key } = request.postDataJSON();
      const row = db.get(p_id);
      return row && row.key === p_key ? json(200, row.priv) : json(400, { message: "wrong key" });
    }
    if (url.pathname.endsWith("/tournaments")) {
      const id = (url.searchParams.get("id") ?? "").replace("eq.", "");
      const wantsRev = url.searchParams.get("select") === "rev";
      if (wantsRev && opts.beforeRevisions) return json(400, NO_SUCH_COLUMN);
      const row = db.get(id);
      const found = row && (wantsRev ? { rev: row.rev } : { state: row.state });
      const wantsObject = (request.headers()["accept"] ?? "").includes("vnd.pgrst.object");
      if (wantsObject) return found ? json(200, found) : json(406, { message: "no rows" });
      return json(200, found ? [found] : []);
    }
    // Player sign-up. Follows the same rules as packages/db/supabase/migrations/0002_signups.sql.
    const rpc = url.pathname.split("/rpc/")[1];
    if (rpc && ["signup_info", "register_player", "set_signup", "load_registrations", "set_registration_status"].includes(rpc)) {
      const body = request.postDataJSON();
      const row = db.get(body.p_event_id ?? body.p_id);
      const directorOnly = rpc !== "signup_info" && rpc !== "register_player";
      if (directorOnly && !(row && row.key === body.p_key)) return json(400, { message: "wrong key" });
      const promote = (s: NonNullable<Row["signup"]>) => {
        for (const e of s.registrations.filter((x) => x.status === "waitlisted").sort((a, b) => a.at - b.at)) {
          if (s.cap != null && s.registrations.filter((x) => x.status === "confirmed").length >= s.cap) break;
          e.status = "confirmed";
        }
      };
      const info = (r: Row) => {
        const s = r.signup;
        if (!s) return null;
        const live = [...s.registrations].sort((a, b) => a.at - b.at);
        return {
          open: s.open,
          cap: s.cap,
          name: r.state.name ?? "",
          date: r.state.date ?? "",
          entryFee: r.state.entryFee ?? 0,
          started: r.state.status !== "setup",
          confirmed: live.filter((e) => e.status === "confirmed").map((e) => e.name),
          waitlisted: live.filter((e) => e.status === "waitlisted").length,
        };
      };
      if (rpc === "signup_info") return json(200, row ? info(row) : null);
      if (rpc === "set_signup") {
        if (!row) return json(400, { message: "wrong key" });
        row.signup = { open: body.p_open, cap: body.p_cap, registrations: row.signup?.registrations ?? [] };
        promote(row.signup);
        return json(200, info(row));
      }
      if (rpc === "load_registrations") {
        const s = row?.signup;
        return json(200, { open: s?.open ?? false, cap: s?.cap ?? null, registrations: s?.registrations ?? [] });
      }
      if (rpc === "set_registration_status") {
        const registration = row?.signup?.registrations.find((e) => e.id === body.p_registration_id);
        if (!row?.signup || !registration) return json(400, { message: "no such registration" });
        registration.status = body.p_status;
        promote(row.signup);
        return json(200, null);
      }
      // register_player
      const s = row?.signup;
      if (!row || !s) return json(400, { message: "sign-ups are not open for this event" });
      if (!s.open) return json(400, { message: "sign-ups are closed" });
      if (row.state.status !== "setup") return json(400, { message: "this tournament has already started" });
      const key = (c: string) => (c.includes("@") ? c.trim().toLowerCase() : c.replace(/\D/g, ""));
      const contact = String(body.p_contact).trim();
      const existing = s.registrations.find((e) => key(e.contact) === key(contact));
      if (existing && existing.status !== "withdrawn") return json(200, { status: existing.status, already: true });
      const status = s.cap == null || s.registrations.filter((e) => e.status === "confirmed").length < s.cap ? "confirmed" : "waitlisted";
      const registration: FakeRegistration = {
        id: crypto.randomUUID(),
        playerId: existing?.playerId ?? crypto.randomUUID(),
        name: body.p_name,
        contact,
        fargoId: body.p_fargo_id,
        fargoRating: body.p_fargo_rating,
        skill: body.p_skill,
        status,
        at: Date.now(),
      };
      s.registrations = [...s.registrations.filter((e) => e !== existing), registration];
      return json(200, { status, already: false });
    }
    return json(404, { message: "not mocked" });
  });
}

