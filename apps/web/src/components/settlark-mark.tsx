import { useId } from "react";

/**
 * SETTLARK arrow-S mark. Two angular bands form an S; each open end is an arrowhead:
 * top-right points right (money going out), bottom-left points left (money coming in).
 *
 * state:
 *  - idle       static
 *  - sending    a light pulse runs bottom-left → top-right and the right arrowhead pushes out
 *  - receiving  the reverse: pulse runs top-right → bottom-left and the left arrowhead pulls in
 *  - loading    neutral, continuous: a light pulse sweeps both directions and both arrowheads breathe
 *  - success    one pop, both heads flash, then rest
 * Pure SVG + CSS (see globals.css, `.slm-*`). prefers-reduced-motion turns every animation off; the
 * state is still readable from a static highlight on the active arrowhead.
 */
export type MarkState = "idle" | "sending" | "receiving" | "loading" | "success";

const TOP = "M88 19 L106 33 L88 47 V40 H67 L42 65 L26 49 L49 26 H88 Z";
const BOTTOM = "M32 101 L14 87 L32 73 V80 H53 L78 55 L94 71 L71 94 H32 Z";
const LINK = "M42 65 L53 54 L78 55 L67 66 Z";
const HEAD_RIGHT = "M87.6 19 L106 33 L87.6 47 Z";
const HEAD_LEFT = "M32.4 101 L14 87 L32.4 73 Z";
// Centre line of the S, bottom-left → top-right (used for the travelling pulse, clipped to the shape).
const FLOW = "M20 87 L62 87 L86 63 L34 57 L58 33 L100 33";
const FLOW_BACK = "M100 33 L58 33 L34 57 L86 63 L62 87 L20 87";

export function SettlarkMark({
  state = "idle",
  size = 32,
  variant = "tile",
  label,
  className = "",
  iterations,
}: {
  state?: MarkState;
  size?: number;
  /** tile: obsidian app-icon tile (works on any background). bare: mint mark only. */
  variant?: "tile" | "bare";
  /** Accessible name. Omit for decorative use next to text. */
  label?: string;
  className?: string;
  /** Limit the repeat count of sending/receiving (default: loop). */
  iterations?: number;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const clip = `slm-clip-${uid}`;
  const tile = variant === "tile";
  const flow = state === "receiving" ? FLOW_BACK : FLOW;
  return (
    <svg
      viewBox="0 0 120 120"
      width={size}
      height={size}
      className={`slm ${className}`.trim()}
      data-state={state}
      data-variant={variant}
      style={iterations ? ({ "--slm-n": iterations } as React.CSSProperties) : undefined}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      <defs>
        <clipPath id={clip}>
          <path d={TOP} />
          <path d={BOTTOM} />
          <path d={LINK} />
        </clipPath>
      </defs>
      {tile ? <rect className="slm-tile" width="120" height="120" rx="25" /> : null}
      <g className="slm-body" transform={tile ? "translate(60 60) scale(.8) translate(-60 -60)" : undefined}>
        <path className="slm-band" d={TOP} />
        <path className="slm-band" d={BOTTOM} />
        <path className="slm-link" d={LINK} />
        <g clipPath={`url(#${clip})`}>
          <path className="slm-pulse" d={flow} pathLength={100} />
        </g>
        <path className="slm-head slm-head-r" d={HEAD_RIGHT} />
        <path className="slm-head slm-head-l" d={HEAD_LEFT} />
      </g>
    </svg>
  );
}

/**
 * The one loading indicator of the app: the animated arrow-S mark plus an optional label.
 *  - inline: small, sits in buttons/status lines next to text
 *  - page:   large, centred, for full-page and route loads
 * Always role="status" (aria-live polite) with aria-label = label.
 * state lets a directional wait show sending (e.g. paying) or receiving (e.g. waiting for payment).
 */
export function Loader({
  size,
  label = "Loading",
  variant = "inline",
  state = "loading",
  showLabel,
  className = "",
}: {
  size?: number;
  label?: string;
  variant?: "inline" | "page";
  state?: Extract<MarkState, "loading" | "sending" | "receiving" | "success">;
  /** Show the label as visible text (default: visible for page, sr-only for inline unless provided). */
  showLabel?: boolean;
  className?: string;
}) {
  const px = size ?? (variant === "page" ? 72 : 18);
  const visible = showLabel ?? variant === "page";
  return (
    <span
      role="status"
      aria-live="polite"
      aria-label={label}
      data-testid="loader"
      className={`${variant === "page" ? "sll-page" : "sll"} ${className}`.trim()}
    >
      <SettlarkMark size={px} state={state} />
      <span className={visible ? "sll-text" : "sr-only"} aria-hidden="true">{label}</span>
    </span>
  );
}
