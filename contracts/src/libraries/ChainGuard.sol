// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice Public deployment is Aevum 44005. 31337 and 440050 are local anvil and the starter-kit fork only.
library ChainGuard {
    error WrongChain(uint256 chainId);

    function assertAllowed() internal view {
        uint256 id = block.chainid;
        if (id != 44005 && id != 440050 && id != 31337) revert WrongChain(id);
    }
}
