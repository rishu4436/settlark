import Link from "next/link";
import { SiteFrame } from "@/components/site-frame";

export default function NotFound() {
  return (
    <SiteFrame>
      <article className="mx-auto max-w-xl px-4 py-20">
        <h1 className="font-display text-5xl">That page is not here</h1>
        <p className="mt-3 text-muted">The address does not match a SETTLARK screen.</p>
        <Link href="/" className="btn btn-primary mt-6">
          Back home
        </Link>
      </article>
    </SiteFrame>
  );
}
