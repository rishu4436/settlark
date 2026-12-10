// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ISettlarkToken} from "./interfaces/ISettlarkToken.sol";
import {ChainGuard} from "./libraries/ChainGuard.sol";

/// @title SettlarkClaimEscrow
/// @notice Recipient-bound claim links. The secret preimage is not enough: msg.sender must be the committed recipient.
///         Unrestricted bearer claims are intentionally unsupported.
/// @dev claimId = claimIdOf(funder, claimRef) is funder-scoped (no squatting). The secret commitment is
///      secretHashOf(claimId, recipient, secret), so a leaked hash from one claim cannot be replayed on another.
contract SettlarkClaimEscrow is ReentrancyGuard {
    using SafeERC20 for ISettlarkToken;

    struct Claim {
        address funder;
        address recipient;
        uint256 amount;
        uint64 expiry;
        bytes32 secretHash;
        bool claimed;
        bool refunded;
    }

    bytes32 public constant CLAIM_DOMAIN = keccak256("SETTLARK_CLAIM_V2");
    bytes32 public constant SECRET_DOMAIN = keccak256("SETTLARK_CLAIM_SECRET_V2");
    uint256 public constant MAX_CLAIM_LIFETIME = 90 days;

    ISettlarkToken public immutable token;
    uint256 public totalLiabilities;
    mapping(bytes32 claimId => Claim) public claims;

    event ClaimCreated(
        bytes32 indexed claimId,
        address indexed funder,
        address indexed recipient,
        uint256 amount,
        uint64 expiry,
        bytes32 claimRef,
        bytes32 secretHash
    );
    event Claimed(bytes32 indexed claimId, address indexed recipient, uint256 amount);
    event ClaimRefunded(bytes32 indexed claimId, address indexed funder, uint256 amount);

    error Exists();
    error Unknown();
    error Closed();
    error ZeroAddress();
    error ZeroAmount();
    error BadSecret();
    error NotRecipient();
    error Expired();
    error NotExpired();
    error FeeOnTransfer();

    constructor(address token_) {
        ChainGuard.assertAllowed();
        token = ISettlarkToken(token_);
        if (token.decimals() != 6) revert FeeOnTransfer();
    }

    function claimIdOf(address funder, bytes32 claimRef) public view returns (bytes32) {
        return keccak256(abi.encode(CLAIM_DOMAIN, block.chainid, address(this), funder, claimRef));
    }

    function secretHashOf(bytes32 claimId, address recipient, bytes32 secret) public pure returns (bytes32) {
        return keccak256(abi.encode(SECRET_DOMAIN, claimId, recipient, secret));
    }

    function create(bytes32 claimRef, address recipient, uint256 amount, uint64 expiry, bytes32 secretHash)
        external
        nonReentrant
        returns (bytes32 claimId)
    {
        claimId = claimIdOf(msg.sender, claimRef);
        if (claims[claimId].funder != address(0)) revert Exists();
        if (recipient == address(0)) revert ZeroAddress();
        if (recipient == msg.sender) revert NotRecipient();
        if (amount == 0 || secretHash == bytes32(0) || claimRef == bytes32(0)) revert ZeroAmount();
        if (expiry <= block.timestamp) revert Expired();
        if (expiry > block.timestamp + MAX_CLAIM_LIFETIME) revert Expired();
        claims[claimId] = Claim({
            funder: msg.sender,
            recipient: recipient,
            amount: amount,
            expiry: expiry,
            secretHash: secretHash,
            claimed: false,
            refunded: false
        });
        totalLiabilities += amount;
        uint256 beforeBal = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        if (token.balanceOf(address(this)) - beforeBal != amount) revert FeeOnTransfer();
        emit ClaimCreated(claimId, msg.sender, recipient, amount, expiry, claimRef, secretHash);
    }

    function claim(bytes32 claimId, bytes32 secret) external nonReentrant {
        Claim storage c = claims[claimId];
        if (c.funder == address(0)) revert Unknown();
        if (c.claimed || c.refunded) revert Closed();
        if (block.timestamp > c.expiry) revert Expired();
        if (msg.sender != c.recipient) revert NotRecipient();
        if (secretHashOf(claimId, msg.sender, secret) != c.secretHash) revert BadSecret();
        c.claimed = true;
        totalLiabilities -= c.amount;
        token.safeTransfer(c.recipient, c.amount);
        emit Claimed(claimId, c.recipient, c.amount);
    }

    /// @notice After expiry anyone may trigger the refund. Funds return only to the funder.
    function refund(bytes32 claimId) external nonReentrant {
        Claim storage c = claims[claimId];
        if (c.funder == address(0)) revert Unknown();
        if (c.claimed || c.refunded) revert Closed();
        if (block.timestamp <= c.expiry) revert NotExpired();
        c.refunded = true;
        totalLiabilities -= c.amount;
        token.safeTransfer(c.funder, c.amount);
        emit ClaimRefunded(claimId, c.funder, c.amount);
    }
}
