#!/usr/bin/env node
// MCP server over stdio. Configure with environment variables; see README.
import { register } from "tsx/esm/api";

register();
await import("../mcp/server.ts");
