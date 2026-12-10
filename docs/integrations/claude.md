# Claude Code + SETTLARK MCP

Status: **implemented** (command documented). Handshake with a real Claude Code CLI is **untested** in this workspace. Claude.ai consumer MCP is **not claimed**.

```bash
claude mcp add --transport http settlark https://settlark.vercel.app/api/mcp
```

Supply the bearer through the client’s supported env/header mechanism, not as a CLI secret argument.

Local stdio alternative: `pnpm --filter @settlark/mcp start` with mapped org env. Hosted execute returns `SIGNER_REQUIRED`.
