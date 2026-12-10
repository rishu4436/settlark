import { encodeFunctionData, getAddress, type Address, type Hex, type PublicClient } from "viem";
import { escrowAbi } from "@settlark/chain";

export const ESCROW_STATUS = ["None", "Funded", "Running", "Settled", "Refunded", "Partial"] as const;
export type EscrowStatus = (typeof ESCROW_STATUS)[number];

export type OnchainTerms = {
  payer: Address;
  merchant: Address;
  agent: Address;
  feeRecipient: Address;
  grossPrice: bigint;
  maxProviderCost: bigint;
  platformFee: bigint;
  maxPerAction: bigint;
  minMarginBps: number;
  expiry: bigint;
  policyVersion: bigint;
  workflowHash: Hex;
  recipientsHash: Hex;
};

export type OnchainOrder = {
  status: EscrowStatus;
  spent: bigint;
  reserved: bigint;
  refunded: bigint;
  agentRevoked: boolean;
  deliveryHash: Hex;
  terms: OnchainTerms;
  caps: Record<string, bigint>;
  paidTo: Record<string, bigint>;
};

export type SendOutcome = { state: "broadcast" | "pending" | "confirmed" | "reverted" | "observed"; txHash: Hex | null };

/** Everything the executor needs from the chain. The sender is injected: a key-held signer in production,
 *  an unlocked anvil account in tests. Reads always come from the configured RPC, never from caller input. */
export type ChainPort = {
  chainId: number;
  escrow: Address;
  agent: Address;
  now: () => Promise<bigint>;
  readOrder: (orderId: Hex) => Promise<OnchainOrder>;
  send: (intentKey: string, data: Hex, orderId: Hex) => Promise<SendOutcome>;
};

export function viemChainPort(input: {
  client: PublicClient;
  chainId: number;
  escrow: Address;
  agent: Address;
  send: ChainPort["send"];
}): ChainPort {
  const { client, escrow } = input;
  return {
    chainId: input.chainId,
    escrow: getAddress(escrow),
    agent: getAddress(input.agent),
    send: input.send,
    now: async () => (await client.getBlock({ blockTag: "latest" })).timestamp,
    readOrder: async (orderId) => {
      const [state, terms, recipients] = await Promise.all([
        client.readContract({ address: escrow, abi: escrowAbi, functionName: "stateOf", args: [orderId] }),
        client.readContract({ address: escrow, abi: escrowAbi, functionName: "termsOf", args: [orderId] }),
        client.readContract({ address: escrow, abi: escrowAbi, functionName: "recipientsOf", args: [orderId] }),
      ]);
      const [status, spent, reserved, refunded, agentRevoked, deliveryHash] = state as readonly [number, bigint, bigint, bigint, boolean, Hex];
      const caps: Record<string, bigint> = {};
      const paidTo: Record<string, bigint> = {};
      for (const account of recipients as readonly Address[]) {
        const [cap, paid] = await Promise.all([
          client.readContract({ address: escrow, abi: escrowAbi, functionName: "capOf", args: [orderId, account] }),
          client.readContract({ address: escrow, abi: escrowAbi, functionName: "paidTo", args: [orderId, account] }),
        ]);
        caps[account.toLowerCase()] = cap as bigint;
        paidTo[account.toLowerCase()] = paid as bigint;
      }
      const t = terms as unknown as OnchainTerms;
      return {
        status: ESCROW_STATUS[status] ?? "None",
        spent,
        reserved,
        refunded,
        agentRevoked,
        deliveryHash,
        terms: { ...t, minMarginBps: Number(t.minMarginBps) },
        caps,
        paidTo,
      };
    },
  };
}

export function settleCalldata(orderId: Hex, rows: { recipient: Address; amount: bigint; kind: 0 | 1 | 2 }[], refund: bigint, outputHash: Hex, receiptHash: Hex): Hex {
  return encodeFunctionData({ abi: escrowAbi, functionName: "settle", args: [orderId, rows, refund, outputHash, receiptHash] });
}

export function refundExpiredCalldata(orderId: Hex): Hex {
  return encodeFunctionData({ abi: escrowAbi, functionName: "refundExpired", args: [orderId] });
}
