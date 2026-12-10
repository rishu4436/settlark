// Brand verification: console errors, 375px overflow, header/sign-in/brand sheet screenshots, and deterministic
// animation frames (Web Animations API, no timing flake). Usage:
//   BRAND_URL=https://settlark.vercel.app BRAND_DIR=out node e2e/brand-verify.mjs
/* global document, window, innerWidth */
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const base = (process.env.BRAND_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const dir = process.env.BRAND_DIR || "brand-out";
const framesDir = `${dir}/frames`;
mkdirSync(framesDir, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const errors = [];
const watch = (page) => {
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/ERR_ABORTED/.test(m.text())) errors.push(`console: ${m.text()}`); });
  page.on("response", (r) => { if (r.status() >= 400 && /favicon|icon|brand|opengraph|apple-icon/.test(r.url())) errors.push(`HTTP ${r.status()} ${r.url()}`); });
};

// 1. Phone width, no horizontal scroll, mark present
const phone = await browser.newContext({ viewport: { width: 375, height: 800 }, deviceScaleFactor: 2 });
const p = await phone.newPage(); watch(p);
let overflow = 0;
for (const route of ["/", "/sign-in", "/how-it-works", "/faq"]) {
  await p.goto(base + route, { waitUntil: "networkidle" });
  const [sw, iw] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  const marks = await p.locator("svg.slm").count();
  if (sw > iw) overflow += 1;
  console.log(sw > iw ? "OVERFLOW" : "ok", "375px", route, `${sw}/${iw}`, `marks=${marks}`);
  if (route === "/") await p.screenshot({ path: `${dir}/mobile-home.png` });
  if (route === "/sign-in") await p.screenshot({ path: `${dir}/mobile-sign-in.png` });
}

// 2. Desktop: header + sign-in
const desk = await browser.newContext({ viewport: { width: 1360, height: 860 }, deviceScaleFactor: 2 });
const d = await desk.newPage(); watch(d);
await d.goto(base + "/", { waitUntil: "networkidle" });
await d.screenshot({ path: `${dir}/home.png` });
await d.locator("header").first().screenshot({ path: `${dir}/header-logo.png` });
await d.goto(base + "/sign-in", { waitUntil: "networkidle" });
await d.screenshot({ path: `${dir}/sign-in.png` });
const meta = await d.evaluate(() => ({
  icons: [...document.querySelectorAll('link[rel~="icon"],link[rel="apple-touch-icon"]')].map((l) => l.getAttribute("href")),
  og: document.querySelector('meta[property="og:image"]')?.getAttribute("content"),
  theme: document.querySelector('meta[name="theme-color"]')?.getAttribute("content"),
}));
console.log("meta", JSON.stringify(meta));
await d.goto(base + "/", { waitUntil: "networkidle" });

// 3. Stage for the brand sheet + animation frames, built from the real component markup and CSS
await d.evaluate(() => {
  const proto = document.querySelector("svg.slm");
  const make = (state, variant = "tile") => { const s = proto.cloneNode(true); s.setAttribute("data-state", state); s.setAttribute("data-variant", variant); s.removeAttribute("style"); s.setAttribute("width", "220"); s.setAttribute("height", "220"); return s; };
  document.body.innerHTML = "";
  document.body.style.cssText = "margin:0;background:#091712;color:#f2fff9;font-family:sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;gap:28px";
  const row = document.createElement("div"); row.id = "stage"; row.style.cssText = "display:flex;gap:56px;align-items:flex-start";
  for (const [state, label] of [["sending", "SENDING"], ["receiving", "RECEIVING"], ["success", "PAID"]]) {
    const cell = document.createElement("div"); cell.style.cssText = "display:grid;justify-items:center;gap:14px";
    cell.append(make(state)); const t = document.createElement("div"); t.textContent = label; t.style.cssText = "letter-spacing:.2em;font-size:15px;color:#8ca99d;font-weight:700"; cell.append(t); row.append(cell);
  }
  document.body.append(row);
});
const stage = d.locator("#stage");
await d.setViewportSize({ width: 960, height: 420 });
const FPS = 25, DUR = 3000, N = (DUR / 1000) * FPS;
for (let i = 0; i < N; i++) {
  const t = (i * 1000) / FPS;
  await d.evaluate((ms) => { for (const a of document.getAnimations()) { a.pause(); a.currentTime = ms; } }, t);
  await d.screenshot({ path: `${framesDir}/f${String(i).padStart(3, "0")}.png` });
}
// Static sheet: idle bare + all app icons side by side
await d.setViewportSize({ width: 1500, height: 340 });
await d.evaluate((b) => {
  document.getAnimations().forEach((a) => a.cancel());
  document.body.innerHTML = ""; document.body.style.cssText = "margin:0;background:#cfd8d3;display:flex;gap:28px;align-items:center;justify-content:center;min-height:100vh;font-family:sans-serif";
  const files = ["settlark-mark.svg", "settlark-icon-dark.svg", "settlark-icon-accent.svg", "settlark-icon-light.svg", "settlark-favicon.svg"];
  for (const f of files) { const wrap = document.createElement("div"); wrap.style.cssText = `padding:16px;border-radius:20px;background:${f === "settlark-mark.svg" ? "#091712" : "transparent"}`; const im = document.createElement("img"); im.src = `${b}/brand/${f}`; im.width = 200; im.height = 200; wrap.append(im); document.body.append(wrap); }
  const sm = document.createElement("div"); sm.style.cssText = "display:flex;gap:10px;align-items:center;background:#fff;padding:12px;border-radius:12px";
  for (const s of [16, 32, 48]) { const im = document.createElement("img"); im.src = `${b}/brand/settlark-favicon.svg`; im.width = s; im.height = s; sm.append(im); }
  document.body.append(sm);
}, base);
await d.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
await d.screenshot({ path: `${dir}/brand-mark.png` });
await browser.close();
console.log(errors.length ? `ERRORS (${errors.length}):\n${errors.join("\n")}` : "no console errors");
process.exit(errors.length || overflow ? 1 : 0);
