"use client";

import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Clock, Gift, Trophy, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { PageHead } from "./app-shell";
import { SettlarkMark } from "./settlark-mark";
import { Alert, Button, CopyButton, EmptyState, ErrorState, Field, LoadingBlock } from "./ui";
import { api, errorText } from "@/lib/http";
import { MISSION_COPY, MISSION_GROUPS, formatPoints, missionTitle, useLeaderboard, useReferrals, useRewards, type MissionView, type RewardsData } from "@/lib/rewards";
import { shortAddr, useProfile } from "@/lib/wallet-api";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

function Hero({ data }: { data: RewardsData }) {
  const credited = BigInt(data.credited);
  const pending = BigInt(data.pending);
  const { level } = data;
  const floor = BigInt(level.floor);
  const span = level.next === null ? 0n : BigInt(level.next) - floor;
  const pct = level.next === null || span === 0n ? 100 : Number(((credited - floor) * 100n) / span);
  const season = data.season;
  const left = season ? Math.max(0, Math.ceil((new Date(season.endsAt).getTime() - Date.now()) / 86_400_000)) : null;
  return (
    <section className="rw-hero overflow-hidden rounded-[1.25rem] p-5 sm:p-7" aria-labelledby="rw-balance">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="rw-kicker">Your points</p>
          <p id="rw-balance" className="font-display mt-1 text-5xl leading-none sm:text-6xl" data-testid="rw-credited">
            {formatPoints(credited)}
            <span className="ml-2 text-lg font-semibold text-[var(--brand-mint)]">SLP</span>
          </p>
          <p className="mt-3 text-sm" data-testid="rw-pending">
            {pending > 0n ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[rgba(84,232,174,0.14)] px-3 py-1">
                <Clock aria-hidden className="h-3.5 w-3.5" /> +{formatPoints(pending)} pending review, not counted yet
              </span>
            ) : (
              <span className="rw-dim">Nothing pending</span>
            )}
          </p>
        </div>
        <SettlarkMark size={52} state={pending > 0n ? "receiving" : "idle"} iterations={2} />
      </div>
      <div className="mt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
          <span className="font-semibold">{level.name}</span>
          <span className="rw-dim">{level.next === null || level.toNext === null ? "Top published level" : `${formatPoints(level.toNext)} to ${level.nextName ?? "next level"}`}</span>
        </div>
        <div className="rw-bar mt-2" role="progressbar" aria-label="Progress to next level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.max(0, pct))}>
          <span style={{ width: `${Math.min(100, Math.max(2, pct))}%` }} />
        </div>
      </div>
      {season ? (
        <p className="rw-dim mt-5 text-xs" data-testid="rw-season">
          {season.name} season · {day(season.startsAt)} to {day(season.endsAt)}
          {left !== null ? ` · ${left} days left` : ""} · {season.ledger === "aevum" ? "Aevum testnet" : "Sandbox"}
        </p>
      ) : null}
    </section>
  );
}

function MissionRow({ mission }: { mission: MissionView }) {
  const copy = MISSION_COPY[mission.key];
  const done = mission.state === "done";
  const pending = mission.state === "pending";
  return (
    <li className="flex items-center gap-3 py-3" data-testid={`mission-${mission.key}`} data-state={mission.state}>
      <span className={`grid h-9 w-9 flex-none place-content-center rounded-full border ${done ? "border-emerald bg-emerald text-on-emerald" : pending ? "border-amber text-amber" : "border-line text-muted"}`}>
        {done ? <Check aria-hidden className="h-4 w-4" /> : pending ? <Clock aria-hidden className="h-4 w-4" /> : <span aria-hidden className="h-2 w-2 rounded-full bg-current opacity-50" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{missionTitle(mission.key)}</span>
        <span className="block text-sm text-muted">{copy?.body ?? ""}</span>
        {!mission.live ? <span className="mt-0.5 block text-xs text-muted">Rule published. Awarding for this one is not switched on yet.</span> : null}
      </span>
      <span className="text-right">
        <span className="num block text-lg">+{formatPoints(mission.points)}</span>
        <span className="block text-xs text-muted">{done ? "Done" : pending ? "Pending review" : mission.once ? "Once" : mission.maxAwards ? `Up to ${mission.maxAwards}` : "Repeats"}</span>
      </span>
    </li>
  );
}

function Missions({ data }: { data: RewardsData }) {
  const done = data.missions.filter((m) => m.state === "done").length;
  const live = data.missions.filter((m) => m.live);
  return (
    <section className="card p-4 sm:p-5" aria-labelledby="rw-missions">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="rw-missions" className="font-display text-2xl">Missions</h2>
        <span className="text-sm text-muted">{done} of {live.length} live missions done</span>
      </div>
      {MISSION_GROUPS.map((group) => {
        const items = data.missions.filter((m) => MISSION_COPY[m.key]?.group === group.key);
        if (items.length === 0) return null;
        return (
          <div key={group.key} className="mt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">{group.title}</h3>
            <ul className="divide-y divide-line">
              {[...items].sort((a, b) => Number(b.live) - Number(a.live)).map((m) => (
                <MissionRow key={m.key} mission={m} />
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

function Invite() {
  const query = useReferrals();
  const data = query.data;
  return (
    <section className="card grid gap-3 p-4 sm:p-5" aria-labelledby="rw-invite">
      <h2 id="rw-invite" className="font-display flex items-center gap-2 text-2xl">
        <Users aria-hidden className="h-5 w-5 text-emerald" /> Invite
      </h2>
      {query.isLoading ? <LoadingBlock label="Loading your invite link" /> : query.isError ? <p className="text-sm text-danger">{errorText(query.error)}</p> : (
        <>
          <p className="text-sm text-muted">Anyone who signs in with your link gets a welcome bonus. One level only, no chains.</p>
          {data?.url ? (
            <div className="grid gap-2">
              <p className="break-all rounded-xl border border-line px-3 py-2 font-mono text-xs" data-testid="rw-invite-url">{data.url}</p>
              <div><CopyButton value={data.url} label="Copy invite link" /></div>
            </div>
          ) : <p className="text-sm text-muted">No invite code on this account yet.</p>}
          <p className="text-sm text-muted">Joined from your link: <b className="text-ink">{data?.counts.captured ?? 0}</b> · Verified: <b className="text-ink">{data?.counts.verified ?? 0}</b></p>
        </>
      )}
    </section>
  );
}

function Leaderboard({ data }: { data: RewardsData }) {
  const queryClient = useQueryClient();
  const profile = useProfile();
  const board = useLeaderboard();
  const [alias, setAlias] = useState("");
  const [optIn, setOptIn] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (touched) return;
    setAlias(data.alias ?? (profile.data?.handle ? profile.data.handle : profile.data ? `wallet-${profile.data.address.slice(2, 6).toLowerCase()}` : ""));
    setOptIn(data.alias ? data.optIn : true);
  }, [data.alias, data.optIn, profile.data, touched]);
  async function save() {
    setSaving(true);
    setError(null);
    try {
      await api("/api/v1/rewards/opt-in", { method: "POST", body: JSON.stringify({ alias: alias.trim(), optIn }) });
      await Promise.all([queryClient.invalidateQueries({ queryKey: ["rewards"] }), queryClient.invalidateQueries({ queryKey: ["leaderboard"] })]);
      setTouched(false);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setSaving(false);
    }
  }
  const rows = board.data?.board ?? [];
  return (
    <section className="card grid gap-4 p-4 sm:p-5" aria-labelledby="rw-board">
      <h2 id="rw-board" className="font-display flex items-center gap-2 text-2xl">
        <Trophy aria-hidden className="h-5 w-5 text-emerald" /> Leaderboard
      </h2>
      {data.optIn && data.rank ? <p className="text-sm" data-testid="rw-rank">You are <b>#{data.rank}</b> as <b>{data.alias}</b>.</p> : null}
      {board.isLoading ? <LoadingBlock label="Loading the board" /> : board.isError ? <p className="text-sm text-danger">{errorText(board.error)}</p> : rows.length === 0 ? (
        <EmptyState title="Nobody is on the board yet" body="Credited points from opted-in people show up here. Pending points do not count." />
      ) : (
        <ol className="divide-y divide-line" data-testid="rw-board-list">
          {rows.slice(0, 10).map((row) => (
            <li key={`${row.rank}-${row.alias}`} className={`flex items-center gap-3 py-2 ${data.optIn && data.alias === row.alias ? "font-semibold text-emerald" : ""}`}>
              <span className="num w-7 text-muted">{row.rank}</span>
              <span className="min-w-0 flex-1 truncate">{row.alias}</span>
              <span className="num">{formatPoints(row.points)}</span>
            </li>
          ))}
        </ol>
      )}
      <form className="grid gap-3 border-t border-line pt-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <Field label="Public alias" hint="The only name shown on the board. Never your wallet or @username unless you type it.">
          <input className="input" required maxLength={24} value={alias} onChange={(event) => { setTouched(true); setAlias(event.target.value); }} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={optIn} onChange={(event) => { setTouched(true); setOptIn(event.target.checked); }} />
          Show me on the leaderboard
        </label>
        {error ? <Alert>{error}</Alert> : null}
        <div><Button type="submit" loading={saving} loadingLabel="Saving alias" disabled={saving || !alias.trim()}>Save</Button></div>
      </form>
    </section>
  );
}

function History({ data }: { data: RewardsData }) {
  return (
    <section className="card p-4 sm:p-5" aria-labelledby="rw-history">
      <h2 id="rw-history" className="font-display text-2xl">History</h2>
      {data.ledger.length === 0 ? (
        <div className="mt-3"><EmptyState title="No points yet" body="Rows appear here only after SETTLARK records them. Connect a wallet and get paid to see your first one." /></div>
      ) : (
        <ul className="mt-2 divide-y divide-line" data-testid="rw-history-list">
          {data.ledger.map((row) => (
            <li key={row.id} className="flex items-center gap-3 py-3">
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{missionTitle(row.mission)}</span>
                <span className="block text-xs text-muted">
                  {new Date(row.createdAt).toLocaleString()}
                  {row.season ? ` · ${row.season}` : ""}
                  {row.reason ? ` · ${row.reason}` : ""}
                </span>
              </span>
              <span className="text-right">
                <span className="num block text-lg">+{formatPoints(row.points)}</span>
                <span className={`block text-xs ${row.status === "credited" ? "text-emerald" : "text-amber"}`}>{row.status === "credited" ? "Credited" : row.status === "pending" ? "Pending review" : row.status}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function RewardsPage() {
  const query = useRewards();
  const profile = useProfile();
  if (query.isLoading) return <LoadingBlock label="Loading your rewards" />;
  if (query.isError || !query.data) return <ErrorState message={errorText(query.error)} onRetry={() => void query.refetch()} />;
  const data = query.data;
  return (
    <>
      <PageHead title="Rewards" sub={`Earn SLP points for real activity. Signed in as ${profile.data?.handle ? `@${profile.data.handle}` : shortAddr(profile.data?.address ?? null)}.`} actions={<Link href="/rewards-program" className="btn btn-ghost btn-small"><Gift aria-hidden className="h-4 w-4" /> How it works</Link>} />
      <div className="grid gap-5">
        <Hero data={data} />
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <div className="grid gap-5">
            <Missions data={data} />
            <History data={data} />
          </div>
          <div className="grid gap-5">
            <Invite />
            <Leaderboard data={data} />
          </div>
        </div>
        <p className="text-xs text-muted">{data.disclaimer} Rules {data.ruleVersion}. Pending points are held for a quick review and are not on the leaderboard.</p>
      </div>
    </>
  );
}

/** Small header chip: credited points, with a dot when something is pending. Links to /app/rewards. */
export function PointsChip() {
  const query = useRewards();
  const data = query.data;
  if (!data) return <Link href="/app/rewards" className="rw-chip" aria-label="Rewards">SLP</Link>;
  const pending = BigInt(data.pending);
  return (
    <Link href="/app/rewards" className="rw-chip" aria-label={`Rewards: ${formatPoints(data.credited)} points${pending > 0n ? `, ${formatPoints(pending)} pending` : ""}`} data-testid="points-chip">
      <SettlarkMark size={16} state="idle" variant="bare" />
      <span className="num">{formatPoints(data.credited)}</span>
      <span className="text-xs opacity-80">SLP</span>
      {pending > 0n ? <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-amber" /> : null}
    </Link>
  );
}
