#!/usr/bin/env bash
# Installs pinned Solidity dependencies into contracts/lib (gitignored).
# Pinned to immutable commits so a fresh clone builds reproducibly.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LIB="$ROOT/contracts/lib"
mkdir -p "$LIB"
fetch() { # name repo commit
  local dir="$LIB/$1"
  if [ -f "$dir/.pinned" ] && [ "$(cat "$dir/.pinned")" = "$3" ]; then echo "$1 @ $3 already present"; return; fi
  rm -rf "$dir"; mkdir -p "$dir"
  git -C "$dir" init -q
  git -C "$dir" remote add origin "$2"
  git -C "$dir" fetch -q --depth 1 origin "$3"
  git -C "$dir" checkout -q FETCH_HEAD
  rm -rf "$dir/.git"
  echo "$3" > "$dir/.pinned"
  echo "installed $1 @ $3"
}
fetch forge-std https://github.com/foundry-rs/forge-std 3b20d60d14b343ee4f908cb8079495c07f5e8981            # v1.9.6
fetch openzeppelin-contracts https://github.com/OpenZeppelin/openzeppelin-contracts 69c8def5f222ff96f2b5beff05dfba996368aa79 # v5.1.0
