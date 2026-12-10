// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ISettlarkToken} from "./interfaces/ISettlarkToken.sol";
import {ChainGuard} from "./libraries/ChainGuard.sol";

/// @title SettlarkCheckout
/// @notice Direct invoice and checkout payments. The contract does not custody merchant funds.
/// @dev Payment ids are merchant-scoped: paymentId = paymentIdOf(merchant, paymentRef), domain separated with chain id
///      and this contract. A third party therefore cannot squat or pre-register a merchant's id. Terms are immutable
///      after creation and the payer passes the amount and terms hash they reviewed, so the payment cannot be
///      substituted for different merchant, amount or terms. Direct wallet `pay` is the supported baseline; the
///      EIP-3009 relayed path is optional and only enabled in the UI once a relayer is configured and verified.
contract SettlarkCheckout is ReentrancyGuard {
    using SafeERC20 for ISettlarkToken;

    uint256 public constant MAX_AUTH_WINDOW = 1 hours;
    bytes32 public constant PAYMENT_DOMAIN = keccak256("SETTLARK_CHECKOUT_PAYMENT_V2");
    bytes32 public constant AUTH_DOMAIN = keccak256("SETTLARK_CHECKOUT_AUTH_V2");

    struct Invoice {
        address merchant;
        address expectedPayer;
        uint256 amount;
        uint64 expiry;
        bytes32 termsHash;
        address payer;
        bool paid;
        bool cancelled;
    }

    ISettlarkToken public immutable token;

    mapping(bytes32 paymentId => Invoice) public invoices;

    event InvoiceCreated(
        bytes32 indexed paymentId,
        address indexed merchant,
        bytes32 indexed paymentRef,
        address expectedPayer,
        uint256 amount,
        uint64 expiry,
        bytes32 termsHash
    );
    event Paid(
        bytes32 indexed paymentId, address indexed payer, address indexed merchant, uint256 amount, bytes32 termsHash
    );
    event Cancelled(bytes32 indexed paymentId, address indexed merchant);

    error UnknownPayment();
    error PaymentExists();
    error ZeroAmount();
    error BadTerms();
    error Expired();
    error AlreadyPaid();
    error IsCancelled();
    error UnexpectedPayer();
    error NotMerchant();
    error BadWindow();
    error FeeOnTransfer();
    error TermsMismatch();

    constructor(address token_) {
        ChainGuard.assertAllowed();
        token = ISettlarkToken(token_);
        if (token.decimals() != 6) revert FeeOnTransfer();
    }

    function paymentIdOf(address merchant, bytes32 paymentRef) public view returns (bytes32) {
        return keccak256(abi.encode(PAYMENT_DOMAIN, block.chainid, address(this), merchant, paymentRef));
    }

    /// @notice Register immutable invoice terms. The caller is the merchant and payee.
    function create(bytes32 paymentRef, address expectedPayer, uint256 amount, uint64 expiry, bytes32 termsHash)
        external
        returns (bytes32 paymentId)
    {
        paymentId = paymentIdOf(msg.sender, paymentRef);
        if (invoices[paymentId].merchant != address(0)) revert PaymentExists();
        if (paymentRef == bytes32(0)) revert BadTerms();
        if (amount == 0) revert ZeroAmount();
        if (termsHash == bytes32(0)) revert BadTerms();
        if (expiry <= block.timestamp) revert Expired();
        if (expectedPayer == msg.sender) revert UnexpectedPayer();
        invoices[paymentId] = Invoice({
            merchant: msg.sender,
            expectedPayer: expectedPayer,
            amount: amount,
            expiry: expiry,
            termsHash: termsHash,
            payer: address(0),
            paid: false,
            cancelled: false
        });
        emit InvoiceCreated(paymentId, msg.sender, paymentRef, expectedPayer, amount, expiry, termsHash);
    }

    function cancel(bytes32 paymentId) external {
        Invoice storage inv = invoices[paymentId];
        if (inv.merchant == address(0)) revert UnknownPayment();
        if (msg.sender != inv.merchant) revert NotMerchant();
        if (inv.paid) revert AlreadyPaid();
        if (inv.cancelled) revert IsCancelled();
        inv.cancelled = true;
        emit Cancelled(paymentId, msg.sender);
    }

    /// @notice Pay from the connected wallet. The payer states the merchant, amount and terms they reviewed.
    function pay(bytes32 paymentId, address merchant, uint256 amount, bytes32 termsHash) external nonReentrant {
        Invoice storage inv = invoices[paymentId];
        _beforePay(inv, msg.sender);
        if (inv.merchant != merchant || inv.amount != amount || inv.termsHash != termsHash) revert TermsMismatch();
        inv.paid = true;
        inv.payer = msg.sender;
        _transferExact(msg.sender, inv.merchant, inv.amount);
        emit Paid(paymentId, msg.sender, inv.merchant, inv.amount, inv.termsHash);
    }

    /// @dev The EIP-3009 nonce must equal authorizationNonce(paymentId), which binds merchant, amount, terms and
    ///      expiry. The signed value must equal the stored amount; `to` is this contract.
    function payWithAuthorization(
        bytes32 paymentId,
        address from,
        uint256 validAfter,
        uint256 validBefore,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant {
        Invoice storage inv = invoices[paymentId];
        _beforePay(inv, from);
        _checkWindow(validAfter, validBefore);
        inv.paid = true;
        inv.payer = from;
        uint256 amount = inv.amount;
        address merchant = inv.merchant;
        bytes32 termsHash = inv.termsHash;
        _receive(from, amount, validAfter, validBefore, authorizationNonce(paymentId), v, r, s);
        token.safeTransfer(merchant, amount);
        emit Paid(paymentId, from, merchant, amount, termsHash);
    }

    function authorizationNonce(bytes32 paymentId) public view returns (bytes32) {
        Invoice storage inv = invoices[paymentId];
        return keccak256(
            abi.encode(
                AUTH_DOMAIN,
                block.chainid,
                address(this),
                paymentId,
                inv.merchant,
                inv.amount,
                inv.termsHash,
                inv.expiry
            )
        );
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

    function _beforePay(Invoice storage inv, address payer) private view {
        if (inv.merchant == address(0)) revert UnknownPayment();
        if (inv.paid) revert AlreadyPaid();
        if (inv.cancelled) revert IsCancelled();
        if (block.timestamp > inv.expiry) revert Expired();
        if (inv.expectedPayer != address(0) && payer != inv.expectedPayer) revert UnexpectedPayer();
    }

    function _checkWindow(uint256 validAfter, uint256 validBefore) private view {
        if (validBefore <= validAfter || validBefore - validAfter > MAX_AUTH_WINDOW) revert BadWindow();
        if (block.timestamp <= validAfter || block.timestamp >= validBefore) revert BadWindow();
    }

    function _transferExact(address from, address to, uint256 amount) private {
        uint256 beforeBal = token.balanceOf(to);
        token.safeTransferFrom(from, to, amount);
        if (token.balanceOf(to) - beforeBal != amount) revert FeeOnTransfer();
    }
}
