// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ISettlarkToken} from "./interfaces/ISettlarkToken.sol";
import {ChainGuard} from "./libraries/ChainGuard.sol";

/// @title SettlarkCheckout
/// @notice Direct invoice and checkout payments. The contract does not custody merchant funds.
///         The stored amount is the only amount that can settle a payment id.
/// @dev Gasless mode binds the EIP-3009 nonce to the payment id. This is SETTLARK checkout, not a third-party processor.
contract SettlarkCheckout is ReentrancyGuard {
    using SafeERC20 for ISettlarkToken;

    uint256 public constant MAX_AUTH_WINDOW = 1 hours;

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

    constructor(address token_) {
        ChainGuard.assertAllowed();
        token = ISettlarkToken(token_);
        if (token.decimals() != 6) revert FeeOnTransfer();
    }

    function create(bytes32 paymentId, address expectedPayer, uint256 amount, uint64 expiry, bytes32 termsHash)
        external
    {
        if (invoices[paymentId].merchant != address(0)) revert PaymentExists();
        if (amount == 0) revert ZeroAmount();
        if (termsHash == bytes32(0)) revert BadTerms();
        if (expiry <= block.timestamp) revert Expired();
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
        emit InvoiceCreated(paymentId, msg.sender, expectedPayer, amount, expiry, termsHash);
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

    function pay(bytes32 paymentId) external nonReentrant {
        Invoice storage inv = invoices[paymentId];
        _beforePay(inv, msg.sender);
        inv.paid = true;
        inv.payer = msg.sender;
        _transferExact(msg.sender, inv.merchant, inv.amount);
        emit Paid(paymentId, msg.sender, inv.merchant, inv.amount, inv.termsHash);
    }

    /// @dev The EIP-3009 nonce must equal authorizationNonce(paymentId). The signed value must equal the stored amount.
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

    function authorizationNonce(bytes32 paymentId) public pure returns (bytes32) {
        return keccak256(abi.encode(keccak256("SETTLARK_CHECKOUT_AUTH_V1"), paymentId));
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
