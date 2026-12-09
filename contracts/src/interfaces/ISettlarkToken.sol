// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice tUSD8 subset used by SETTLARK. EIP-3009 receiveWithAuthorization is checked before gasless routes are enabled.
interface ISettlarkToken is IERC20 {
    function decimals() external view returns (uint8);

    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external;
}
