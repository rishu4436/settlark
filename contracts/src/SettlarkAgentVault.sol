// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ChainGuard} from "./libraries/ChainGuard.sol";

/// @notice Testnet-only, escrowless agent payments. Owner deposits are contract-held; there is no admin key.
/// @dev A grant starts a new epoch and new budget. Fixed UTC day limits do not reset the aggregate limit.
contract SettlarkAgentVault is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant MAX_RECIPIENTS = 24;
    uint256 public constant MAX_GRANT_DURATION = 30 days;
    address internal constant AEVUM_TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;

    IERC20 public immutable token;
    uint256 public totalLiabilities;
    mapping(address owner => uint256 balance) public balanceOfOwner;
    mapping(address owner => bool) public frozen;
    mapping(address owner => mapping(bytes32 ref => bool)) public paidRef;

    struct Policy {
        uint64 epoch;
        uint64 expiry;
        uint64 utcDay;
        uint256 perPayment;
        uint256 aggregateCap;
        uint256 dailyCap;
        uint256 spent;
        uint256 daySpent;
        bool active;
    }

    mapping(address owner => mapping(address agent => Policy)) private policies;
    mapping(address owner => mapping(address agent => mapping(address recipient => uint64 epoch))) private
        recipientEpoch;

    event Deposited(address indexed owner, uint256 amount);
    event Withdrawn(address indexed owner, uint256 amount);
    event PolicyGranted(
        address indexed owner,
        address indexed agent,
        uint64 epoch,
        uint64 expiry,
        uint256 perPayment,
        uint256 aggregateCap,
        uint256 dailyCap,
        address[] recipients
    );
    event PolicyRevoked(address indexed owner, address indexed agent, uint64 epoch);
    event OwnerFrozen(address indexed owner, bool frozen);
    event AgentPaid(
        address indexed owner,
        address indexed agent,
        address indexed recipient,
        uint256 amount,
        bytes32 paymentRef,
        uint64 epoch
    );

    error WrongToken();
    error InvalidTerms();
    error InvalidPolicy();
    error DeniedRecipient();
    error NotAuthorized();
    error Frozen();
    error InsufficientBalance();
    error ExceedsCap();
    error AlreadyPaid();
    error InexactTransfer();

    constructor(address token_) {
        ChainGuard.assertAllowed();
        if (token_.code.length == 0 || ((block.chainid == 44005 || block.chainid == 440050) && token_ != AEVUM_TUSD8)) {
            revert WrongToken();
        }
        if (IERC20Metadata(token_).decimals() != 6) revert WrongToken();
        token = IERC20(token_);
    }

    function deposit(uint256 amount) external nonReentrant {
        if (amount == 0) revert InvalidTerms();
        if (frozen[msg.sender]) revert Frozen();
        uint256 beforeBalance = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        if (token.balanceOf(address(this)) != beforeBalance + amount) revert InexactTransfer();
        balanceOfOwner[msg.sender] += amount;
        totalLiabilities += amount;
        emit Deposited(msg.sender, amount);
    }

    // Remains available even when paused by the owner.
    function withdraw(uint256 amount) external nonReentrant {
        if (amount == 0) revert InvalidTerms();
        if (amount > balanceOfOwner[msg.sender]) revert InsufficientBalance();
        _debitAndTransfer(msg.sender, msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    function setFrozen(bool value) external {
        frozen[msg.sender] = value;
        emit OwnerFrozen(msg.sender, value);
    }

    function grant(
        address agent,
        uint64 expiry,
        uint256 perPayment,
        uint256 aggregateCap,
        uint256 dailyCap,
        address[] calldata recipients
    ) external {
        if (frozen[msg.sender]) revert Frozen();
        if (
            agent == address(0) || agent == msg.sender || agent == address(this) || expiry <= block.timestamp
                || expiry > block.timestamp + MAX_GRANT_DURATION || perPayment == 0 || perPayment > dailyCap
                || dailyCap > aggregateCap || recipients.length == 0 || recipients.length > MAX_RECIPIENTS
        ) revert InvalidPolicy();

        uint64 epoch = policies[msg.sender][agent].epoch + 1;
        policies[msg.sender][agent] = Policy(epoch, expiry, _day(), perPayment, aggregateCap, dailyCap, 0, 0, true);
        for (uint256 i; i < recipients.length; ++i) {
            address recipient = recipients[i];
            if (
                recipient == address(0) || recipient == address(this) || recipient == msg.sender || recipient == agent
                    || recipientEpoch[msg.sender][agent][recipient] == epoch
            ) revert InvalidPolicy();
            recipientEpoch[msg.sender][agent][recipient] = epoch;
        }
        emit PolicyGranted(msg.sender, agent, epoch, expiry, perPayment, aggregateCap, dailyCap, recipients);
    }

    function revoke(address agent) external {
        Policy storage p = policies[msg.sender][agent];
        if (!p.active) revert NotAuthorized();
        p.active = false;
        ++p.epoch;
        emit PolicyRevoked(msg.sender, agent, p.epoch);
    }

    function getPolicy(address owner, address agent)
        external
        view
        returns (
            uint64 epoch,
            uint64 expiry,
            uint256 perPayment,
            uint256 aggregateCap,
            uint256 dailyCap,
            uint256 spent,
            bool active
        )
    {
        Policy storage p = policies[owner][agent];
        return (p.epoch, p.expiry, p.perPayment, p.aggregateCap, p.dailyCap, p.spent, p.active);
    }

    function allowed(address owner, address agent, address recipient) public view returns (bool) {
        Policy storage p = policies[owner][agent];
        return
            p.active && p.expiry > block.timestamp && !frozen[owner]
                && recipientEpoch[owner][agent][recipient] == p.epoch;
    }

    /// @return Effective maximum for one additional payment; recipient still must pass allowed().
    function remaining(address owner, address agent) external view returns (uint256) {
        Policy storage p = policies[owner][agent];
        if (!p.active || p.expiry <= block.timestamp || frozen[owner]) return 0;
        return _min(p.perPayment, _min(p.aggregateCap - p.spent, _min(_dayLeft(p), balanceOfOwner[owner])));
    }

    function pay(
        address owner,
        address recipient,
        uint256 amount,
        bytes32 paymentRef,
        uint64 expectedEpoch,
        uint64 deadline
    ) external nonReentrant {
        if (amount == 0 || paymentRef == bytes32(0) || deadline <= block.timestamp) {
            revert InvalidTerms();
        }
        if (frozen[owner]) revert Frozen();
        Policy storage p = policies[owner][msg.sender];
        if (!p.active || p.epoch != expectedEpoch || p.expiry <= block.timestamp) revert NotAuthorized();
        if (!allowed(owner, msg.sender, recipient)) revert DeniedRecipient();
        if (paidRef[owner][paymentRef]) revert AlreadyPaid();
        if (amount > p.perPayment || amount > p.aggregateCap - p.spent || amount > _dayLeft(p)) revert ExceedsCap();
        if (amount > balanceOfOwner[owner]) revert InsufficientBalance();

        uint64 day = _day();
        if (p.utcDay != day) {
            p.utcDay = day;
            p.daySpent = 0;
        }
        p.spent += amount;
        p.daySpent += amount;
        paidRef[owner][paymentRef] = true;
        _debitAndTransfer(owner, recipient, amount);
        emit AgentPaid(owner, msg.sender, recipient, amount, paymentRef, expectedEpoch);
    }

    function _debitAndTransfer(address owner, address recipient, uint256 amount) private {
        balanceOfOwner[owner] -= amount;
        totalLiabilities -= amount;
        uint256 beforeVault = token.balanceOf(address(this));
        uint256 beforeRecipient = token.balanceOf(recipient);
        token.safeTransfer(recipient, amount);
        if (
            token.balanceOf(address(this)) != beforeVault - amount
                || token.balanceOf(recipient) != beforeRecipient + amount
        ) {
            revert InexactTransfer();
        }
    }

    function _dayLeft(Policy storage p) private view returns (uint256) {
        return p.dailyCap - (_day() == p.utcDay ? p.daySpent : 0);
    }

    function _day() private view returns (uint64) {
        return uint64(block.timestamp / 1 days);
    }

    function _min(uint256 a, uint256 b) private pure returns (uint256) {
        return a < b ? a : b;
    }
}
