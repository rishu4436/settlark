import type { Metadata } from "next";
import Link from "next/link";
import { LEVELS, MISSION_RULES } from "@settlark/core";
import { SiteFrame } from "@/components/site-frame";

export const metadata: Metadata = { title: "Rewards" };

export default function RewardsProgramPage() {
  return (
    <SiteFrame>
      <article className="mx-auto max-w-page px-4 py-14">
        <h1 className="font-display text-5xl">Rewards program</h1>
        <p className="mt-4 max-w-2xl text-lg text-muted">SLP are non-transferable application points. They are not a token, not a prize, and not a yield claim. Testnet activity does not create a cash entitlement.</p>
        <h2 className="font-display mt-10 text-3xl">Published levels</h2>
        <table className="mt-4 w-full border-collapse text-left text-sm">
          <caption className="sr-only">Point levels from the published rules</caption>
          <thead>
            <tr className="border-b border-line">
              <th className="py-2 font-medium" scope="col">Level</th>
              <th className="py-2 font-medium" scope="col">Lifetime points</th>
            </tr>
          </thead>
          <tbody>
            {LEVELS.map((level) => (
              <tr key={level.name} className="border-b border-line">
                <td className="py-2">{level.name}</td>
                <td className="num py-2">{level.min.toString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <h2 className="font-display mt-10 text-3xl">Published missions</h2>
        <table className="mt-4 w-full border-collapse text-left text-sm">
          <caption className="sr-only">Mission points from the published rules</caption>
          <thead>
            <tr className="border-b border-line">
              <th className="py-2 font-medium" scope="col">Mission</th>
              <th className="py-2 font-medium" scope="col">Points</th>
              <th className="py-2 font-medium" scope="col">Limit</th>
            </tr>
          </thead>
          <tbody>
            {Object.values(MISSION_RULES).map((rule) => (
              <tr key={rule.key} className="border-b border-line">
                <td className="py-2">{rule.key.replaceAll("_", " ")}</td>
                <td className="num py-2">{rule.points.toString()}</td>
                <td className="py-2 text-muted">{rule.once ? "Once" : rule.maxAwards ? `Up to ${rule.maxAwards}` : "Repeatable"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-6 max-w-2xl text-sm text-muted">Your ledger, level, and opt-in alias are loaded from the API after you sign in. This table is the rule schedule, not your balance.</p>
        <Link href="/studio/rewards" className="btn btn-primary mt-6">
          Open your ledger
        </Link>
      </article>
    </SiteFrame>
  );
}
