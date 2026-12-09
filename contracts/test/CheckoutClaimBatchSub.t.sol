// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";
import {SettlarkCheckout} from "../src/SettlarkCheckout.sol";
import {SettlarkClaimEscrow} from "../src/SettlarkClaimEscrow.sol";
import {SettlarkBatchPayout} from "../src/SettlarkBatchPayout.sol";
import {SettlarkSubscription} from "../src/SettlarkSubscription.sol";

contract ReenterToken is MockUSD8 {
    address public target;
    bytes public payload;
    uint256 public hits;

    function arm(address target_, bytes calldata payload_) external {
        target = target_;
        payload = payload_;
    }

    function _update(address from, address to, uint256 value) internal override {
        if (target != address(0) && hits < 1 && from != address(0)) {
            hits += 1;
            (bool ok,) = target.call(payload);
            ok;
        }
        super._update(from, to, value);
    }
}

contract ProductContractsTest is Test {
    function test_checkoutPaysExactAmountAndRejectsTheWrongPayer() public {
        MockUSD8 token = new MockUSD8();
        SettlarkCheckout checkout = new SettlarkCheckout(address(token));
        address merchant = makeAddr("merchant");
        address buyer = makeAddr("buyer");
        address other = makeAddr("other");
        token.mint(buyer, 5e6);
        token.mint(other, 5e6);
        bytes32 id = keccak256("inv");
        vm.prank(merchant);
        checkout.create(id, buyer, 2e6, uint64(block.timestamp + 1 days), keccak256("terms"));
        vm.prank(other);
        token.approve(address(checkout), 2e6);
        vm.prank(other);
        vm.expectRevert(SettlarkCheckout.UnexpectedPayer.selector);
        checkout.pay(id);
        vm.startPrank(buyer);
        token.approve(address(checkout), 2e6);
        checkout.pay(id);
        vm.stopPrank();
        assertEq(token.balanceOf(merchant), 2e6);
        vm.prank(buyer);
        vm.expectRevert(SettlarkCheckout.AlreadyPaid.selector);
        checkout.pay(id);
    }

    function test_checkoutGaslessNonceIsBoundToTheInvoice() public {
        MockUSD8 token = new MockUSD8();
        SettlarkCheckout checkout = new SettlarkCheckout(address(token));
        address merchant = makeAddr("merchant");
        (address buyer, uint256 key) = makeAddrAndKey("buyer");
        token.mint(buyer, 5e6);
        bytes32 id = keccak256("gasless");
        vm.prank(merchant);
        checkout.create(id, buyer, 2e6, uint64(block.timestamp + 1 hours), keccak256("terms"));
        bytes32 nonce = checkout.authorizationNonce(id);
        (uint8 v, bytes32 r, bytes32 s) = _sign(key, token, buyer, address(checkout), 2e6, 0, block.timestamp + 30 minutes, nonce);
        vm.prank(makeAddr("relayer"));
        checkout.payWithAuthorization(id, buyer, 0, block.timestamp + 30 minutes, v, r, s);
        assertEq(token.balanceOf(merchant), 2e6);
        assertTrue(token.authorizationState(buyer, nonce));
    }

    function test_reentrancyCannotDoublePay() public {
        ReenterToken token = new ReenterToken();
        SettlarkCheckout checkout = new SettlarkCheckout(address(token));
        address merchant = makeAddr("merchant");
        address buyer = makeAddr("buyer");
        token.mint(buyer, 5e6);
        bytes32 id = keccak256("re");
        vm.prank(merchant);
        checkout.create(id, address(0), 2e6, uint64(block.timestamp + 1 days), keccak256("terms"));
        token.arm(address(checkout), abi.encodeCall(SettlarkCheckout.pay, (id)));
        vm.startPrank(buyer);
        token.approve(address(checkout), 2e6);
        checkout.pay(id);
        vm.stopPrank();
        assertEq(token.balanceOf(merchant), 2e6);
        assertEq(token.hits(), 1);
    }

    function test_claimIsRecipientBound() public {
        MockUSD8 token = new MockUSD8();
        SettlarkClaimEscrow claims = new SettlarkClaimEscrow(address(token));
        address funder = makeAddr("funder");
        address recipient = makeAddr("recipient");
        token.mint(funder, 3e6);
        bytes32 secret = keccak256("fragment-secret");
        bytes32 id = keccak256("claim");
        vm.startPrank(funder);
        token.approve(address(claims), 1e6);
        claims.create(id, recipient, 1e6, uint64(block.timestamp + 1 days), keccak256(abi.encodePacked(secret)));
        vm.stopPrank();
        vm.prank(makeAddr("thief"));
        vm.expectRevert(SettlarkClaimEscrow.NotRecipient.selector);
        claims.claim(id, secret);
        vm.prank(recipient);
        claims.claim(id, secret);
        assertEq(token.balanceOf(recipient), 1e6);
        vm.prank(recipient);
        vm.expectRevert(SettlarkClaimEscrow.Closed.selector);
        claims.claim(id, secret);
    }

    function test_claimRefundAfterExpiryReturnsToFunder() public {
        MockUSD8 token = new MockUSD8();
        SettlarkClaimEscrow claims = new SettlarkClaimEscrow(address(token));
        address funder = makeAddr("funder");
        token.mint(funder, 1e6);
        bytes32 id = keccak256("expire-claim");
        vm.startPrank(funder);
        token.approve(address(claims), 1e6);
        claims.create(id, makeAddr("recipient"), 1e6, uint64(block.timestamp + 100), keccak256(abi.encodePacked(bytes32("s"))));
        vm.expectRevert(SettlarkClaimEscrow.NotExpired.selector);
        claims.refund(id);
        vm.stopPrank();
        vm.warp(block.timestamp + 101);
        vm.prank(makeAddr("keeper"));
        claims.refund(id);
        assertEq(token.balanceOf(funder), 1e6);
    }

    function test_batchRejectsDuplicatesAndReplay() public {
        MockUSD8 token = new MockUSD8();
        SettlarkBatchPayout batch = new SettlarkBatchPayout(address(token));
        address payer = makeAddr("payer");
        token.mint(payer, 10e6);
        SettlarkBatchPayout.Row[] memory rows = new SettlarkBatchPayout.Row[](2);
        rows[0] = SettlarkBatchPayout.Row(makeAddr("a"), 1e6);
        rows[1] = SettlarkBatchPayout.Row(makeAddr("b"), 2e6);
        vm.startPrank(payer);
        token.approve(address(batch), 3e6);
        batch.execute(keccak256("batch"), rows);
        vm.expectRevert(SettlarkBatchPayout.DuplicateBatch.selector);
        batch.execute(keccak256("batch"), rows);
        vm.stopPrank();
        assertEq(token.balanceOf(rows[0].recipient), 1e6);
        assertEq(token.balanceOf(rows[1].recipient), 2e6);
        rows[1].recipient = rows[0].recipient;
        vm.prank(payer);
        vm.expectRevert(SettlarkBatchPayout.DuplicateRecipient.selector);
        batch.execute(keccak256("dup"), rows);
    }

    function test_subscriptionDoesNotCatchUpAndCancelStopsCharges() public {
        MockUSD8 token = new MockUSD8();
        SettlarkSubscription subs = new SettlarkSubscription(address(token));
        address payer = makeAddr("payer");
        address merchant = makeAddr("merchant");
        address executor = makeAddr("executor");
        token.mint(payer, 10e6);
        vm.startPrank(payer);
        token.approve(address(subs), 4e6);
        subs.open(keccak256("sub"), merchant, executor, 1e6, 1 days, 3e6, uint64(block.timestamp + 30 days));
        vm.stopPrank();
        vm.warp(block.timestamp + 10 days);
        vm.prank(executor);
        subs.charge(keccak256("sub"));
        assertEq(token.balanceOf(merchant), 1e6);
        vm.prank(executor);
        vm.expectRevert(SettlarkSubscription.NotDue.selector);
        subs.charge(keccak256("sub"));
        vm.prank(payer);
        subs.cancel(keccak256("sub"));
        vm.warp(block.timestamp + 2 days);
        vm.prank(executor);
        vm.expectRevert(SettlarkSubscription.Inactive.selector);
        subs.charge(keccak256("sub"));
    }

    function test_wrongChainCannotDeploy() public {
        MockUSD8 token = new MockUSD8();
        vm.chainId(1);
        vm.expectRevert();
        new SettlarkCheckout(address(token));
    }

    function _sign(
        uint256 key,
        MockUSD8 token,
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce
    ) internal view returns (uint8 v, bytes32 r, bytes32 s) {
        bytes32 typehash = keccak256(
            "ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
        );
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                token.DOMAIN_SEPARATOR(),
                keccak256(abi.encode(typehash, from, to, value, validAfter, validBefore, nonce))
            )
        );
        (v, r, s) = vm.sign(key, digest);
    }
}
