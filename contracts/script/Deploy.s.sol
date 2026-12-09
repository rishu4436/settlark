// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";
import {SettlarkCheckout} from "../src/SettlarkCheckout.sol";
import {SettlarkWorkflowEscrow} from "../src/SettlarkWorkflowEscrow.sol";
import {SettlarkClaimEscrow} from "../src/SettlarkClaimEscrow.sol";
import {SettlarkBatchPayout} from "../src/SettlarkBatchPayout.sol";
import {SettlarkSubscription} from "../src/SettlarkSubscription.sol";

/// @notice Deploy SETTLARK contracts. Set DEPLOY_MOCK=true only on a local chain.
contract Deploy is Script {
    function run() external {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        bool mock = vm.envOr("DEPLOY_MOCK", false);
        address guardian = vm.envAddress("GUARDIAN_ADDRESS");
        address token = vm.envOr("TUSD8_ADDRESS", address(0));
        vm.startBroadcast(pk);
        if (mock) {
            if (block.chainid == 44005) revert("mock disabled on aevum");
            token = address(new MockUSD8());
            console2.log("MockUSD8", token);
        }
        require(token != address(0), "token");
        // Fail closed: on Aevum only the official tUSD8 address is accepted, even if another token reports 6 decimals.
        if (block.chainid == 44005) {
            require(token == 0x456569838f1d43009A91ebA4263147Afd7233483, "aevum requires official tUSD8");
            require(token.code.length > 0, "tUSD8 has no code");
        }
        SettlarkCheckout checkout = new SettlarkCheckout(token);
        SettlarkWorkflowEscrow escrow = new SettlarkWorkflowEscrow(token, guardian);
        SettlarkClaimEscrow claims = new SettlarkClaimEscrow(token);
        SettlarkBatchPayout batch = new SettlarkBatchPayout(token);
        SettlarkSubscription subs = new SettlarkSubscription(token);
        vm.stopBroadcast();
        console2.log("SettlarkCheckout", address(checkout));
        console2.log("SettlarkWorkflowEscrow", address(escrow));
        console2.log("SettlarkClaimEscrow", address(claims));
        console2.log("SettlarkBatchPayout", address(batch));
        console2.log("SettlarkSubscription", address(subs));
        console2.log("token", token);
        console2.log("chainId", block.chainid);
    }
}
