import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("crypto card coming soon", () => {
  it("the public page keeps Coming soon and does not issue a card", () => {
    const page = readFileSync(new URL("../src/app/crypto-card/page.tsx", import.meta.url), "utf8");
    expect(page).toMatch(/Coming soon/);
    expect(page).toMatch(/Not issued yet/);
    expect(page).toMatch(/data-testid="crypto-card-disclaimer"/);
    expect(page).not.toMatch(/visa|mastercard|card number is live/i);
  });
});
