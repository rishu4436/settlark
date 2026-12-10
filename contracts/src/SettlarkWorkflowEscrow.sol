// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ISettlarkToken} from "./interfaces/ISettlarkToken.sol";
import {ChainGuard} from "./libraries/ChainGuard.sol";

/// @title SettlarkWorkflowEscrow
/// @notice Order-scoped escrow with allowlists, margin, expiry and agent revocation.
///         This is SETTLARK scoped authorization. It is not native ERC-4337, a session key standard, or a paymaster.
/// @dev Deferred settlement pays every row atomically. Prepaid spend is irreversible and reduces the refundable balance.
///
/// Money model (all values are token base units, integer only):
///   gross = providerCost + fee + merchantNet + refund, where providerCost includes any prepaid `spend`.
///   Aggregate provider cost (spent + reserved + any new reservation or provider row) can never exceed
///   `maxProviderCost`; this is enforced at reservation time, not only at settlement.
///   Margin denominator is the CHARGED amount (gross - refund): merchantNet * 10000 >= charged * minMarginBps.
///   Because funding requires (gross - maxProviderCost - fee) * 10000 >= gross * minMarginBps, a settlement
///   with refund == 0 is always feasible after any permitted prepaid spend.
///
/// Order identity: the storage key is orderIdOf(payer, orderRef) — payer-scoped and domain separated with
/// chain id and this contract address, so nobody can squat or substitute another payer's order id.
///
/// Delivery: settlement records deliveryCommitment(orderId, outputHash, receiptHash), binding the commitment to
/// the order, its workflow hash and policy version. The commitment proves WHICH output the settling party accepted;
/// it does not prove the semantic correctness of that output. Off-chain verification is documented in docs/SECURITY.md.
contract SettlarkWorkflowEscrow is ReentrancyGuard {
    using SafeERC20 for ISettlarkToken;

    uint256 public constant BPS = 10_000;
    uint256 public constant MAX_PARTIES = 8;
    uint256 public constant MAX_AUTH_WINDOW = 1 hours;
    uint256 public constant MAX_ORDER_LIFETIME = 30 days;
    bytes32 public constant ORDER_DOMAIN = keccak256("SETTLARK_ESCROW_ORDER_V2");
    bytes32 public constant FUND_DOMAIN = keccak256("SETTLARK_ESCROW_FUND_V2");
    bytes32 public constant DELIVERY_DOMAIN = keccak256("SETTLARK_ESCROW_DELIVERY_V2");

    enum Status {
        None,
        Funded,
        Running,
        Settled,
        Refunded,
        Partial
    }

    enum RowKind {
        Provider,
        Fee,
        Merchant
    }

    struct Terms {
        address payer;
        address merchant;
        address agent;
        address feeRecipient;
        uint256 grossPrice;
        uint256 maxProviderCost;
        uint256 platformFee;
        uint256 maxPerAction;
        uint16 minMarginBps;
        uint64 expiry;
        uint64 policyVersion;
        bytes32 workflowHash;
        bytes32 recipientsHash;
    }

    struct RecipientCap {
        address account;
        uint256 cap;
    }

    struct Order {
        Terms terms;
        Status status;
        uint256 spent;
        uint256 reserved;
        uint256 refunded;
        bool agentRevoked;
        bytes32 deliveryHash;
    }

    struct SettlementRow {
        address recipient;
        uint256 amount;
        RowKind kind;
    }

    ISettlarkToken public immutable token;
    address public guardian;
    bool public paused;
    uint256 public totalLiabilities;

    mapping(bytes32 orderId => Order) public orders;
    mapping(bytes32 orderId => mapping(address account => uint256 cap)) public capOf;
    mapping(bytes32 orderId => mapping(address account => uint256 amount)) public paidTo;
    mapping(bytes32 orderId => mapping(address account => uint256 amount)) public reservedFor;
    mapping(bytes32 orderId => address[]) private _recipients;
    mapping(bytes32 orderId => mapping(uint256 nonce => bool used)) public actionNonceUsed;

    event OrderOpened(bytes32 indexed orderId, bytes32 indexed orderRef, address indexed payer, bytes32 recipientsHash);
    event OrderFunded(
        bytes32 indexed orderId,
        address indexed payer,
        address indexed merchant,
        address agent,
        uint256 grossPrice,
        uint256 maxProviderCost,
        uint256 platformFee,
        uint16 minMarginBps,
        uint64 expiry,
        uint64 policyVersion,
        bytes32 workflowHash
    );
    event OrderSettled(
        bytes32 indexed orderId,
        uint256 providerCost,
        uint256 fee,
        uint256 merchantNet,
        uint256 refundAmount,
        bytes32 deliveryHash,
        bytes32 outputHash,
        bytes32 receiptHash
    );
    event OrderRefunded(bytes32 indexed orderId, address indexed payer, uint256 refundAmount, uint256 spentKept);
    event Reserved(bytes32 indexed orderId, address indexed recipient, uint256 amount, uint256 nonce);
    event Spent(bytes32 indexed orderId, address indexed recipient, uint256 amount);
    event ReserveReleased(bytes32 indexed orderId, address indexed recipient, uint256 amount);
    event AgentRevoked(bytes32 indexed orderId, address indexed payer);
    event Paused(address account);
    event Unpaused(address account);
    event GuardianTransferred(address indexed previous, address indexed next);

    error Unauthorized();
    error OrderExists();
    error UnknownOrder();
    error BadStatus();
    error ZeroAddress();
    error ZeroAmount();
    error BadCaps();
    error BadRows();
    error BadDelivery();
    error DuplicateRecipient();
    error NotAllowlisted();
    error OverRecipientCap();
    error OverProviderCap();
    error OverPerAction();
    error BadFee();
    error BadTotals();
    error Margin();
    error Infeasible();
    error Expired();
    error NotExpired();
    error Revoked();
    error ReservedOutstanding();
    error InsufficientReserve();
    error NonceUsed();
    error EnforcedPause();
    error BadWindow();
    error FeeOnTransfer();
    error NativeRejected();
    error BadExpiry();
    error BadPolicy();

    modifier onlyGuardian() {
        if (msg.sender != guardian) revert Unauthorized();
        _;
    }

    constructor(address token_, address guardian_) {
        ChainGuard.assertAllowed();
        if (guardian_ == address(0)) revert ZeroAddress();
        token = ISettlarkToken(token_);
        if (token.decimals() != 6) revert FeeOnTransfer();
        guardian = guardian_;
    }

    receive() external payable {
        revert NativeRejected();
    }

    /// @notice Fund an order from the payer wallet. Returns the canonical payer-scoped order id.
    function fund(bytes32 orderRef, Terms calldata terms, RecipientCap[] calldata caps)
        external
        nonReentrant
        returns (bytes32 orderId)
    {
        if (msg.sender != terms.payer) revert Unauthorized();
        orderId = orderIdOf(terms.payer, orderRef);
        _open(orderId, orderRef, terms, caps);
        _pull(terms.payer, terms.grossPrice);
        emit OrderFunded(
            orderId,
            terms.payer,
            terms.merchant,
            terms.agent,
            terms.grossPrice,
            terms.maxProviderCost,
            terms.platformFee,
            terms.minMarginBps,
            terms.expiry,
            terms.policyVersion,
            terms.workflowHash
        );
    }

    /// @notice Relayed funding. The EIP-3009 nonce must be authorizationNonce(orderRef, terms, caps), which binds
    ///         chain, escrow, payer-scoped order id, every term and the recipient caps hash.
    function fundWithAuthorization(
        bytes32 orderRef,
        Terms calldata terms,
        RecipientCap[] calldata caps,
        uint256 validAfter,
        uint256 validBefore,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant returns (bytes32 orderId) {
        if (validBefore <= validAfter || validBefore - validAfter > MAX_AUTH_WINDOW) revert BadWindow();
        if (block.timestamp <= validAfter || block.timestamp >= validBefore) revert BadWindow();
        orderId = orderIdOf(terms.payer, orderRef);
        _open(orderId, orderRef, terms, caps);
        _receive(
            terms.payer, terms.grossPrice, validAfter, validBefore, authorizationNonce(orderRef, terms, caps), v, r, s
        );
        emit OrderFunded(
            orderId,
            terms.payer,
            terms.merchant,
            terms.agent,
            terms.grossPrice,
            terms.maxProviderCost,
            terms.platformFee,
            terms.minMarginBps,
            terms.expiry,
            terms.policyVersion,
            terms.workflowHash
        );
    }

    /// @notice Reserve provider budget before prepaid work. Enforces the aggregate provider cap, the per-action
    ///         limit and the recipient cap at authorization time.
    function reserve(bytes32 orderId, address recipient, uint256 amount, uint256 nonce) external nonReentrant {
        Order storage o = _active(orderId);
        if (paused) revert EnforcedPause();
        _agentOrPayer(o);
        if (actionNonceUsed[orderId][nonce]) revert NonceUsed();
        if (amount == 0) revert ZeroAmount();
        if (amount > o.terms.maxPerAction) revert OverPerAction();
        if (recipient == o.terms.merchant || recipient == o.terms.feeRecipient || recipient == o.terms.payer) {
            revert NotAllowlisted();
        }
        // Aggregate provider cap at the point of authorization (audit finding 4.1).
        if (o.spent + o.reserved + amount > o.terms.maxProviderCost) revert OverProviderCap();
        _consumeCap(orderId, recipient, amount);
        actionNonceUsed[orderId][nonce] = true;
        o.reserved += amount;
        reservedFor[orderId][recipient] += amount;
        if (o.status == Status.Funded) o.status = Status.Running;
        emit Reserved(orderId, recipient, amount, nonce);
    }

    /// @notice Irreversibly pay part of a reservation to its provider. Cannot exceed the reservation, so it cannot
    ///         exceed the aggregate provider cap, the per-action limit, or the recipient cap.
    function spend(bytes32 orderId, address recipient, uint256 amount) external nonReentrant {
        Order storage o = _active(orderId);
        if (paused) revert EnforcedPause();
        _agentOrPayer(o);
        if (amount == 0 || reservedFor[orderId][recipient] < amount) revert InsufficientReserve();
        reservedFor[orderId][recipient] -= amount;
        o.reserved -= amount;
        o.spent += amount;
        paidTo[orderId][recipient] += amount;
        totalLiabilities -= amount;
        token.safeTransfer(recipient, amount);
        emit Spent(orderId, recipient, amount);
    }

    /// @notice Release unused reservation. After expiry anyone may release; this only frees budget.
    function release(bytes32 orderId, address recipient, uint256 amount) external nonReentrant {
        Order storage o = _active(orderId);
        bool expired = block.timestamp > o.terms.expiry;
        if (!expired) _agentOrPayer(o);
        if (amount == 0 || reservedFor[orderId][recipient] < amount) revert InsufficientReserve();
        reservedFor[orderId][recipient] -= amount;
        o.reserved -= amount;
        emit ReserveReleased(orderId, recipient, amount);
    }

    /// @notice Atomic settlement. Rows cover only the funds still held for this order (gross - spent - refunded).
    ///         Prepaid spend counts toward provider cost and margin. Every row is checked against immutable terms.
    function settle(
        bytes32 orderId,
        SettlementRow[] calldata rows,
        uint256 refundAmount,
        bytes32 outputHash,
        bytes32 receiptHash
    ) external nonReentrant {
        Order storage o = _active(orderId);
        if (paused) revert EnforcedPause();
        _agentOrPayer(o);
        if (o.reserved != 0) revert ReservedOutstanding();
        if (outputHash == bytes32(0) || receiptHash == bytes32(0)) revert BadDelivery();
        if (rows.length == 0 || rows.length > MAX_PARTIES) revert BadRows();

        uint256 providerRows;
        uint256 feeRows;
        uint256 merchantRows;
        for (uint256 i; i < rows.length; ++i) {
            if (rows[i].amount == 0) revert ZeroAmount();
            for (uint256 j; j < i; ++j) {
                if (rows[j].recipient == rows[i].recipient) revert DuplicateRecipient();
            }
            if (rows[i].kind == RowKind.Provider) {
                if (
                    rows[i].recipient == o.terms.merchant || rows[i].recipient == o.terms.feeRecipient
                        || rows[i].recipient == o.terms.payer
                ) {
                    revert NotAllowlisted();
                }
                providerRows += rows[i].amount;
            } else if (rows[i].kind == RowKind.Fee) {
                if (rows[i].recipient != o.terms.feeRecipient) revert BadFee();
                feeRows += rows[i].amount;
            } else if (rows[i].kind == RowKind.Merchant) {
                if (rows[i].recipient != o.terms.merchant) revert Unauthorized();
                merchantRows += rows[i].amount;
            } else {
                revert BadRows();
            }
            _consumeCap(orderId, rows[i].recipient, rows[i].amount);
        }

        uint256 providerCost = o.spent + providerRows;
        uint256 remaining = o.terms.grossPrice - o.spent - o.refunded;
        if (providerRows + feeRows + merchantRows + refundAmount != remaining) revert BadTotals();
        if (feeRows != o.terms.platformFee) revert BadFee();
        if (providerCost > o.terms.maxProviderCost) revert OverProviderCap();
        uint256 charged = providerCost + feeRows + merchantRows;
        if (charged == 0 || merchantRows * BPS < charged * uint256(o.terms.minMarginBps)) revert Margin();

        bytes32 deliveryHash = deliveryCommitment(orderId, outputHash, receiptHash);
        for (uint256 i; i < rows.length; ++i) {
            paidTo[orderId][rows[i].recipient] += rows[i].amount;
        }
        o.refunded += refundAmount;
        o.status = Status.Settled;
        o.deliveryHash = deliveryHash;
        totalLiabilities -= remaining;

        for (uint256 i; i < rows.length; ++i) {
            token.safeTransfer(rows[i].recipient, rows[i].amount);
        }
        if (refundAmount > 0) token.safeTransfer(o.terms.payer, refundAmount);
        emit OrderSettled(
            orderId, providerCost, feeRows, merchantRows, refundAmount, deliveryHash, outputHash, receiptHash
        );
    }

    /// @notice Payer cancellation before expiry (disclosed policy: unspent funds return, prepaid spend is kept).
    ///         After expiry anyone may trigger the refund; funds only ever go to the payer.
    function refund(bytes32 orderId) external nonReentrant {
        Order storage o = _active(orderId);
        if (block.timestamp <= o.terms.expiry && msg.sender != o.terms.payer) revert Unauthorized();
        if (o.reserved != 0) revert ReservedOutstanding();
        _refund(orderId);
    }

    function refundExpired(bytes32 orderId) external nonReentrant {
        Order storage o = _active(orderId);
        if (block.timestamp <= o.terms.expiry) revert NotExpired();
        address[] storage recipients = _recipients[orderId];
        for (uint256 i; i < recipients.length; ++i) {
            uint256 amount = reservedFor[orderId][recipients[i]];
            if (amount > 0) {
                reservedFor[orderId][recipients[i]] = 0;
                o.reserved -= amount;
                emit ReserveReleased(orderId, recipients[i], amount);
            }
        }
        _refund(orderId);
    }

    /// @notice On-chain agent revocation. Only the payer. Recovery (refund/settle by payer) remains available.
    function revokeAgent(bytes32 orderId) external {
        Order storage o = _active(orderId);
        if (msg.sender != o.terms.payer) revert Unauthorized();
        if (o.agentRevoked) revert Revoked();
        o.agentRevoked = true;
        emit AgentRevoked(orderId, msg.sender);
    }

    function pause() external onlyGuardian {
        paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyGuardian {
        paused = false;
        emit Unpaused(msg.sender);
    }

    function transferGuardian(address next) external onlyGuardian {
        if (next == address(0)) revert ZeroAddress();
        emit GuardianTransferred(guardian, next);
        guardian = next;
    }

    function hashCaps(RecipientCap[] calldata caps) public pure returns (bytes32) {
        return keccak256(abi.encode(caps));
    }

    /// @notice Canonical payer-scoped order id (domain separated by chain and contract).
    function orderIdOf(address payer, bytes32 orderRef) public view returns (bytes32) {
        return keccak256(abi.encode(ORDER_DOMAIN, block.chainid, address(this), payer, orderRef));
    }

    /// @notice Delivery commitment bound to the order, its workflow hash and policy version.
    function deliveryCommitment(bytes32 orderId, bytes32 outputHash, bytes32 receiptHash)
        public
        view
        returns (bytes32)
    {
        Terms storage t = orders[orderId].terms;
        return keccak256(
            abi.encode(
                DELIVERY_DOMAIN,
                block.chainid,
                address(this),
                orderId,
                t.workflowHash,
                t.policyVersion,
                outputHash,
                receiptHash
            )
        );
    }

    function authorizationNonce(bytes32 orderRef, Terms calldata terms, RecipientCap[] calldata caps)
        public
        view
        returns (bytes32)
    {
        bytes32 termsHash = keccak256(abi.encode(terms));
        return keccak256(
            abi.encode(
                FUND_DOMAIN, block.chainid, address(this), orderIdOf(terms.payer, orderRef), termsHash, hashCaps(caps)
            )
        );
    }

    function statusOf(bytes32 orderId) external view returns (Status) {
        return orders[orderId].status;
    }

    function termsOf(bytes32 orderId) external view returns (Terms memory) {
        return orders[orderId].terms;
    }

    /// @notice Snapshot used by the worker before signing anything.
    function stateOf(bytes32 orderId)
        external
        view
        returns (
            Status status,
            uint256 spent,
            uint256 reserved,
            uint256 refunded,
            bool agentRevoked,
            bytes32 deliveryHash
        )
    {
        Order storage o = orders[orderId];
        return (o.status, o.spent, o.reserved, o.refunded, o.agentRevoked, o.deliveryHash);
    }

    function recipientsOf(bytes32 orderId) external view returns (address[] memory) {
        return _recipients[orderId];
    }

    function available(bytes32 orderId) external view returns (uint256) {
        Order storage o = orders[orderId];
        if (o.status != Status.Funded && o.status != Status.Running) return 0;
        return o.terms.grossPrice - o.spent - o.reserved - o.refunded;
    }

    function _open(bytes32 orderId, bytes32 orderRef, Terms calldata terms, RecipientCap[] calldata caps) private {
        if (paused) revert EnforcedPause();
        if (orderRef == bytes32(0)) revert BadPolicy();
        if (orders[orderId].status != Status.None) revert OrderExists();
        if (terms.recipientsHash != hashCaps(caps)) revert BadCaps();
        _validate(terms, caps);
        for (uint256 i; i < caps.length; ++i) {
            capOf[orderId][caps[i].account] = caps[i].cap;
            _recipients[orderId].push(caps[i].account);
        }
        Terms memory stored = terms;
        orders[orderId].terms = stored;
        orders[orderId].status = Status.Funded;
        totalLiabilities += terms.grossPrice;
        emit OrderOpened(orderId, orderRef, terms.payer, terms.recipientsHash);
    }

    function _validate(Terms calldata terms, RecipientCap[] calldata caps) private view {
        if (
            terms.payer == address(0) || terms.merchant == address(0) || terms.agent == address(0)
                || terms.feeRecipient == address(0)
        ) revert ZeroAddress();
        if (terms.merchant == terms.feeRecipient || terms.payer == terms.merchant || terms.payer == terms.feeRecipient)
        {
            revert BadCaps();
        }
        if (terms.grossPrice == 0 || terms.maxPerAction == 0) revert ZeroAmount();
        if (terms.workflowHash == bytes32(0) || terms.policyVersion == 0) revert BadPolicy();
        if (terms.minMarginBps > BPS) revert Infeasible();
        if (terms.expiry <= block.timestamp) revert Expired();
        if (terms.expiry > block.timestamp + MAX_ORDER_LIFETIME) revert BadExpiry();
        if (terms.grossPrice < terms.maxProviderCost + terms.platformFee) revert Infeasible();
        if (terms.maxPerAction > terms.maxProviderCost) revert Infeasible();
        uint256 minNet = terms.grossPrice - terms.maxProviderCost - terms.platformFee;
        if (minNet * BPS < terms.grossPrice * uint256(terms.minMarginBps)) revert Infeasible();
        if (caps.length == 0 || caps.length > MAX_PARTIES) revert BadCaps();
        bool merchantOk;
        bool feeOk;
        for (uint256 i; i < caps.length; ++i) {
            if (caps[i].account == address(0) || caps[i].cap == 0) revert BadCaps();
            if (caps[i].account == terms.payer) revert BadCaps();
            for (uint256 j; j < i; ++j) {
                if (caps[j].account == caps[i].account) revert DuplicateRecipient();
            }
            if (caps[i].account == terms.merchant) {
                merchantOk = true;
                if (caps[i].cap < terms.grossPrice - terms.platformFee) revert BadCaps();
            } else if (caps[i].account == terms.feeRecipient) {
                feeOk = true;
                if (caps[i].cap != terms.platformFee) revert BadCaps();
            } else if (caps[i].cap > terms.maxProviderCost) {
                revert BadCaps();
            }
        }
        if (!merchantOk) revert BadCaps();
        // A zero-fee policy must not list a fee recipient cap; a nonzero fee must.
        if (terms.platformFee == 0 ? feeOk : !feeOk) revert BadFee();
    }

    function _active(bytes32 orderId) private view returns (Order storage o) {
        o = orders[orderId];
        if (o.status == Status.None) revert UnknownOrder();
        if (o.status != Status.Funded && o.status != Status.Running) revert BadStatus();
    }

    function _agentOrPayer(Order storage o) private view {
        if (block.timestamp > o.terms.expiry) revert Expired();
        if (msg.sender == o.terms.payer) return;
        if (msg.sender == o.terms.agent && !o.agentRevoked) return;
        if (msg.sender == o.terms.agent && o.agentRevoked) revert Revoked();
        revert Unauthorized();
    }

    function _consumeCap(bytes32 orderId, address recipient, uint256 amount) private view {
        uint256 cap = capOf[orderId][recipient];
        if (cap == 0) revert NotAllowlisted();
        if (paidTo[orderId][recipient] + reservedFor[orderId][recipient] + amount > cap) revert OverRecipientCap();
    }

    function _receive(
        address from,
        uint256 amount,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) private {
        uint256 beforeBal = token.balanceOf(address(this));
        token.receiveWithAuthorization(from, address(this), amount, validAfter, validBefore, nonce, v, r, s);
        if (token.balanceOf(address(this)) - beforeBal != amount) revert FeeOnTransfer();
    }

    function _pull(address from, uint256 amount) private {
        uint256 beforeBal = token.balanceOf(address(this));
        token.safeTransferFrom(from, address(this), amount);
        if (token.balanceOf(address(this)) - beforeBal != amount) revert FeeOnTransfer();
    }

    function _refund(bytes32 orderId) private {
        Order storage o = orders[orderId];
        uint256 amount = o.terms.grossPrice - o.spent - o.refunded;
        o.refunded += amount;
        o.status = o.spent == 0 ? Status.Refunded : Status.Partial;
        totalLiabilities -= amount;
        if (amount > 0) token.safeTransfer(o.terms.payer, amount);
        emit OrderRefunded(orderId, o.terms.payer, amount, o.spent);
    }
}
