"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, errorText } from "@/lib/http";
import { formatWhen } from "@/lib/money";
import { useApiQuery, useMe } from "@/lib/queries";
import { Alert, Button, CopyButton, EmptyState, ErrorState, Field, LoadingBlock, QueryState } from "@/components/ui";

function SignedOut() {
  return <EmptyState title="Sign in required" body="This section uses your session." action={<Link href="/sign-in" className="btn btn-primary">Sign in</Link>} />;
}

export function RewardsSection() {
  const me = useMe();
  const query = useApiQuery<Rewards>(["rewards"], "/api/v1/rewards", Boolean(me.data?.user));
  const [alias, setAlias] = useState("");
  const [optIn, setOptIn] = useState(true);
  const [error, setError] = useState<string | null>(null);
  if (me.isLoading) return <LoadingBlock />;
  if (!me.data?.user) return <SignedOut />;
  const level = query.data?.level;
  return (
    <div className="grid gap-4">
      <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()}>
        {query.data ? (
          <section className="card p-4">
            <p className="text-sm">{query.data.disclaimer}</p>
            <p className="font-display mt-4 text-4xl">{level?.name ?? "Level"}</p>
            <p className="num mt-1 text-sm text-muted">Lifetime {query.data.lifetime} · next {level?.next == null ? "top published level" : String(level.next)}</p>
            <p className="mt-2 text-xs text-muted">Rule {query.data.ruleVersion}. Points are not a token, prize, or yield.</p>
          </section>
        ) : null}
      </QueryState>
      {query.data?.ledger?.length === 0 ? <EmptyState title="No ledger rows" body="Missions appear here only after the API credits them." /> : null}
      {query.data && query.data.ledger.length > 0 ? (
        <table className="w-full text-left text-sm">
          <caption className="sr-only">Points ledger</caption>
          <thead>
            <tr className="border-b border-line">
              <th className="py-2" scope="col">Mission</th>
              <th className="py-2" scope="col">Points</th>
              <th className="py-2" scope="col">Status</th>
              <th className="py-2" scope="col">When</th>
            </tr>
          </thead>
          <tbody>
            {query.data.ledger.map((row) => (
              <tr key={row.id} className="border-b border-line">
                <td className="py-2">{row.mission}</td>
                <td className="num py-2">{row.points}</td>
                <td className="py-2">{row.status}{row.reason ? ` · ${row.reason}` : ""}</td>
                <td className="py-2">{formatWhen(row.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <form className="card grid gap-3 p-4" onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        void api("/api/v1/rewards/opt-in", { method: "POST", body: JSON.stringify({ alias, optIn }) })
          .then(() => void query.refetch())
          .catch((reason) => setError(errorText(reason)));
      }}>
        <h2 className="font-display text-2xl">Leaderboard alias</h2>
        <Field label="Alias" hint="Required by the API even if you opt out. It is the only public name.">
          <input className="input" required maxLength={24} value={alias} onChange={(event) => setAlias(event.target.value)} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={optIn} onChange={(event) => setOptIn(event.target.checked)} />
          Show this alias on the leaderboard
        </label>
        {error ? <Alert>{error}</Alert> : null}
        <Button type="submit">Save opt-in</Button>
      </form>
    </div>
  );
}

type Rewards = {
  ruleVersion: string;
  disclaimer: string;
  lifetime: string;
  level: { name: string; current?: unknown; next?: unknown };
  ledger: { id: string; mission: string; points: string; status: string; reason: string; createdAt: string }[];
};

export function InviteSection() {
  const me = useMe();
  const query = useApiQuery<{ code: string | null; url: string | null; counts: { captured: number; verified: number }; singleLevel: boolean }>(["referrals"], "/api/v1/referrals", Boolean(me.data?.user));
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  if (me.isLoading) return <LoadingBlock />;
  if (!me.data?.user) return <SignedOut />;
  const url = query.data?.url;
  return (
    <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()}>
      <div className="grid gap-4">
        <section className="card p-4">
          <h2 className="font-display text-3xl">{query.data?.code ?? "No code yet"}</h2>
          <p className="mt-2 break-all text-sm">{url ?? "The API did not return a link."}</p>
          {url ? <div className="mt-3"><CopyButton value={url} label="Copy link" /></div> : null}
          <p className="mt-3 text-sm text-muted">Captured {query.data?.counts.captured ?? 0}. Verified {query.data?.counts.verified ?? 0}. Single level {query.data?.singleLevel ? "yes" : "no"}. Private emails of referred accounts are not shown.</p>
          {url ? <ShareLinks url={url} /> : null}
        </section>
        <form className="card grid gap-3 p-4" onSubmit={(event) => {
          event.preventDefault();
          setError(null);
          void api("/api/v1/referrals/attribute", { method: "POST", body: JSON.stringify({ code }) })
            .then(() => setNote("Saved on this browser for the next new account. It does not attach to an account that already exists."))
            .catch((reason) => setError(errorText(reason)));
        }}>
          <Field label="Attribute a code" hint="Stores a signed cookie. It does not email anyone.">
            <input className="input" value={code} onChange={(event) => setCode(event.target.value)} required />
          </Field>
          {note ? <p className="text-sm">{note}</p> : null}
          {error ? <Alert>{error}</Alert> : null}
          <Button type="submit">Save code</Button>
        </form>
      </div>
    </QueryState>
  );
}

function ShareLinks({ url }: { url: string }) {
  const text = "SETTLARK on Aevum testnet. No cash value.";
  const links = [
    ["WhatsApp", `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`],
    ["Telegram", `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`],
    ["X", `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`],
    ["Email", `mailto:?subject=${encodeURIComponent("SETTLARK")}&body=${encodeURIComponent(`${text}\n${url}`)}`],
  ] as const;
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {links.map(([label, href]) => (
        <a key={label} className="btn btn-ghost btn-small" href={href} {...(label === "Email" ? {} : { target: "_blank", rel: "noreferrer" })}>
          {label}
        </a>
      ))}
    </div>
  );
}

export function LeaderboardsSection() {
  const query = useApiQuery<{ board: { alias: string; points: string }[]; disclaimer: string }>(["leaderboard"], "/api/v1/leaderboard");
  return (
    <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} isEmpty={Boolean(query.data) && query.data?.board.length === 0} empty={<EmptyState title="No public aliases" body="The board lists opt-in aliases only. Points have no cash value." />}>
      <p className="text-sm text-muted">{query.data?.disclaimer}</p>
      <table className="mt-4 w-full text-left text-sm">
        <caption className="sr-only">Leaderboard</caption>
        <thead>
          <tr className="border-b border-line"><th className="py-2" scope="col">Alias</th><th className="py-2" scope="col">Points</th></tr>
        </thead>
        <tbody>
          {query.data?.board.map((row) => (
            <tr key={row.alias} className="border-b border-line"><td className="py-2">{row.alias}</td><td className="num py-2">{row.points}</td></tr>
          ))}
        </tbody>
      </table>
    </QueryState>
  );
}

export function PartnersSection() {
  const me = useMe();
  const query = useApiQuery<{ partners: { id: string; orgName: string; status: string; termsVersion: string }[]; schedule?: string; example?: string }>(["partners"], "/api/v1/partners", Boolean(me.data?.user));
  const [orgName, setOrgName] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (me.isLoading) return <LoadingBlock />;
  if (!me.data?.user) return <SignedOut />;
  return (
    <div className="grid gap-4">
      <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} isEmpty={Boolean(query.data) && query.data?.partners.length === 0} empty={<EmptyState title="No partner record" body="An application stays pending. Commission figures from the API are illustrative." />}>
        <ul className="grid gap-2">
          {query.data?.partners.map((partner) => (
            <li key={partner.id} className="card p-4 text-sm">{partner.orgName} · {partner.status} · {partner.termsVersion}</li>
          ))}
        </ul>
      </QueryState>
      {query.data?.schedule ? <p className="text-sm">{query.data.schedule}</p> : null}
      {query.data?.example ? <p className="text-sm text-muted">API illustrative example, not a payout: {query.data.example} base units on a 20,000 base-unit fee in year one.</p> : null}
      <form className="card grid gap-3 p-4" onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        void api<{ disclaimer: string }>("/api/v1/partners", { method: "POST", body: JSON.stringify({ orgName }) })
          .then((body) => {
            setNote(body.disclaimer);
            void query.refetch();
          })
          .catch((reason) => setError(errorText(reason)));
      }}>
        <Field label="Organization name"><input className="input" required value={orgName} onChange={(event) => setOrgName(event.target.value)} /></Field>
        {note ? <p className="text-sm">{note}</p> : null}
        {error ? <Alert>{error}</Alert> : null}
        <Button type="submit">Apply</Button>
      </form>
    </div>
  );
}

export function DevelopersSection() {
  const me = useMe();
  const query = useApiQuery<{ keys: { id: string; name: string; prefix: string; scopes: string; revokedAt: string | null; lastUsedAt: string | null }[] }>(["keys"], "/api/v1/keys", Boolean(me.data?.user));
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState("read");
  const [token, setToken] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (me.isLoading) return <LoadingBlock />;
  if (!me.data?.user) return <SignedOut />;
  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted">Keys are shown once. This screen never invents a token.</p>
      <form className="card grid gap-3 p-4" onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        void api<{ token: string; warning: string }>("/api/v1/keys", { method: "POST", body: JSON.stringify({ name, scopes }) })
          .then((body) => {
            setToken(body.token);
            setWarning(body.warning);
            void query.refetch();
          })
          .catch((reason) => setError(errorText(reason)));
      }}>
        <Field label="Name"><input className="input" required value={name} onChange={(event) => setName(event.target.value)} /></Field>
        <Field label="Scopes"><input className="input" value={scopes} onChange={(event) => setScopes(event.target.value)} /></Field>
        {error ? <Alert>{error}</Alert> : null}
        <Button type="submit">Create key</Button>
      </form>
      {token ? (
        <section className="card p-4">
          <p className="text-sm">{warning}</p>
          <p className="mt-2 break-all text-sm">{token}</p>
          <CopyButton value={token} label="Copy token" />
        </section>
      ) : null}
      <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} isEmpty={Boolean(query.data) && query.data?.keys.length === 0} empty={<EmptyState title="No keys" body="Create one to see a prefix. The full token is not stored in the list." />}>
        <ul className="grid gap-2">
          {query.data?.keys.map((key) => (
            <li key={key.id} className="card flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
              <span>{key.name} · {key.prefix} · {key.scopes} · {key.revokedAt ? "revoked" : "active"}</span>
              <Button variant="danger" small disabled={Boolean(key.revokedAt)} onClick={() => void api(`/api/v1/keys/${key.id}/revoke`, { method: "POST" }).then(() => void query.refetch()).catch((reason) => setError(errorText(reason)))}>Revoke</Button>
            </li>
          ))}
        </ul>
      </QueryState>
      <Link href="/developers" className="text-sm text-teal">Quickstart</Link>
    </div>
  );
}

export function ConnectionsSection() {
  const me = useMe();
  const query = useApiQuery<{ webhooks: { id: string; url: string; events: string; active: boolean }[] }>(["webhooks"], "/api/v1/webhooks", Boolean(me.data?.user));
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState("payment.confirmed");
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (me.isLoading) return <LoadingBlock />;
  if (!me.data?.user) return <SignedOut />;
  return (
    <div className="grid gap-4">
      <form className="card grid gap-3 p-4" onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        void api<{ secret: string; warning: string }>("/api/v1/webhooks", { method: "POST", body: JSON.stringify({ url, events }) })
          .then((body) => {
            setSecret(`${body.warning} ${body.secret}`);
            void query.refetch();
          })
          .catch((reason) => setError(errorText(reason)));
      }}>
        <Field label="HTTPS URL"><input className="input" required type="url" value={url} onChange={(event) => setUrl(event.target.value)} /></Field>
        <Field label="Events" hint="Comma-separated text stored as one string."><input className="input" value={events} onChange={(event) => setEvents(event.target.value)} /></Field>
        {error ? <Alert>{error}</Alert> : null}
        <Button type="submit">Add endpoint</Button>
      </form>
      {secret ? <p className="break-all text-sm">{secret}</p> : null}
      <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} isEmpty={Boolean(query.data) && query.data?.webhooks.length === 0} empty={<EmptyState title="No endpoints" body="Delivery secrets are shown once and are not listed again." />}>
        <ul className="grid gap-2 text-sm">
          {query.data?.webhooks.map((hook) => (
            <li key={hook.id} className="card p-4">{hook.url} · {hook.events} · {hook.active ? "active" : "inactive"}</li>
          ))}
        </ul>
      </QueryState>
    </div>
  );
}

export function SettingsSection() {
  const me = useMe();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (me.isLoading) return <LoadingBlock />;
  if (me.isError) return <ErrorState message={errorText(me.error)} onRetry={() => void me.refetch()} />;
  if (!me.data?.user) return <SignedOut />;
  const user = me.data.user;
  return (
    <div className="grid gap-4">
      <section className="card p-4 text-sm">
        <h2 className="font-display text-3xl">{user.displayName}</h2>
        <p className="mt-2 text-muted">Role {user.onboardingRole}. Email {user.email ?? "not set"} · {user.emailVerifiedAt ? "verified" : "not verified"}.</p>
        <p className="mt-1 text-muted">{me.data.organization ? `${me.data.organization.name} · ${me.data.membership?.role}` : "No organization."}</p>
      </section>
      {!me.data.organization ? (
        <form className="card grid gap-3 p-4" onSubmit={(event) => {
          event.preventDefault();
          setError(null);
          void api("/api/v1/org", { method: "POST", body: JSON.stringify({ name }) })
            .then(() => {
              setNote("Organization created.");
              void queryClient.invalidateQueries({ queryKey: ["me"] });
            })
            .catch((reason) => setError(errorText(reason)));
        }}>
          <Field label="Organization name"><input className="input" required value={name} onChange={(event) => setName(event.target.value)} /></Field>
          <Button type="submit">Create organization</Button>
        </form>
      ) : null}
      <form className="card grid gap-3 p-4" onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        void api<{ hint?: string }>("/api/v1/auth/email", { method: "POST", body: JSON.stringify({ email }) })
          .then((body) => setNote(body.hint ?? "Check the local dev mail catcher. The message was not delivered to an inbox."))
          .catch((reason) => setError(errorText(reason)));
      }}>
        <Field label="Email"><input className="input" type="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></Field>
        <Button type="submit">Send verification</Button>
        <Link href="/dev/outbox" className="text-sm text-teal">Open the dev mail catcher</Link>
      </form>
      <form className="card grid gap-3 p-4" onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        void api("/api/v1/auth/email/verify", { method: "POST", body: JSON.stringify({ code }) })
          .then(() => {
            setNote("Verification request finished.");
            void queryClient.invalidateQueries({ queryKey: ["me"] });
          })
          .catch((reason) => setError(errorText(reason)));
      }}>
        <Field label="Verification code" hint="Copied from the dev catcher. The API may not have this route yet.">
          <input className="input" value={code} onChange={(event) => setCode(event.target.value)} required />
        </Field>
        <Button type="submit" variant="ghost">Verify email</Button>
      </form>
      {note ? <p className="text-sm">{note}</p> : null}
      {error ? <Alert>{error}</Alert> : null}
      <Button variant="danger" onClick={() => void api("/api/v1/auth/signout", { method: "POST" }).then(() => {
        queryClient.setQueryData(["me"], { user: null });
        router.push("/");
      }).catch((reason) => setError(errorText(reason)))}>Sign out</Button>
    </div>
  );
}

export function NotificationsSection() {
  const me = useMe();
  const query = useApiQuery<{ notifications: { id: string; title: string; body: string; kind: string; readAt: string | null; createdAt: string }[] }>(["notifications"], "/api/v1/notifications", Boolean(me.data?.user));
  const [error, setError] = useState<string | null>(null);
  if (me.isLoading) return <LoadingBlock />;
  if (!me.data?.user) return <SignedOut />;
  return (
    <div className="grid gap-3">
      {error ? <Alert>{error}</Alert> : null}
      <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} isEmpty={Boolean(query.data) && query.data?.notifications.length === 0} empty={<EmptyState title="No notifications" body="Payment notices appear here after the API writes them." />}>
        <ul className="grid gap-2">
          {query.data?.notifications.map((note) => (
            <li key={note.id} className="card p-4">
              <h2 className="font-medium">{note.title}</h2>
              <p className="mt-1 text-sm">{note.body}</p>
              <p className="mt-1 text-xs text-muted">{note.kind} · {formatWhen(note.createdAt)} · {note.readAt ? "read" : "unread"}</p>
              {!note.readAt ? (
                <Button className="mt-3" variant="ghost" small onClick={() => void api(`/api/v1/notifications/${note.id}/read`, { method: "POST" }).then(() => void query.refetch()).catch((reason) => setError(errorText(reason)))}>Mark read</Button>
              ) : null}
            </li>
          ))}
        </ul>
      </QueryState>
    </div>
  );
}

export function AdminSection() {
  const me = useMe();
  const query = useApiQuery<{ reviews: { id: string; subjectType: string; subjectId: string; status: string; reasons: unknown }[] }>(["reviews"], "/api/v1/admin/reviews", Boolean(me.data?.user));
  const [code, setCode] = useState("");
  const [points, setPoints] = useState("100");
  const [maxUses, setMaxUses] = useState("1");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  if (me.isLoading) return <LoadingBlock />;
  if (!me.data?.user) return <SignedOut />;
  return (
    <div className="grid gap-4">
      <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} isEmpty={Boolean(query.data) && query.data?.reviews.length === 0} empty={<EmptyState title="No reviews" body="Open risk reviews would be listed here. An empty list is not a clearance decision." />}>
        <ul className="grid gap-3">
          {query.data?.reviews.map((review) => (
            <li key={review.id} className="card p-4 text-sm">
              <p>{review.subjectType} {review.subjectId} · {review.status}</p>
              <p className="mt-1 text-muted">{typeof review.reasons === "string" ? review.reasons : JSON.stringify(review.reasons)}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {["open", "cleared", "rejected"].map((status) => (
                  <Button key={status} variant="ghost" small onClick={() => void api(`/api/v1/admin/reviews/${review.id}`, { method: "POST", body: JSON.stringify({ status }) }).then(() => void query.refetch()).catch((reason) => setError(errorText(reason)))}>{status}</Button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      </QueryState>
      <form className="card grid gap-3 p-4" onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        void api("/api/v1/admin/codes", { method: "POST", body: JSON.stringify({ code, points, maxUses: Number(maxUses) }) })
          .then(() => setNote("Stored as a hash only."))
          .catch((reason) => setError(errorText(reason)));
      }}>
        <h2 className="font-display text-2xl">Campaign code</h2>
        <Field label="Code"><input className="input" required value={code} onChange={(event) => setCode(event.target.value)} /></Field>
        <Field label="Points text" hint="The API parses this with the token-amount parser. 1 means 1.000000, not one raw point.">
          <input className="input" value={points} onChange={(event) => setPoints(event.target.value)} />
        </Field>
        <Field label="Max uses"><input className="input" inputMode="numeric" value={maxUses} onChange={(event) => setMaxUses(event.target.value)} /></Field>
        {note ? <p className="text-sm">{note}</p> : null}
        {error ? <Alert>{error}</Alert> : null}
        <Button type="submit">Store code hash</Button>
      </form>
    </div>
  );
}
