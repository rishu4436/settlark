// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ISettlarkToken} from "./interfaces/ISettlarkToken.sol";
import {ChainGuard} from "./libraries/ChainGuard.sol";

/// @title SettlarkBatchPayout
/// @notice One-shot batch payout from the caller. No custody remains and batch ids cannot be replayed.
contract SettlarkBatchPayout is ReentrancyGuard {
    using SafeERC20 for ISettlarkToken;

    uint256 public constant MAX_ROWS = 32;

    struct Row {
        address recipient;
        uint256 amount;
    }

    ISettlarkToken public immutable token;
    mapping(address payer => mapping(bytes32 batchId => bool used)) public executed;

    event BatchExecuted(bytes32 indexed batchId, address indexed payer, uint256 total, uint256 rows);

    error BadBatch();
    error DuplicateBatch();
    error DuplicateRecipient();
    error ZeroAddress();
    error ZeroAmount();
    error FeeOnTransfer();

    constructor(address token_) {
        ChainGuard.assertAllowed();
        token = ISettlarkToken(token_);
        if (token.decimals() != 6) revert FeeOnTransfer();
    }

    function execute(bytes32 batchId, Row[] calldata rows) external nonReentrant {
        if (rows.length == 0 || rows.length > MAX_ROWS) revert BadBatch();
        if (executed[msg.sender][batchId]) revert DuplicateBatch();
        uint256 total;
        for (uint256 i; i < rows.length; ++i) {
            if (rows[i].recipient == address(0)) revert ZeroAddress();
            if (rows[i].amount == 0) revert ZeroAmount();
            for (uint256 j; j < i; ++j) {
                if (rows[j].recipient == rows[i].recipient) revert DuplicateRecipient();
            }
            total += rows[i].amount;
        }
        executed[msg.sender][batchId] = true;
        uint256 beforeBal = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), total);
        if (token.balanceOf(address(this)) - beforeBal != total) revert FeeOnTransfer();
        for (uint256 i; i < rows.length; ++i) {
            token.safeTransfer(rows[i].recipient, rows[i].amount);
        }
        emit BatchExecuted(batchId, msg.sender, total, rows.length);
    }
}
