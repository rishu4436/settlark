/**
 * Local Anvil harness for integration tests. Uses anvil's unlocked development accounts through JSON-RPC
 * (eth_sendTransaction), so no private key material is needed or stored. Never used against Aevum.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  createTestClient,
  createWalletClient,
  http,
  type Abi,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { LOCAL_ANVIL } from "../index";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, "../../../..");

export function artifact(contract: string): { abi: Abi; bytecode: Hex } {
  const file = path.join(REPO_ROOT, "contracts/out", `${contract}.sol`, `${contract}.json`);
  if (!existsSync(file)) throw new Error(`Missing ${file}. Run: forge build --root contracts`);
  const json = JSON.parse(readFileSync(file, "utf8")) as { abi: Abi; bytecode: { object: Hex } };
  return { abi: json.abi, bytecode: json.bytecode.object };
}

export function anvilAvailable(): boolean {
  const home = process.env.HOME ?? "";
  const candidates = [process.env.ANVIL_BIN, path.join(home, ".foundry/bin/anvil"), "/usr/local/bin/anvil", "/usr/bin/anvil"];
  return candidates.some((c) => c && existsSync(c)) || (process.env.PATH ?? "").split(":").some((d) => existsSync(path.join(d, "anvil")));
}

export type Anvil = {
  url: string;
  publicClient: PublicClient;
  wallet: (account: Address) => WalletClient;
  test: ReturnType<typeof createTestClient>;
  accounts: Address[];
  stop: () => Promise<void>;
  deploy: (contract: string, args: unknown[], from: Address) => Promise<Address>;
};

export async function startAnvil(port = 18545 + Math.floor(Math.random() * 1000)): Promise<Anvil> {
  const proc: ChildProcess = spawn("anvil", ["--port", String(port), "--chain-id", "31337", "--hardfork", "shanghai", "--silent"], {
    stdio: "ignore",
  });
  const url = `http://127.0.0.1:${port}`;
  const transport = http(url);
  const publicClient = createPublicClient({ chain: LOCAL_ANVIL, transport });
  for (let i = 0; i < 100; i++) {
    try {
      await publicClient.getChainId();
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  const accounts = (await publicClient.request({ method: "eth_accounts" } as never)) as Address[];
  const test = createTestClient({ chain: LOCAL_ANVIL, mode: "anvil", transport });
  const wallet = (account: Address) => createWalletClient({ chain: LOCAL_ANVIL, transport, account });
  const deploy = async (contract: string, args: unknown[], from: Address) => {
    const { abi, bytecode } = artifact(contract);
    const hash = await wallet(from).deployContract({ abi, bytecode, args, account: from, chain: LOCAL_ANVIL });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (!receipt.contractAddress) throw new Error(`deploy ${contract} failed`);
    return receipt.contractAddress;
  };
  return {
    url,
    publicClient,
    wallet,
    test,
    accounts,
    deploy,
    stop: async () => {
      proc.kill("SIGTERM");
    },
  };
}
