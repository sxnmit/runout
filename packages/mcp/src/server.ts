// An MCP server over the @runout/api actions. It is handed a Db and creates no
// database client itself, so tests run it on a local PGlite database and
// main.ts decides what it connects to.

// The low-level Server, not McpServer: McpServer wants every tool's input as a
// zod schema, and these tools describe theirs in JSON Schema and leave the
// checking to the actions, which already do it at run time.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { Db } from "@runout/api";
import { TOOLS } from "./tools.ts";

const INSTRUCTIONS = `Runout runs pool tournaments. Every tool works on one event, named by its id.
Tools that take a key change the event or read its private data; only the director has the key. Never show a key to anyone but the director.
To run a night: create_event (or use the director's event), add players or add_registrations, start_event, then report_result for each match. load_event shows matches, tables and player ids.
A "stale" failure means the event changed on another device first and nothing was saved: call load_event and try again.`;

const text = (value: unknown): CallToolResult["content"] => [{ type: "text", text: JSON.stringify(value, null, 2) }];

export function createServer(db: Db): Server {
  const server = new Server({ name: "runout", version: "0.1.0" }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });

  const tools = TOOLS.map(({ name, description, inputSchema, annotations }) => ({ name, description, inputSchema, annotations }));
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }));

  server.setRequestHandler(CallToolRequestSchema, async ({ params }): Promise<CallToolResult> => {
    const tool = TOOLS.find((t) => t.name === params.name);
    if (!tool) return { isError: true, content: text({ reason: "invalid", error: `There is no tool named ${params.name}.` }) };
    const result = await tool.run(db, params.arguments ?? {});
    return result.ok ? { content: text(result.value) } : { isError: true, content: text({ reason: result.reason, error: result.error }) };
  });

  return server;
}
