export type RiskSignal = {
  sameOwnerPayment: boolean;
  repeatedCounterpartyCount: number;
  referralsLastDay: number;
  accountsFromNetworkLastHour: number;
  loopDetected: boolean;
};

/** Privacy-minimizing signals. A hit holds credit for review. It is not a unique-human verdict. */
export function reviewDecision(signal: RiskSignal): { hold: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (signal.sameOwnerPayment) reasons.push("Same-owner payment");
  if (signal.repeatedCounterpartyCount >= 8) reasons.push("Repeated counterparty burst");
  if (signal.referralsLastDay >= 20) reasons.push("Referral burst");
  if (signal.accountsFromNetworkLastHour >= 8) reasons.push("Network signup burst");
  if (signal.loopDetected) reasons.push("Circular flow");
  return { hold: reasons.length > 0, reasons };
}
