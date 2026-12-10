"use client";

import { useEffect, useRef, useState } from "react";
import { Identicon } from "./identity";
import { SettlarkMark, type MarkState } from "./settlark-mark";

const PAYER = "0xab8483f64d9c6d1ecf9b849ae677dd3315835cb2";
const PAYEE = "0x5b38da6a701c568545dcfcb03fcb875f56beddc4";
const AMOUNT = 500;

const BEATS = [
  {
    title: "A bill is sent",
    body: "@larkstudio invoices @alex_dev for 500 tUSD8. The money is still in the payer’s wallet.",
  },
  {
    title: "The payer signs",
    body: "One approval. 500 tUSD8 leaves @alex_dev and starts across Aevum.",
  },
  {
    title: "It is on the way",
    body: "The exact amount is in flight. SETTLARK never holds it.",
  },
  {
    title: "It arrives",
    body: "@larkstudio’s wallet now shows 500 tUSD8. Both sides keep the receipt.",
  },
] as const;

function markFor(travel: number): MarkState {
  if (travel <= 0.04) return "idle";
  if (travel < 0.5) return "sending";
  if (travel < 0.96) return "receiving";
  return "success";
}

export function PaymentStory() {
  const sectionRef = useRef<HTMLElement>(null);
  const [progress, setProgress] = useState(0);
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => setReduced(media.matches);
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    if (reduced) return;
    let frame = 0;
    const measure = () => {
      const node = sectionRef.current;
      if (!node) return;
      const span = node.offsetHeight - window.innerHeight;
      const scrolled = -node.getBoundingClientRect().top;
      const next = span <= 0 ? 1 : Math.min(1, Math.max(0, scrolled / span));
      setProgress(next);
    };
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [reduced]);

  const travel = reduced ? 1 : Math.min(1, Math.max(0, (progress - 0.08) / 0.78));
  const arrived = Math.round(travel * AMOUNT * 100) / 100;
  const beat = reduced ? BEATS.length - 1 : Math.min(BEATS.length - 1, Math.floor(progress * BEATS.length));
  const active = BEATS[beat]!;

  return (
    <section ref={sectionRef} className={reduced ? "story is-static" : "story"} aria-labelledby="story-title">
      <div className="story-pin">
        <div className="story-copy">
          <p className="land-kicker">Scroll the payment</p>
          <h2 id="story-title">{active.title}</h2>
          <p className="land-lede">{active.body}</p>
          <ol className="story-beats">
            {BEATS.map((item, index) => (
              <li key={item.title} data-on={index <= beat ? "true" : "false"}>
                <span>{index + 1}</span>
                {item.title}
              </li>
            ))}
          </ol>
        </div>
        <div className="story-stage">
          <SettlarkMark state={markFor(travel)} size={76} label={travel >= 0.96 ? "Payment received" : travel > 0.04 ? "Payment moving" : "Invoice ready"} />
          <div className="story-wallets">
            <article>
              <Identicon address={PAYER} size={42} />
              <strong>@alex_dev</strong>
              <em>{(AMOUNT - arrived).toFixed(2)} tUSD8</em>
              <small>Paying</small>
            </article>
            <div className="story-rail" aria-hidden>
              <span className="story-trail" style={{ width: `${travel * 100}%` }} />
              <span className="story-coin" style={{ left: `calc(${travel * 100}% - 1.6rem)` }}>500</span>
            </div>
            <article data-received={travel > 0.96 ? "true" : "false"}>
              <Identicon address={PAYEE} size={42} />
              <strong>@larkstudio</strong>
              <em>{arrived.toFixed(2)} tUSD8</em>
              <small>{travel > 0.96 ? "Received" : "Waiting"}</small>
            </article>
          </div>
          <p className="story-note">An example of one payment. Nothing on this page moves real tUSD8.</p>
        </div>
      </div>
    </section>
  );
}
