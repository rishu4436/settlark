const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function referralCodeFromBytes(bytes: Uint8Array): string {
  if (bytes.length < 8) throw new Error("Need at least 8 bytes");
  let value = 0n;
  for (const byte of bytes.slice(0, 8)) value = (value << 8n) | BigInt(byte);
  let out = "";
  for (let i = 0; i < 10; i++) {
    out = CROCKFORD[Number(value & 31n)] + out;
    value >>= 5n;
  }
  return out;
}

export function attributionWindowOpen(capturedAt: number, now: number): boolean {
  return now >= capturedAt && now - capturedAt <= 30 * 24 * 60 * 60 * 1000;
}

export type AttributionInput = {
  inviteeUserId: string;
  inviterUserId: string;
  inviteeWallets: string[];
  inviterWallets: string[];
  inviteeEmail?: string | null;
  inviterEmail?: string | null;
  capturedAt: number;
  now: number;
};

export function evaluateAttribution(input: AttributionInput): { ok: true } | { ok: false; reason: string } {
  if (!attributionWindowOpen(input.capturedAt, input.now)) {
    return { ok: false, reason: "Attribution window closed" };
  }
  if (input.inviteeUserId === input.inviterUserId) {
    return { ok: false, reason: "Self-referral" };
  }
  const inviteeWallets = new Set(input.inviteeWallets.map((w) => w.toLowerCase()));
  if (input.inviterWallets.some((w) => inviteeWallets.has(w.toLowerCase()))) {
    return { ok: false, reason: "Shared wallet" };
  }
  if (
    input.inviteeEmail &&
    input.inviterEmail &&
    input.inviteeEmail.toLowerCase() === input.inviterEmail.toLowerCase()
  ) {
    return { ok: false, reason: "Shared email" };
  }
  return { ok: true };
}
