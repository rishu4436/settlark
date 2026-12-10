"use client";

import { Check, Copy, Send } from "lucide-react";
import { useState } from "react";

export function ShareRow({ url, text }: { url: string; text: string }) {
  const [copied, setCopied] = useState<"link" | "text" | null>(null);
  function copy(value: string, which: "link" | "text") {
    void navigator.clipboard.writeText(value).then(() => {
      setCopied(which);
      window.setTimeout(() => setCopied(null), 1600);
    });
  }
  const full = `${text} ${url}`;
  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn btn-ghost btn-small" onClick={() => copy(url, "link")}>
        {copied === "link" ? <Check aria-hidden className="h-4 w-4" /> : <Copy aria-hidden className="h-4 w-4" />}
        {copied === "link" ? "Link copied" : "Copy link"}
      </button>
      <a className="btn btn-ghost btn-small" href={`https://x.com/intent/post?text=${encodeURIComponent(full)}`} target="_blank" rel="noreferrer">
        Share on X
      </a>
      <a className="btn btn-ghost btn-small" href={`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">
        <Send aria-hidden className="h-4 w-4" /> Telegram
      </a>
      <button type="button" className="btn btn-ghost btn-small" onClick={() => copy(full, "text")}>
        {copied === "text" ? "Message copied" : "Copy message"}
      </button>
    </div>
  );
}
