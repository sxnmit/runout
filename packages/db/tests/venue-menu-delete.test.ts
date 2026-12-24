// POS3, 0222_venue_menu.sql: a venue with menu and order rows can still be
// deleted by its owner the old way (0005's venues_delete policy, a plain
// `delete from venue.venues` through authenticated), and every menu item,
// order line and quantity change goes with it. Found in review of PR 359:
// venue.order_line_changes pointed at venue.order_lines with no cascade, so
// once any line's quantity had changed the delete failed on that key.
// Also checked: a staff member's account going away clears who, keeps the
// rows; another venue's rows stay; and 0222 run again over a database whose
// change log key had no cascade (the earlier head) puts the cascade on.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase } from "../src/local.ts";

const MENU_SCRIPT = readFileSync(new URL("../supabase/migrations/0222_venue_menu.sql", import.meta.url), "utf8");

const ANN = "00000000-0000-4000-8000-00000000000a"; // owner of the hall
const CAL = "00000000-0000-4000-8000-00000000000c"; // staff at the hall
const EVE = "00000000-0000-4000-8000-00000000000e"; // owner of Elsewhere
const HALL = "10000000-0000-4000-8000-000000000001";
const OTHER = "10000000-0000-4000-8000-000000000002";
const COLA = "13000000-0000-4000-8000-000000000001";
const THEIRS = "13000000-0000-4000-8000-000000000009";

const SEED = `
  insert into auth.users (id) values ('${ANN}'), ('${CAL}'), ('${EVE}');
  insert into venue.venues (id, name, timezone, peak_days, peak_start_hour, peak_end_hour) values
    ('${HALL}', 'Shy Lounge', 'America/Toronto', '{}', null, null), ('${OTHER}', 'Elsewhere', 'America/Toronto', '{}', null, null);
  insert into venue.staff (venue_id, user_id, role) values ('${HALL}', '${ANN}', 'owner'), ('${HALL}', '${CAL}', 'staff'), ('${OTHER}', '${EVE}', 'owner');
  insert into venue.menu_items (id, venue_id, name, price_cents) values ('${COLA}', '${HALL}', 'Cola', 300), ('${THEIRS}', '${OTHER}', 'Their cola', 250);
`;

const json = <T>(r: unknown) => (typeof r === "string" ? JSON.parse(r) : r) as T;

/** Runs `sql` as the server's login, in its own transaction. */
const server = (db: PGlite, sql: string, params: unknown[]) =>
  db.transaction(async (tx) => {
    await tx.query("set local role runout_server");
    return (await tx.query<{ r: unknown }>(sql, params)).rows[0].r;
  });

/** A tab at `venue` opened by `user` with two colas: one raised to 3, the other voided. */
async function tabWithChanges(db: PGlite, venue: string, user: string, item: string) {
  const tabId = json<{ tabId: string }>(await server(db, "select public.server_floor_tab_open($1::uuid, $2::uuid, 'Bob') as r", [venue, user])).tabId;
  const add = async () =>
    json<{ line: { lineId: string } }>(await server(db, "select public.server_tab_line_add($1::uuid, $2::uuid, $3::uuid, $4::uuid, 1) as r", [venue, user, tabId, item])).line.lineId;
  const raised = await add();
  const voided = await add();
  await server(db, "select public.server_tab_line_change($1::uuid, $2::uuid, $3::uuid, $4::uuid, 3) as r", [venue, user, tabId, raised]);
  await server(db, "select public.server_tab_line_remove($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'Spilled') as r", [venue, user, tabId, voided]);
}

async function seeded() {
  const db = await freshDatabase();
  await db.exec(SEED);
  await tabWithChanges(db, HALL, CAL, COLA);
  await tabWithChanges(db, OTHER, EVE, THEIRS);
  return db;
}

/** The owner deletes the venue through the app's role, the old way; the number of rows deleted. */
const ownerDeletes = (db: PGlite, owner: string, venue: string) =>
  db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [owner]);
    await tx.query("set local role authenticated");
    return (await tx.query("delete from venue.venues where id = $1", [venue])).affectedRows ?? 0;
  });

async function counts(db: PGlite, venue: string) {
  const { rows } = await db.query<{ items: number; lines: number; changes: number }>(
    `select (select count(*) from venue.menu_items where venue_id = $1)::int as items,
            (select count(*) from venue.order_lines where venue_id = $1)::int as lines,
            (select count(*) from venue.order_line_changes where venue_id = $1)::int as changes`,
    [venue],
  );
  return rows[0];
}

test("the owner deletes a venue the old way after a void and a quantity change: every menu, line and change row goes with it, another venue's stay", async () => {
  const db = await seeded();
  assert.deepEqual(await counts(db, HALL), { items: 1, lines: 2, changes: 1 }, "the hall has an item, two lines and a change before");
  assert.equal(await ownerDeletes(db, ANN, HALL), 1, "the venue is deleted");
  assert.deepEqual(await counts(db, HALL), { items: 0, lines: 0, changes: 0 }, "nothing of the hall's menu or orders is left");
  assert.deepEqual(await counts(db, OTHER), { items: 1, lines: 2, changes: 1 }, "Elsewhere's rows are untouched");
  await db.close();
});

test("a staff member's account going away keeps their lines and changes, with who cleared", async () => {
  const db = await seeded();
  await db.exec(`delete from auth.users where id = '${CAL}'`);
  const { rows } = await db.query<{ lines: number; changes: number }>(
    `select (select count(*) from venue.order_lines where venue_id = $1 and added_by is null)::int as lines,
            (select count(*) from venue.order_line_changes where venue_id = $1 and changed_by is null)::int as changes`,
    [HALL],
  );
  assert.deepEqual(rows[0], { lines: 2, changes: 1 });
  await db.close();
});

test("0222 run again over a change log key with no cascade (the earlier head) puts the cascade on, and the delete then works", async () => {
  const db = await seeded();
  await db.exec(`
    alter table venue.order_line_changes drop constraint order_line_changes_line_at_venue;
    alter table venue.order_line_changes add constraint order_line_changes_line_at_venue
      foreign key (line_id, venue_id) references venue.order_lines (id, venue_id);
  `);
  await assert.rejects(ownerDeletes(db, ANN, HALL), /order_line_changes_line_at_venue/, "the earlier key blocks the delete");
  await db.exec(MENU_SCRIPT);
  await db.exec(MENU_SCRIPT);
  const { rows } = await db.query<{ n: number }>(
    `select count(*)::int as n from pg_catalog.pg_constraint
      where conrelid = 'venue.order_line_changes'::regclass and conname = 'order_line_changes_line_at_venue' and confdeltype = 'c'`,
  );
  assert.deepEqual(rows, [{ n: 1 }], "one key, with cascade");
  assert.deepEqual(await counts(db, HALL), { items: 1, lines: 2, changes: 1 }, "running 0222 again kept every row");
  assert.equal(await ownerDeletes(db, ANN, HALL), 1);
  assert.deepEqual(await counts(db, HALL), { items: 0, lines: 0, changes: 0 });
  await db.close();
});
