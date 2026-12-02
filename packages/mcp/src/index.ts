#!/usr/bin/env -S npx tsx
// stdio entry. Logs go to stderr only; stdout carries the MCP protocol.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, DEFAULT_API_URL } from "./server.js";

const apiUrl = process.env.ASPIRE_API_URL ?? DEFAULT_API_URL;
const server = createServer({ apiUrl });
await server.connect(new StdioServerTransport());
console.error(`aspire-mcp: connected (API ${apiUrl}; hedge is simulated at Phoenix mainnet prices)`);
