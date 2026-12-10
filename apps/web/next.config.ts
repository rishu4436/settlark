import { createRequire } from "node:module";
import path from "node:path";
import type { NextConfig } from "next";

const require = createRequire(import.meta.url);
// Resolve through the declared wagmi dependency: strict pnpm installs need not hoist @wagmi/core.
const wagmiRequire = createRequire(require.resolve("wagmi/package.json"));
const injectedConnector = path.join(path.dirname(wagmiRequire.resolve("@wagmi/core/package.json")), "dist/esm/connectors/injected.js");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-DNS-Prefetch-Control", value: "on" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self'",
      "connect-src 'self' https://rpc-test.qday.info https://explorer-test.qday.info http://127.0.0.1:8545 http://127.0.0.1:8555 http://localhost:8545",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Monorepo: trace workspace files from the repo root and ship the SQL migrations with the API routes,
  // because databaseReady() applies pending migrations on first request.
  outputFileTracingRoot: path.resolve(process.cwd(), "../.."),
  outputFileTracingIncludes: { "/api/**": ["../../packages/db/migrations/**/*"] },
  transpilePackages: ["@settlark/core", "@settlark/chain", "@settlark/agent", "@settlark/db"],
  webpack: (config) => {
    config.resolve.alias["settlark-injected-connector"] = injectedConnector;
    // Workspace packages use NodeNext-style ".js" specifiers for TypeScript sources.
    config.resolve.extensionAlias = { ...(config.resolve.extensionAlias ?? {}), ".js": [".ts", ".tsx", ".js"] };
    return config;
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
