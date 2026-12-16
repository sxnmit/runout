// A throwaway Postgres cluster for the race tests, which need real parallel
// connections (PGlite is one connection). Off unless RUNOUT_PG_BIN names a
// Postgres 16 bin folder (initdb, pg_ctl, psql), for example
// /usr/lib/postgresql/16/bin; CI's races job sets it. The cluster lives in the
// system's temp folder, listens on a Unix socket only, trusts local
// connections, and is removed by stop(). It takes up to 400 connections: the
// sign-up races open 50 server connections each, and a store's connections
// close only when idle for 20 seconds.

import { execFileSync } from "node:child_process";
import { chmodSync, chownSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MIGRATION } from "./local.ts";

export type Cluster = {
  bin: string;
  /** The socket folder: the host for psql and for the driver. */
  dir: string;
  port: number;
  /** Runs a script as the cluster's superuser, stopping at the first error. */
  psqlFile(database: string, sql: string): void;
  /** Makes `name` as a copy of `template`. */
  createDatabase(name: string, template?: string): void;
  stop(): void;
};

/** Runs a program as the cluster's owner: Postgres refuses to run as root. */
function asClusterOwner(program: string, args: string[]) {
  const root = process.getuid?.() === 0;
  return execFileSync(root ? "runuser" : program, root ? ["-u", "nobody", "--", program, ...args] : args, { stdio: "pipe" });
}

/**
 * The Supabase stand-in freshDatabase in local.ts makes (roles, realtime
 * publication, default grants, auth schema), then every migration, then `extra`.
 */
export const supabaseLike = (extra = "") => `
  create role anon nologin;
  create role authenticated nologin;
  create publication supabase_realtime;
  alter default privileges in schema public grant all on tables to anon, authenticated;
  alter default privileges in schema public grant all on functions to anon, authenticated;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  grant usage on schema auth to anon, authenticated;
  ${MIGRATION}
  ${extra}
`;

export function startCluster(bin: string): Cluster {
  const dir = mkdtempSync(join(tmpdir(), "runout-races-"));
  if (process.getuid?.() === 0) chownSync(dir, 65534, 65534);
  chmodSync(dir, 0o777);
  const port = 50000 + Math.floor(Math.random() * 10000);
  asClusterOwner(`${bin}/initdb`, ["-D", join(dir, "data"), "-U", "postgres", "-A", "trust"]);
  asClusterOwner(`${bin}/pg_ctl`, ["-D", join(dir, "data"), "-o", `-c listen_addresses='' -k ${dir} -p ${port} -c max_connections=400`, "-l", join(dir, "log"), "-w", "start"]);
  const psql = (database: string, args: string[]) =>
    execFileSync(`${bin}/psql`, ["-X", "-q", "-h", dir, "-p", String(port), "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", ...args], { stdio: "pipe" });
  return {
    bin,
    dir,
    port,
    psqlFile(database, sql) {
      const file = join(dir, `script-${Date.now()}-${Math.random()}.sql`);
      writeFileSync(file, sql);
      psql(database, ["-f", file]);
    },
    createDatabase(name, template) {
      psql("postgres", ["-c", template ? `create database ${name} template ${template}` : `create database ${name}`]);
    },
    stop() {
      try {
        asClusterOwner(`${bin}/pg_ctl`, ["-D", join(dir, "data"), "-m", "immediate", "-w", "stop"]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}
