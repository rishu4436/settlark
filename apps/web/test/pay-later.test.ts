import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { backHref, PayLaterOption, payLaterHref, validInvoiceToken } from "../src/components/pay-later";

const TOKEN = "c43NROdIcTXsNzYg1SW-OQ";

describe("Pay later (coming soon)", () => {
  it("links to /pay-later with the invoice token so the page can offer Back to invoice", () => {
    const html = renderToStaticMarkup(createElement(PayLaterOption, { invoiceToken: TOKEN }));
    expect(html).toContain(`href="/pay-later?invoice=${TOKEN}"`);
    expect(html).toContain("Pay later");
    expect(html).toContain("Coming soon");
    expect(backHref(TOKEN)).toEqual({ href: `/invoice/${TOKEN}`, label: "Back to invoice" });
  });

  it("is a plain link, never a button or form, so it cannot start a transaction", () => {
    const html = renderToStaticMarkup(createElement(PayLaterOption, { invoiceToken: TOKEN }));
    expect(html).toMatch(/<a [^>]*data-testid="pay-later-link"/);
    expect(html).not.toContain("<button");
    expect(html).not.toContain("<form");
    expect(html).not.toMatch(/onclick/i);
  });

  it("drops unsafe or malformed invoice values instead of reflecting them", () => {
    for (const bad of ["", "short", "javascript:alert(1)", "../admin", "a/b/c", "x".repeat(200), undefined, 5]) {
      expect(validInvoiceToken(bad)).toBeNull();
    }
    expect(payLaterHref("javascript:alert(1)")).toBe("/pay-later");
    expect(backHref("<script>")).toEqual({ href: "/", label: "Back to SETTLARK" });
  });

  it("mentions the planned $500 limit in the payer teaser", () => {
    expect(renderToStaticMarkup(createElement(PayLaterOption, {}))).toContain("Pay up to $500 later");
  });

  it("sits in the payer card below the Pay button and does not use the token API field (which is the tUSD8 address)", () => {
    const src = readFileSync(new URL("../src/components/payer-card.tsx", import.meta.url), "utf8");
    expect(src).toContain("<PayLaterOption invoiceToken={token} />");
    expect(src).not.toContain("<PayLaterOption invoiceToken={data.token}");
  });

  it("the /pay-later page keeps Coming soon and the not-available disclaimer", () => {
    const page = readFileSync(new URL("../src/app/pay-later/page.tsx", import.meta.url), "utf8");
    expect(page).toContain("<ComingSoonBadge");
    expect(page).toContain("Not available yet. Terms, eligibility and availability will be announced.");
    expect(page).toContain("Pay now.");
    expect(page).toContain("Settle later.");
    expect(page).not.toMatch(/<form|type="email"/);
  });
});
