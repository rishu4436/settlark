# Grok / xAI + SETTLARK MCP

Status: **implemented** for hosted HTTP MCP. This Grok Build session is **not** wired to `https://settlark.vercel.app/api/mcp`. grok.com consumer MCP is **not claimed**.

Use:

- URL: `https://settlark.vercel.app/api/mcp`
- Header: `Authorization: Bearer $SETTLARK_MCP_TOKEN`

If xAI remote MCP fields differ, keep a local bridge: list tools over HTTP, map to function calls, never put the bearer or agent key in the prompt. Hosted MCP does not sign.
