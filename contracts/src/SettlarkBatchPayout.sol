// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ISettlarkToken} from "./interfaces/ISettlarkToken.sol";
import {ChainGuard} from "./libraries/ChainGuard.sol";

/// @title SettlarkBatchPayout
/// @notice One-shot, merchant-signed batch payout from the caller's own wallet. No custody remains.
/// @dev The approved batch is bound by (payer, batchId, rowsHash, total, expiry). The app stores the same rowsHash
///      at approval; a modified row set, a different total or an expired approval reverts. Replays per payer revert.
///      The worker never submits payroll on a merchant's behalf in this release.
contract SettlarkBatchPayout is ReentrancyGuard {
    using SafeERC20 for ISettlarkToken;

    uint256 public constant MAX_ROWS = 32;

    struct Row {
        address recipient;
        uint256 amount;
    }

    ISettlarkToken public immutable token;
    mapping(address payer => mapping(bytes32 batchId => bool used)) public executed;

    event BatchExecuted(bytes32 indexed batchId, address indexed payer, uint256 total, uint256 rows, bytes32 rowsHash);

    error BadBatch();
    error DuplicateBatch();
    error DuplicateRecipient();
    error ZeroAddress();
    error ZeroAmount();
    error FeeOnTransfer();
    error RowsMismatch();
    error Expired();

    constructor(address token_) {
        ChainGuard.assertAllowed();
        token = ISettlarkToken(token_);
        if (token.decimals() != 6) revert FeeOnTransfer();
    }

    function hashRows(Row[] calldata rows) public pure returns (bytes32) {
        return keccak256(abi.encode(rows));
    }

    function execute(bytes32 batchId, Row[] calldata rows, bytes32 rowsHash, uint256 expectedTotal, uint64 expiry)
        external
        nonReentrant
    {
        if (rows.length == 0 || rows.length > MAX_ROWS) revert BadBatch();
        if (block.timestamp > expiry) revert Expired();
        if (hashRows(rows) != rowsHash) revert RowsMismatch();
        if (executed[msg.sender][batchId]) revert DuplicateBatch();
        uint256 total;
        for (uint256 i; i < rows.length; ++i) {
            if (rows[i].recipient == address(0)) revert ZeroAddress();
            if (rows[i].amount == 0) revert ZeroAmount();
            for (uint256 j; j < i; ++j) {
                if (rows[j].recipient == rows[i].recipient) revert DuplicateRecipient();
            }
            if (rows[i].recipient == msg.sender) revert BadBatch();
            total += rows[i].amount;
        }
        if (total != expectedTotal) revert RowsMismatch();
        executed[msg.sender][batchId] = true;
        uint256 beforeBal = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), total);
        if (token.balanceOf(address(this)) - beforeBal != total) revert FeeOnTransfer();
        for (uint256 i; i < rows.length; ++i) {
            token.safeTransfer(rows[i].recipient, rows[i].amount);
        }
        emit BatchExecuted(batchId, msg.sender, total, rows.length, rowsHash);
    }
}
