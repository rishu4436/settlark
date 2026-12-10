// Render brand SVGs to PNG with headless Chrome (no extra deps).
// Usage: node tools/brand/render-png.mjs <svgDir> <outDir>
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [svgDir = "brand-out", outDir = svgDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const chrome = process.env.CHROME ?? "google-chrome";
const jobs = [
  ["settlark-mark.svg", "settlark-mark.png", 1024, 1024],
  ["settlark-mark-mono.svg", "settlark-mark-mono.png", 1024, 1024],
  ["settlark-icon-dark.svg", "settlark-icon-dark.png", 1024, 1024],
  ["settlark-icon-accent.svg", "settlark-icon-accent.png", 1024, 1024],
  ["settlark-icon-light.svg", "settlark-icon-light.png", 1024, 1024],
  ["settlark-favicon.svg", "favicon-16.png", 16, 16],
  ["settlark-favicon.svg", "favicon-32.png", 32, 32],
  ["settlark-favicon.svg", "favicon-48.png", 48, 48],
  ["settlark-favicon.svg", "favicon-192.png", 192, 192],
  ["settlark-favicon.svg", "favicon-512.png", 512, 512],
  ["settlark-icon-dark.svg", "apple-touch-icon.png", 180, 180, "#132820"],
  ["settlark-og.svg", "settlark-og.png", 1200, 630],
  ["settlark-lockup.svg", "settlark-lockup.png", 1360, 480],
  ["settlark-lockup-light.svg", "settlark-lockup-light.png", 1360, 480],
];
const tmp = mkdtempSync(join(tmpdir(), "brand-"));
for (const [src, dst, w, h, bg] of jobs) {
  const svg = readFileSync(join(svgDir, src), "utf8");
  const html = `<!doctype html><meta charset=utf-8><style>html,body{margin:0;background:${bg ?? "transparent"}}img{display:block;width:${w}px;height:${h}px}</style><img src="data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}">`;
  const page = join(tmp, "p.html");
  writeFileSync(page, html);
  const args = ["--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--default-background-color=00000000", `--window-size=${w},${h}`, `--screenshot=${join(outDir, dst)}`, `file://${page}`];
  execFileSync(chrome, args, { stdio: "ignore" });
  console.log("png", dst);
}
