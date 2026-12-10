import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SettlarkMark, type MarkState } from "../src/components/settlark-mark";

describe("SettlarkMark", () => {
  it.each(["idle", "sending", "receiving", "success"] as MarkState[])("renders the %s state with both arrowheads", (state) => {
    const html = renderToStaticMarkup(createElement(SettlarkMark, { state }));
    expect(html).toContain(`data-state="${state}"`);
    expect(html).toContain("slm-head-r");
    expect(html).toContain("slm-head-l");
  });
  it("is decorative unless labelled", () => {
    expect(renderToStaticMarkup(createElement(SettlarkMark, {}))).toContain('aria-hidden="true"');
    const labelled = renderToStaticMarkup(createElement(SettlarkMark, { label: "Payment complete" }));
    expect(labelled).toContain('role="img"');
    expect(labelled).toContain('aria-label="Payment complete"');
  });
  it("runs the pulse in opposite directions for sending and receiving", () => {
    const send = renderToStaticMarkup(createElement(SettlarkMark, { state: "sending" }));
    const recv = renderToStaticMarkup(createElement(SettlarkMark, { state: "receiving" }));
    expect(send).toContain('d="M20 87');
    expect(recv).toContain('d="M100 33');
  });
});

import { Loader } from "../src/components/settlark-mark";

describe("Loader", () => {
  it("renders a status with the loading state and an accessible label", () => {
    const html = renderToStaticMarkup(createElement(Loader, { label: "Loading invoices" }));
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-label="Loading invoices"');
    expect(html).toContain('data-state="loading"');
  });
  it("supports directional waits", () => {
    expect(renderToStaticMarkup(createElement(Loader, { state: "sending" }))).toContain('data-state="sending"');
    expect(renderToStaticMarkup(createElement(Loader, { variant: "page" }))).toContain("sll-page");
  });
});
