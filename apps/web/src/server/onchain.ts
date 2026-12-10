import { encodeAbiParameters, getAddress, isAddress, keccak256, parseAbiParameters, stringToBytes, type Address, type Hex } from "viem";
import { ChainConfigError, deploymentConfig, type ContractName } from "@settlark/chain";
import { HttpError } from "./http";

/** Validated deployment config (fails closed). Missing contracts surface as 503 with the exact variable name. */
export function chainConfig() {
  try {
    return deploymentConfig(process.env);
  } catch (error) {
    if (error instanceof ChainConfigError) throw new HttpError(`Chain configuration rejected: ${error.message}`, 503, "config");
    throw error;
  }
}

const ENV_NAME: Record<ContractName, string> = {
  checkout: "CHECKOUT_ADDRESS",
  escrow: "ESCROW_ADDRESS",
  claim: "CLAIM_ESCROW_ADDRESS",
  batch: "BATCH_PAYOUT_ADDRESS",
  subscription: "SUBSCRIPTION_ADDRESS",
};

export function requireContract(name: ContractName): { chainId: number; address: Address } {
  const config = chainConfig();
  const address = config.contracts[name];
  if (!address) throw new HttpError(`Contract not deployed: set ${ENV_NAME[name]}`, 503, "not_deployed");
  return { chainId: config.chainId, address };
}

/** Public platform addresses (never keys). */
export function platformAddress(name: "WORKER_ADDRESS" | "FEE_RECIPIENT_ADDRESS"): Address {
  const value = process.env[name]?.trim();
  if (!value || !isAddress(value)) throw new HttpError(`${name} is not configured`, 503, "config");
  return getAddress(value);
}

export function termsHashOf(kind: "invoice" | "checkout", fields: { chainId: number; contract: Address; merchant: Address; amount: bigint; reference: string; detailsHash: Hex }): Hex {
  return keccak256(
    encodeAbiParameters(parseAbiParameters("bytes32, uint256, address, address, uint256, bytes32, bytes32"), [
      keccak256(stringToBytes(`settlark.${kind}.terms.v1`)),
      BigInt(fields.chainId),
      fields.contract,
      fields.merchant,
      fields.amount,
      keccak256(stringToBytes(fields.reference)),
      fields.detailsHash,
    ]),
  );
}
