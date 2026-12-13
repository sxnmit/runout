// Runs the server over stdio, for an assistant on the same machine. Stdout
// carries the protocol, so anything for a person goes to stderr.

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.ts";
import { configFromEnv, supabaseDb } from "./supabase.ts";

const config = configFromEnv(process.env);
if ("error" in config) {
  console.error(config.error);
  process.exit(1);
}
await createServer(supabaseDb(config)).connect(new StdioServerTransport());
