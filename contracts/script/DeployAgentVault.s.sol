// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {SettlarkAgentVault} from "../src/SettlarkAgentVault.sol";

/// @notice Deploy only the Agent Pay vault. Does not touch checkout or escrow.
contract DeployAgentVault is Script {
    address internal constant AEVUM_TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;

    function run() external {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address token = vm.envOr("TUSD8_ADDRESS", AEVUM_TUSD8);
        require(block.chainid == 44005, "aevum only");
        require(token == AEVUM_TUSD8, "official tUSD8");
        require(token.code.length > 0, "tUSD8 has no code");
        vm.startBroadcast(pk);
        SettlarkAgentVault vault = new SettlarkAgentVault(token);
        vm.stopBroadcast();
        console2.log("SettlarkAgentVault", address(vault));
        console2.log("token", token);
        console2.log("chainId", block.chainid);
    }
}
