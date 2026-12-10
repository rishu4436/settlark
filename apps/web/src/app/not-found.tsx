import Link from "next/link";
import { MarketingShell, PageHero } from "@/components/marketing";

export default function NotFound() {
  return (
    <MarketingShell>
      <PageHero kicker="404" title={<>That page is <em>not here</em>.</>} lede="The address does not match a SETTLARK screen.">
        <div className="land-cta">
          <Link href="/" className="btn btn-primary">
            Back home
          </Link>
        </div>
      </PageHero>
    </MarketingShell>
  );
}
