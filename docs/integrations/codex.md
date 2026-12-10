# Codex + SETTLARK MCP

Status: **implemented** (config documented). Handshake with a real Codex CLI is **untested** in this workspace.

```toml
[mcp_servers.settlark]
url = "https://settlark.vercel.app/api/mcp"
bearer_token_env_var = "SETTLARK_MCP_TOKEN"
```

Set `SETTLARK_MCP_TOKEN` in the environment. Do not put the bearer in git or argv.

Verify locally after install: `codex --version` and `codex mcp --help`. Hosted MCP never signs; Codex cannot pay unless a local signer is added separately.
