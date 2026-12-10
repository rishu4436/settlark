import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getAddress, keccak256, stringToBytes, type Address } from "viem";
import {
  checkoutAbi,
  claimAbi,
  claimIdOf,
  claimSecretHash,
  deploymentConfig,
  escrowAbi,
  hashPayoutRows,
  hashRecipientCaps,
  orderIdOf,
  paymentIdOf,
  subIdOf,
  subscriptionAbi,
  batchAbi,
  verifyDeployment,
  ChainConfigError,
  TUSD8_ADDRESS,
  isPublicAnvilKey,
} from "../src/index";
import { anvilAvailable, startAnvil, type Anvil } from "../src/testing/anvil";

const ref = keccak256(stringToBytes("ref-1"));

describe("deploymentConfig (fail closed)", () => {
  it("rejects a non-official token on Aevum even if it would report 6 decimals", () => {
    expect(() => deploymentConfig({ CHAIN_ID: "44005", TUSD8_ADDRESS: "0x0000000000000000000000000000000000000001" })).toThrow(ChainConfigError);
  });
  it("rejects disabled chains and local chains in production", () => {
    expect(() => deploymentConfig({ CHAIN_ID: "1" })).toThrow(/not enabled/);
    expect(() => deploymentConfig({ CHAIN_ID: "31337", SETTLARK_ENV: "production" })).toThrow(/production/);
  });
  it("rejects server/public address disagreement and zero addresses", () => {
    expect(() =>
      deploymentConfig({
        CHAIN_ID: "44005",
        ESCROW_ADDRESS: "0x1111111111111111111111111111111111111111",
        NEXT_PUBLIC_ESCROW_ADDRESS: "0x2222222222222222222222222222222222222222",
      }),
    ).toThrow(/disagree/);
    expect(() => deploymentConfig({ CHAIN_ID: "44005", ESCROW_ADDRESS: "0x0000000000000000000000000000000000000000" })).toThrow(/zero/);
  });
  it("defaults to the official token", () => {
    expect(deploymentConfig({ CHAIN_ID: "44005" }).token).toBe(TUSD8_ADDRESS);
  });
  it("recognises public anvil keys by derived address without storing keys", () => {
    // anvil account #0 is derived from the published mnemonic; we only check that random keys are not flagged.
    expect(isPublicAnvilKey("0x" + "11".repeat(32))).toBe(false);
    expect(isPublicAnvilKey("not-a-key")).toBe(false);
  });
});

describe.runIf(anvilAvailable())("TypeScript identifiers match Solidity on a local anvil chain", () => {
  let anvil: Anvil;
  let deployer: Address;
  let token: Address;
  let escrow: Address;
  let checkout: Address;
  let claims: Address;
  let subs: Address;
  let batch: Address;

  beforeAll(async () => {
    anvil = await startAnvil();
    deployer = anvil.accounts[0]!;
    token = await anvil.deploy("MockUSD8", [], deployer);
    escrow = await anvil.deploy("SettlarkWorkflowEscrow", [token, deployer], deployer);
    checkout = await anvil.deploy("SettlarkCheckout", [token], deployer);
    claims = await anvil.deploy("SettlarkClaimEscrow", [token], deployer);
    subs = await anvil.deploy("SettlarkSubscription", [token], deployer);
    batch = await anvil.deploy("SettlarkBatchPayout", [token], deployer);
  }, 60_000);
  afterAll(async () => anvil?.stop());

  it("orderIdOf / paymentIdOf / claimIdOf / subIdOf", async () => {
    const who = anvil.accounts[1]!;
    const read = anvil.publicClient.readContract;
    expect(await read({ address: escrow, abi: escrowAbi, functionName: "orderIdOf", args: [who, ref] })).toBe(orderIdOf(31337, escrow, who, ref));
    expect(await read({ address: checkout, abi: checkoutAbi, functionName: "paymentIdOf", args: [who, ref] })).toBe(paymentIdOf(31337, checkout, who, ref));
    expect(await read({ address: claims, abi: claimAbi, functionName: "claimIdOf", args: [who, ref] })).toBe(claimIdOf(31337, claims, who, ref));
    expect(await read({ address: subs, abi: subscriptionAbi, functionName: "subIdOf", args: [who, ref] })).toBe(subIdOf(31337, subs, who, ref));
    const id = claimIdOf(31337, claims, who, ref);
    expect(await read({ address: claims, abi: claimAbi, functionName: "secretHashOf", args: [id, who, ref] })).toBe(claimSecretHash(id, who, ref));
  });

  it("hashRecipientCaps and hashPayoutRows match", async () => {
    const caps = [
      { account: getAddress(anvil.accounts[2]!), cap: 1_980_000n },
      { account: getAddress(anvil.accounts[3]!), cap: 20_000n },
    ];
    expect(await anvil.publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: "hashCaps", args: [caps] })).toBe(hashRecipientCaps(caps));
    const rows = [{ recipient: getAddress(anvil.accounts[4]!), amount: 5n }];
    expect(await anvil.publicClient.readContract({ address: batch, abi: batchAbi, functionName: "hashRows", args: [rows] })).toBe(hashPayoutRows(rows));
  });

  it("verifyDeployment checks chain, token code/decimals and contract token()", async () => {
    const good = await verifyDeployment(anvil.publicClient, { chainId: 31337, token, contracts: { escrow, checkout }, deployBlock: 0 });
    expect(good).toEqual({ ok: true, problems: [] });
    const bad = await verifyDeployment(anvil.publicClient, {
      chainId: 44005,
      token,
      contracts: { escrow: "0x000000000000000000000000000000000000dEaD" },
      deployBlock: 0,
    });
    expect(bad.ok).toBe(false);
    expect(bad.problems.join(";")).toMatch(/chain 31337 != configured 44005/);
    expect(bad.problems.join(";")).toMatch(/escrow has no code/);
  });
});
