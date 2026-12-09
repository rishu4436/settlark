import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const FORBIDDEN = new Map([
  [0x5c, "TLOAD"],
  [0x5d, "TSTORE"],
  [0x5e, "MCOPY"],
  [0x49, "BLOBHASH"],
  [0x4a, "BLOBBASEFEE"],
]);

export function stripSolidityMetadata(code) {
  let end = code.length;
  for (let pass = 0; pass < 8 && end >= 4; pass += 1) {
    const metaLength = code.readUInt16BE(end - 2);
    const start = end - 2 - metaLength;
    if (metaLength < 2 || start < 0 || (code[start] !== 0xa1 && code[start] !== 0xa2)) break;
    end = start;
    if (end > 0 && code[end - 1] === 0xfe) end -= 1;
  }
  return code.subarray(0, end);
}

const IPFS_METADATA = Buffer.from("a2646970667358221220", "hex");
const SOLC_KEY = Buffer.from("64736f6c6343", "hex");

function metadataSpan(code, index) {
  if (index + IPFS_METADATA.length > code.length) return 0;
  if (!code.subarray(index, index + IPFS_METADATA.length).equals(IPFS_METADATA)) return 0;
  const window = code.subarray(index, Math.min(code.length, index + 120));
  const marker = window.indexOf(SOLC_KEY);
  if (marker < 0 || marker + SOLC_KEY.length + 5 > window.length) return 0;
  const lengthAt = marker + SOLC_KEY.length + 3;
  const declared = window.readUInt16BE(lengthAt);
  if (declared !== lengthAt) return 0;
  return declared + 2;
}

export function scanRuntimeBytecode(hex) {
  const normalized = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (normalized.length === 0 || normalized.length % 2 !== 0) return { ok: false, error: "bytecode hex is empty or odd length" };
  const raw = Buffer.from(normalized, "hex");
  const code = stripSolidityMetadata(raw);
  let index = 0;
  while (index < code.length) {
    if (metadataSpan(code, index) > 0) break;
    const opcode = code[index];
    const name = FORBIDDEN.get(opcode);
    if (name) return { ok: false, opcode, name, offset: index };
    if (opcode >= 0x60 && opcode <= 0x7f) {
      index += 1 + (opcode - 0x5f);
      continue;
    }
    index += 1;
  }
  return { ok: true };
}

async function artifacts(dir) {
  const found = [];
  let entries = [];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "build-info") continue;
      found.push(...(await artifacts(full)));
    } else if (entry.name.endsWith(".json")) found.push(full);
  }
  return found;
}

function runtimeHex(json) {
  const deployed = json.deployedBytecode;
  if (typeof deployed === "string") return deployed;
  if (deployed && typeof deployed.object === "string") return deployed.object;
  return "";
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "contracts", "out");
  const files = await artifacts(root);
  const failures = [];
  let scanned = 0;
  for (const file of files) {
    let json;
    try {
      json = JSON.parse(await readFile(file, "utf8"));
    } catch {
      continue;
    }
    const hex = runtimeHex(json);
    if (!hex || hex === "0x") continue;
    scanned += 1;
    const result = scanRuntimeBytecode(hex);
    if (!result.ok) failures.push({ file: path.relative(root, file), ...result });
  }
  if (scanned === 0) {
    console.error("contracts/out has no runtime bytecode. Run forge build --root contracts. This is not a pass.");
    process.exit(2);
  }
  if (failures.length > 0) {
    for (const failure of failures) console.error(`${failure.file}: ${failure.name ?? failure.error} at byte ${failure.offset ?? "?"}`);
    process.exit(1);
  }
  console.log(`shanghai ok: ${scanned} runtime artifacts`);
}

function selfTest() {
  const push1Immediate = scanRuntimeBytecode("0x605c00");
  const tload = scanRuntimeBytecode("0x5c00");
  const push0 = scanRuntimeBytecode("0x5f00");
  const blob = scanRuntimeBytecode("0x4900");
  const pushBlob = scanRuntimeBytecode("0x604900");
  const embedded = scanRuntimeBytecode(`0x00a2646970667358221220${"5d".repeat(32)}64736f6c634300081c0033`);
  if (!push1Immediate.ok || !push0.ok || !pushBlob.ok || !embedded.ok || tload.ok || blob.ok) {
    console.error("shanghai self-test failed");
    process.exit(1);
  }
  console.log("shanghai self-test ok");
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  if (process.argv.includes("--self-test")) selfTest();
  else main().catch((error) => {
    console.error(error instanceof Error ? error.message : "shanghai check failed");
    process.exit(1);
  });
}
