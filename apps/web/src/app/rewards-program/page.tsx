import type { Metadata } from "next";
import { LEVELS, MISSION_RULES, type MissionKey } from "@settlark/core";
import { FactCard, MarketingShell, OpenAppBand, PageHero, Section } from "@/components/marketing";

export const metadata: Metadata = {
  title: "Rewards",
  description: "SLP are non-transferable application points for using SETTLARK. They are not a token, a prize or a yield.",
};

const LIVE: readonly Exclude<MissionKey, "campaign_code">[] = [
  "secure_wallet",
  "verified_account",
  "first_issued_invoice",
  "first_received_payment",
  "first_checkout_sale",
  "first_payout",
  "welcome_referred",
];

const TITLES: Record<string, string> = {
  secure_wallet: "Connect a wallet",
  verified_account: "Verify your email",
  complete_onboarding: "Finish setup",
  first_issued_invoice: "Send your first invoice",
  first_received_payment: "Get your first payment",
  first_checkout_sale: "Make your first checkout sale",
  first_payout: "Settle your first payout",
  configure_agent_policy: "Set an agent spending policy",
  first_autonomous_workflow: "Run a workflow on its own",
  connect_merchant_api: "Connect the merchant API",
  invite_verified: "Invite someone who joins",
  activate_referred: "Your invitee gets paid",
  refer_retained: "Your invitee sticks around",
  weekly_usage: "Weekly activity",
  welcome_referred: "Welcome bonus",
};

function limit(rule: (typeof MISSION_RULES)[keyof typeof MISSION_RULES]): string {
  return rule.once ? "Once" : rule.maxAwards ? `Up to ${rule.maxAwards}` : "Repeats";
}

export default function RewardsProgramPage() {
  const rules = Object.values(MISSION_RULES);
  const live = rules.filter((rule) => (LIVE as readonly string[]).includes(rule.key));
  const later = rules.filter((rule) => !(LIVE as readonly string[]).includes(rule.key));
  return (
    <MarketingShell>
      <PageHero
        kicker="Rewards"
        title={<>Points for <em>getting started</em>.</>}
        lede="SLP are non-transferable application points. They are not a token, not a prize and not a yield. Testnet activity does not create a cash entitlement."
        aside={
          <FactCard
            title="SLP points"
            rows={[
              ["Transferable", "No"],
              ["Cash value", "None"],
              ["Season", "Genesis"],
              ["Counted after", "5 confirmations"],
            ]}
            note="Your balance, level and leaderboard rank live in the app."
          />
        }
      />

      <Section id="missions" kicker="Missions" title="Earning today." lede="These missions award points in the app right now.">
        <div className="mk-table-wrap">
          <table className="mk-table">
            <caption className="sr-only">Missions that award points today</caption>
            <thead>
              <tr>
                <th scope="col">Mission</th>
                <th scope="col">Limit</th>
                <th scope="col" className="mk-num">Points</th>
              </tr>
            </thead>
            <tbody>
              {live.map((rule) => (
                <tr key={rule.key}>
                  <td>{TITLES[rule.key] ?? rule.key.replaceAll("_", " ")}</td>
                  <td>{limit(rule)}</td>
                  <td className="mk-num">+{rule.points.toString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mk-note-line">Published rules not switched on yet: {later.map((rule) => (TITLES[rule.key] ?? rule.key).toLowerCase()).join(", ")}.</p>
      </Section>

      <Section id="levels" kicker="Levels" title="Six levels." lede="Your level follows your lifetime points.">
        <div className="mk-table-wrap">
          <table className="mk-table">
            <caption className="sr-only">Levels from the published rules</caption>
            <thead>
              <tr>
                <th scope="col">Level</th>
                <th scope="col" className="mk-num">Lifetime points</th>
              </tr>
            </thead>
            <tbody>
              {LEVELS.map((level) => (
                <tr key={level.name}>
                  <td>{level.name}</td>
                  <td className="mk-num">{level.min.toLocaleString("en-US")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <OpenAppBand title="See your points" body="Open the app to see your balance, level and invite link." />
    </MarketingShell>
  );
}
