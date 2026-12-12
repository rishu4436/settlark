"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, Search } from "lucide-react";
import { STUDIO_GROUPS, STUDIO_SECTIONS, studioHref } from "@/lib/nav";

export function StudioTools() {
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const groups = STUDIO_GROUPS.map(({ label, items }) => ({
    label,
    items: items.filter((item) => {
      const { label: title, detail } = STUDIO_SECTIONS[item];
      return `${title} ${detail}`.toLowerCase().includes(term);
    }),
  })).filter(({ items }) => items.length > 0);

  return (
    <div className="grid gap-6">
      <label className="relative block w-full max-w-md">
        <span className="sr-only">Find a Studio tool</span>
        <Search aria-hidden size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
        <input className="input !pl-10" type="search" placeholder="Find a Studio tool" value={search} onChange={(event) => setSearch(event.target.value)} />
      </label>
      {groups.length ? (
        <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
          {groups.map(({ label, items }) => (
            <section className="card min-w-0 p-4" key={label}>
              <h2 className="px-2 py-1 font-display text-2xl">{label}</h2>
              <ul className="mt-2 divide-y divide-line">
                {items.map((item) => (
                  <li key={item}>
                    <Link href={studioHref(item)} className="studio-directory-link">
                      <span className="min-w-0">
                        <span className="block font-semibold">{STUDIO_SECTIONS[item].label}</span>
                        <span className="mt-0.5 block text-sm text-muted">{STUDIO_SECTIONS[item].detail}</span>
                      </span>
                      <ArrowUpRight aria-hidden className="shrink-0 text-muted" size={16} />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : <p className="card p-5 text-sm text-muted" role="status">No tools match that search.</p>}
    </div>
  );
}
