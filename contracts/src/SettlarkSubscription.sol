// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ISettlarkToken} from "./interfaces/ISettlarkToken.sol";
import {ChainGuard} from "./libraries/ChainGuard.sol";

/// @title SettlarkSubscription
/// @notice Bounded recurring pull. Opening does not charge. Missed periods are not caught up.
///         The payer can cancel future charges immediately. This is not payroll compliance.
/// @dev subId = subIdOf(payer, subRef) is payer-scoped. Lifecycle: Active -> (Cancelled | Exhausted | Expired).
///      `charge` checks the actual allowance and balance first so an unfunded mandate fails with a clear error.
contract SettlarkSubscription is ReentrancyGuard {
    using SafeERC20 for ISettlarkToken;

    uint64 public constant MIN_PERIOD = 60;

    struct Sub {
        address payer;
        address merchant;
        address executor;
        uint256 amountPerPeriod;
        uint64 periodSeconds;
        uint256 aggregateCap;
        uint256 charged;
        uint64 nextDue;
        uint64 expiry;
        bool active;
    }

    bytes32 public constant SUB_DOMAIN = keccak256("SETTLARK_SUBSCRIPTION_V2");
    uint64 public constant MAX_TERM = 400 days;

    ISettlarkToken public immutable token;
    mapping(bytes32 subId => Sub) public subs;

    event Opened(
        bytes32 indexed subId,
        address indexed payer,
        address indexed merchant,
        address executor,
        uint256 amountPerPeriod,
        uint256 aggregateCap,
        uint64 expiry
    );
    event Charged(bytes32 indexed subId, uint256 amount, uint256 chargedTotal, uint64 nextDue);
    event Cancelled(bytes32 indexed subId, address indexed payer);

    error Exists();
    error Unknown();
    error ZeroAddress();
    error BadAmount();
    error BadPeriod();
    error Expired();
    error NotDue();
    error Inactive();
    error Unauthorized();
    error CapExhausted();
    error FeeOnTransfer();
    error InsufficientAllowance();
    error InsufficientBalance();

    constructor(address token_) {
        ChainGuard.assertAllowed();
        token = ISettlarkToken(token_);
        if (token.decimals() != 6) revert FeeOnTransfer();
    }

    function subIdOf(address payer, bytes32 subRef) public view returns (bytes32) {
        return keccak256(abi.encode(SUB_DOMAIN, block.chainid, address(this), payer, subRef));
    }

    function open(
        bytes32 subRef,
        address merchant,
        address executor,
        uint256 amountPerPeriod,
        uint64 periodSeconds,
        uint256 aggregateCap,
        uint64 expiry
    ) external returns (bytes32 subId) {
        subId = subIdOf(msg.sender, subRef);
        if (subs[subId].payer != address(0)) revert Exists();
        if (merchant == address(0) || executor == address(0)) revert ZeroAddress();
        if (merchant == msg.sender) revert Unauthorized();
        if (amountPerPeriod == 0 || aggregateCap < amountPerPeriod) revert BadAmount();
        if (periodSeconds < MIN_PERIOD) revert BadPeriod();
        if (expiry <= block.timestamp || expiry > block.timestamp + MAX_TERM) revert Expired();
        subs[subId] = Sub({
            payer: msg.sender,
            merchant: merchant,
            executor: executor,
            amountPerPeriod: amountPerPeriod,
            periodSeconds: periodSeconds,
            aggregateCap: aggregateCap,
            charged: 0,
            nextDue: uint64(block.timestamp),
            expiry: expiry,
            active: true
        });
        emit Opened(subId, msg.sender, merchant, executor, amountPerPeriod, aggregateCap, expiry);
    }

    function cancel(bytes32 subId) external {
        Sub storage s = subs[subId];
        if (s.payer == address(0)) revert Unknown();
        if (msg.sender != s.payer) revert Unauthorized();
        if (!s.active) revert Inactive();
        s.active = false;
        emit Cancelled(subId, msg.sender);
    }

    function charge(bytes32 subId) external nonReentrant {
        Sub storage s = subs[subId];
        if (s.payer == address(0)) revert Unknown();
        if (!s.active) revert Inactive();
        if (msg.sender != s.executor) revert Unauthorized();
        if (block.timestamp > s.expiry) revert Expired();
        if (block.timestamp < s.nextDue) revert NotDue();
        if (s.charged + s.amountPerPeriod > s.aggregateCap) revert CapExhausted();
        if (token.allowance(s.payer, address(this)) < s.amountPerPeriod) revert InsufficientAllowance();
        if (token.balanceOf(s.payer) < s.amountPerPeriod) revert InsufficientBalance();
        s.charged += s.amountPerPeriod;
        s.nextDue = uint64(block.timestamp) + s.periodSeconds;
        uint256 beforeBal = token.balanceOf(s.merchant);
        token.safeTransferFrom(s.payer, s.merchant, s.amountPerPeriod);
        if (token.balanceOf(s.merchant) - beforeBal != s.amountPerPeriod) revert FeeOnTransfer();
        emit Charged(subId, s.amountPerPeriod, s.charged, s.nextDue);
    }

    enum State {
        None,
        Active,
        Cancelled,
        Exhausted,
        Expired
    }

    /// @notice Derived lifecycle. Never reports an expired, cancelled or exhausted mandate as active.
    function stateOf(bytes32 subId) external view returns (State) {
        Sub storage s = subs[subId];
        if (s.payer == address(0)) return State.None;
        if (!s.active) return State.Cancelled;
        if (s.charged + s.amountPerPeriod > s.aggregateCap) return State.Exhausted;
        if (block.timestamp > s.expiry) return State.Expired;
        return State.Active;
    }
}
