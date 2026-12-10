// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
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
    bytes32 internal constant TERMS = keccak256("terms");

    // ---------------------------------------------------------------- checkout

    function _checkout() internal returns (MockUSD8 token, SettlarkCheckout checkout) {
        token = new MockUSD8();
        checkout = new SettlarkCheckout(address(token));
    }

    function test_checkoutPaysExactAmountAndRejectsTheWrongPayer() public {
        (MockUSD8 token, SettlarkCheckout checkout) = _checkout();
        address merchant = makeAddr("merchant");
        address buyer = makeAddr("buyer");
        address other = makeAddr("other");
        token.mint(buyer, 5e6);
        token.mint(other, 5e6);
        vm.prank(merchant);
        bytes32 id = checkout.create(keccak256("inv"), buyer, 2e6, uint64(block.timestamp + 1 days), TERMS);
        assertEq(id, checkout.paymentIdOf(merchant, keccak256("inv")));
        vm.prank(other);
        token.approve(address(checkout), 2e6);
        vm.prank(other);
        vm.expectRevert(SettlarkCheckout.UnexpectedPayer.selector);
        checkout.pay(id, merchant, 2e6, TERMS);
        vm.startPrank(buyer);
        token.approve(address(checkout), 2e6);
        checkout.pay(id, merchant, 2e6, TERMS);
        vm.stopPrank();
        assertEq(token.balanceOf(merchant), 2e6);
        vm.prank(buyer);
        vm.expectRevert(SettlarkCheckout.AlreadyPaid.selector);
        checkout.pay(id, merchant, 2e6, TERMS);
    }

    /// Regression (audit 4.2): a third party cannot pre-register (squat) a merchant's payment id.
    function test_regression_paymentIdSquattingIsImpossible() public {
        (, SettlarkCheckout checkout) = _checkout();
        address merchant = makeAddr("merchant");
        address attacker = makeAddr("attacker");
        bytes32 ref = keccak256("settlark-invoice:1");
        vm.prank(attacker);
        bytes32 attackerId = checkout.create(ref, address(0), 1, uint64(block.timestamp + 1 days), TERMS);
        vm.prank(merchant);
        bytes32 merchantId = checkout.create(ref, address(0), 2e6, uint64(block.timestamp + 1 days), TERMS);
        assertTrue(attackerId != merchantId);
        (address storedMerchant,, uint256 amount,,,,,) = checkout.invoices(merchantId);
        assertEq(storedMerchant, merchant);
        assertEq(amount, 2e6);
        vm.prank(merchant);
        vm.expectRevert(SettlarkCheckout.PaymentExists.selector);
        checkout.create(ref, address(0), 2e6, uint64(block.timestamp + 1 days), TERMS);
    }

    /// Regression (audit 4.2): payment cannot be substituted for a different merchant, amount or terms.
    function test_regression_paymentTermsMismatchReverts() public {
        (MockUSD8 token, SettlarkCheckout checkout) = _checkout();
        address merchant = makeAddr("merchant");
        address buyer = makeAddr("buyer");
        token.mint(buyer, 5e6);
        vm.prank(merchant);
        bytes32 id = checkout.create(keccak256("x"), address(0), 2e6, uint64(block.timestamp + 1 days), TERMS);
        vm.startPrank(buyer);
        token.approve(address(checkout), 5e6);
        vm.expectRevert(SettlarkCheckout.TermsMismatch.selector);
        checkout.pay(id, makeAddr("other-merchant"), 2e6, TERMS);
        vm.expectRevert(SettlarkCheckout.TermsMismatch.selector);
        checkout.pay(id, merchant, 1e6, TERMS);
        vm.expectRevert(SettlarkCheckout.TermsMismatch.selector);
        checkout.pay(id, merchant, 2e6, keccak256("other terms"));
        vm.stopPrank();
    }

    function test_checkoutCancelledAndExpiredCannotBePaid() public {
        (MockUSD8 token, SettlarkCheckout checkout) = _checkout();
        address merchant = makeAddr("merchant");
        address buyer = makeAddr("buyer");
        token.mint(buyer, 5e6);
        vm.startPrank(merchant);
        bytes32 a = checkout.create(keccak256("a"), address(0), 1e6, uint64(block.timestamp + 1 days), TERMS);
        bytes32 b = checkout.create(keccak256("b"), address(0), 1e6, uint64(block.timestamp + 1 hours), TERMS);
        checkout.cancel(a);
        vm.stopPrank();
        vm.prank(buyer);
        vm.expectRevert(SettlarkCheckout.NotMerchant.selector);
        checkout.cancel(b);
        vm.startPrank(buyer);
        token.approve(address(checkout), 5e6);
        vm.expectRevert(SettlarkCheckout.IsCancelled.selector);
        checkout.pay(a, merchant, 1e6, TERMS);
        vm.warp(block.timestamp + 2 hours);
        vm.expectRevert(SettlarkCheckout.Expired.selector);
        checkout.pay(b, merchant, 1e6, TERMS);
        vm.expectRevert(SettlarkCheckout.UnknownPayment.selector);
        checkout.pay(keccak256("nope"), merchant, 1e6, TERMS);
        vm.stopPrank();
    }

    function test_checkoutGaslessNonceIsBoundToTheInvoice() public {
        (MockUSD8 token, SettlarkCheckout checkout) = _checkout();
        address merchant = makeAddr("merchant");
        (address buyer, uint256 key) = makeAddrAndKey("buyer");
        token.mint(buyer, 5e6);
        vm.prank(merchant);
        bytes32 id = checkout.create(keccak256("gasless"), buyer, 2e6, uint64(block.timestamp + 1 hours), TERMS);
        vm.prank(merchant);
        bytes32 id2 = checkout.create(keccak256("gasless-2"), buyer, 2e6, uint64(block.timestamp + 1 hours), TERMS);
        vm.warp(block.timestamp + 1);
        bytes32 nonce = checkout.authorizationNonce(id);
        (uint8 v, bytes32 r, bytes32 s) =
            _sign(key, token, buyer, address(checkout), 2e6, 0, block.timestamp + 30 minutes, nonce);
        // The same signature cannot pay a different invoice of the same merchant and amount.
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        checkout.payWithAuthorization(id2, buyer, 0, block.timestamp + 30 minutes, v, r, s);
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
        vm.prank(merchant);
        bytes32 id = checkout.create(keccak256("re"), address(0), 2e6, uint64(block.timestamp + 1 days), TERMS);
        token.arm(address(checkout), abi.encodeCall(SettlarkCheckout.pay, (id, merchant, 2e6, TERMS)));
        vm.startPrank(buyer);
        token.approve(address(checkout), 4e6);
        checkout.pay(id, merchant, 2e6, TERMS);
        vm.stopPrank();
        assertEq(token.balanceOf(merchant), 2e6);
        assertEq(token.hits(), 1);
    }

    // ------------------------------------------------------------------ claims

    function test_claimIsRecipientBound() public {
        MockUSD8 token = new MockUSD8();
        SettlarkClaimEscrow claims = new SettlarkClaimEscrow(address(token));
        address funder = makeAddr("funder");
        address recipient = makeAddr("recipient");
        token.mint(funder, 3e6);
        bytes32 secret = keccak256("fragment-secret");
        bytes32 id = claims.claimIdOf(funder, keccak256("claim"));
        vm.startPrank(funder);
        token.approve(address(claims), 1e6);
        claims.create(
            keccak256("claim"),
            recipient,
            1e6,
            uint64(block.timestamp + 1 days),
            claims.secretHashOf(id, recipient, secret)
        );
        vm.stopPrank();
        vm.prank(makeAddr("thief"));
        vm.expectRevert(SettlarkClaimEscrow.NotRecipient.selector);
        claims.claim(id, secret);
        vm.prank(recipient);
        vm.expectRevert(SettlarkClaimEscrow.BadSecret.selector);
        claims.claim(id, keccak256("wrong"));
        vm.prank(recipient);
        claims.claim(id, secret);
        assertEq(token.balanceOf(recipient), 1e6);
        assertEq(claims.totalLiabilities(), 0);
        vm.prank(recipient);
        vm.expectRevert(SettlarkClaimEscrow.Closed.selector);
        claims.claim(id, secret);
    }

    function test_regression_claimIdIsFunderScoped() public {
        MockUSD8 token = new MockUSD8();
        SettlarkClaimEscrow claims = new SettlarkClaimEscrow(address(token));
        address funder = makeAddr("funder");
        address attacker = makeAddr("attacker");
        token.mint(funder, 1e6);
        token.mint(attacker, 1);
        bytes32 ref = keccak256("ref");
        vm.startPrank(attacker);
        token.approve(address(claims), 1);
        claims.create(ref, makeAddr("r"), 1, uint64(block.timestamp + 1 days), keccak256("h"));
        vm.stopPrank();
        vm.startPrank(funder);
        token.approve(address(claims), 1e6);
        bytes32 id = claims.create(ref, makeAddr("r"), 1e6, uint64(block.timestamp + 1 days), keccak256("h"));
        vm.stopPrank();
        (address storedFunder,,,,,,) = claims.claims(id);
        assertEq(storedFunder, funder);
    }

    function test_claimRefundAfterExpiryReturnsToFunder() public {
        MockUSD8 token = new MockUSD8();
        SettlarkClaimEscrow claims = new SettlarkClaimEscrow(address(token));
        address funder = makeAddr("funder");
        token.mint(funder, 1e6);
        vm.startPrank(funder);
        token.approve(address(claims), 1e6);
        bytes32 id = claims.create(
            keccak256("expire-claim"), makeAddr("recipient"), 1e6, uint64(block.timestamp + 100), keccak256("s")
        );
        vm.expectRevert(SettlarkClaimEscrow.NotExpired.selector);
        claims.refund(id);
        vm.stopPrank();
        vm.warp(block.timestamp + 101);
        vm.prank(makeAddr("recipient"));
        vm.expectRevert(SettlarkClaimEscrow.Expired.selector);
        claims.claim(id, bytes32("s"));
        vm.prank(makeAddr("keeper"));
        claims.refund(id);
        assertEq(token.balanceOf(funder), 1e6);
        vm.expectRevert(SettlarkClaimEscrow.Closed.selector);
        claims.refund(id);
    }

    // ------------------------------------------------------------------- batch

    function _rows() internal returns (SettlarkBatchPayout.Row[] memory rows) {
        rows = new SettlarkBatchPayout.Row[](2);
        rows[0] = SettlarkBatchPayout.Row(makeAddr("a"), 1e6);
        rows[1] = SettlarkBatchPayout.Row(makeAddr("b"), 2e6);
    }

    function test_batchRejectsDuplicatesAndReplay() public {
        MockUSD8 token = new MockUSD8();
        SettlarkBatchPayout batch = new SettlarkBatchPayout(address(token));
        address payer = makeAddr("payer");
        token.mint(payer, 10e6);
        SettlarkBatchPayout.Row[] memory rows = _rows();
        bytes32 h = batch.hashRows(rows);
        uint64 exp = uint64(block.timestamp + 1 days);
        vm.startPrank(payer);
        token.approve(address(batch), 6e6);
        batch.execute(keccak256("batch"), rows, h, 3e6, exp);
        vm.expectRevert(SettlarkBatchPayout.DuplicateBatch.selector);
        batch.execute(keccak256("batch"), rows, h, 3e6, exp);
        vm.stopPrank();
        assertEq(token.balanceOf(rows[0].recipient), 1e6);
        assertEq(token.balanceOf(rows[1].recipient), 2e6);
        rows[1].recipient = rows[0].recipient;
        h = batch.hashRows(rows);
        vm.prank(payer);
        vm.expectRevert(SettlarkBatchPayout.DuplicateRecipient.selector);
        batch.execute(keccak256("dup"), rows, h, 3e6, exp);
    }

    /// Regression (payroll approval binding): modified rows, total or an expired approval cannot execute.
    function test_regression_payrollApprovalBinding() public {
        MockUSD8 token = new MockUSD8();
        SettlarkBatchPayout batch = new SettlarkBatchPayout(address(token));
        address payer = makeAddr("payer");
        token.mint(payer, 10e6);
        SettlarkBatchPayout.Row[] memory rows = _rows();
        bytes32 approved = batch.hashRows(rows);
        vm.startPrank(payer);
        token.approve(address(batch), 10e6);
        rows[1].amount = 5e6; // mutated after approval
        vm.expectRevert(SettlarkBatchPayout.RowsMismatch.selector);
        batch.execute(keccak256("b1"), rows, approved, 3e6, uint64(block.timestamp + 1 days));
        rows[1].amount = 2e6;
        vm.expectRevert(SettlarkBatchPayout.RowsMismatch.selector);
        batch.execute(keccak256("b1"), rows, approved, 4e6, uint64(block.timestamp + 1 days));
        vm.warp(block.timestamp + 2 days);
        vm.expectRevert(SettlarkBatchPayout.Expired.selector);
        batch.execute(keccak256("b1"), rows, approved, 3e6, uint64(block.timestamp - 1));
        vm.stopPrank();
        assertEq(token.balanceOf(payer), 10e6);
    }

    function test_batchFailedRowRevertsAtomically() public {
        MockUSD8 token = new MockUSD8();
        SettlarkBatchPayout batch = new SettlarkBatchPayout(address(token));
        address payer = makeAddr("payer");
        token.mint(payer, 2e6); // insufficient for 3e6
        SettlarkBatchPayout.Row[] memory rows = _rows();
        bytes32 h = batch.hashRows(rows);
        vm.startPrank(payer);
        token.approve(address(batch), 3e6);
        vm.expectRevert();
        batch.execute(keccak256("b"), rows, h, 3e6, uint64(block.timestamp + 1));
        vm.stopPrank();
        assertEq(token.balanceOf(rows[0].recipient), 0);
        assertFalse(batch.executed(payer, keccak256("b")));
    }

    // ------------------------------------------------------------ subscription

    function test_subscriptionDoesNotCatchUpAndCancelStopsCharges() public {
        MockUSD8 token = new MockUSD8();
        SettlarkSubscription subs = new SettlarkSubscription(address(token));
        address payer = makeAddr("payer");
        address merchant = makeAddr("merchant");
        address executor = makeAddr("executor");
        token.mint(payer, 10e6);
        vm.startPrank(payer);
        token.approve(address(subs), 4e6);
        bytes32 id =
            subs.open(keccak256("sub"), merchant, executor, 1e6, 1 days, 3e6, uint64(block.timestamp + 30 days));
        vm.stopPrank();
        assertEq(uint256(subs.stateOf(id)), uint256(SettlarkSubscription.State.Active));
        vm.warp(block.timestamp + 10 days);
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(SettlarkSubscription.Unauthorized.selector);
        subs.charge(id);
        vm.prank(executor);
        subs.charge(id);
        assertEq(token.balanceOf(merchant), 1e6);
        vm.prank(executor);
        vm.expectRevert(SettlarkSubscription.NotDue.selector);
        subs.charge(id);
        vm.prank(payer);
        subs.cancel(id);
        assertEq(uint256(subs.stateOf(id)), uint256(SettlarkSubscription.State.Cancelled));
        vm.warp(block.timestamp + 2 days);
        vm.prank(executor);
        vm.expectRevert(SettlarkSubscription.Inactive.selector);
        subs.charge(id);
    }

    function test_subscriptionCapAllowanceAndExpiry() public {
        MockUSD8 token = new MockUSD8();
        SettlarkSubscription subs = new SettlarkSubscription(address(token));
        address payer = makeAddr("payer");
        address merchant = makeAddr("merchant");
        address executor = makeAddr("executor");
        token.mint(payer, 10e6);
        vm.startPrank(payer);
        token.approve(address(subs), 1e6);
        bytes32 id = subs.open(keccak256("s"), merchant, executor, 1e6, 1 days, 2e6, uint64(block.timestamp + 5 days));
        vm.stopPrank();
        uint256 t0 = vm.getBlockTimestamp();
        vm.prank(executor);
        subs.charge(id);
        vm.warp(t0 + 1 days);
        vm.prank(executor);
        vm.expectRevert(SettlarkSubscription.InsufficientAllowance.selector);
        subs.charge(id);
        vm.prank(payer);
        token.approve(address(subs), 5e6);
        vm.prank(executor);
        subs.charge(id);
        assertEq(uint256(subs.stateOf(id)), uint256(SettlarkSubscription.State.Exhausted));
        vm.warp(t0 + 2 days);
        vm.prank(executor);
        vm.expectRevert(SettlarkSubscription.CapExhausted.selector);
        subs.charge(id);
        assertEq(token.balanceOf(merchant), 2e6);

        vm.prank(payer);
        bytes32 id2 = subs.open(keccak256("s2"), merchant, executor, 1e6, 1 days, 9e6, uint64(t0 + 3 days));
        vm.warp(t0 + 4 days);
        assertEq(uint256(subs.stateOf(id2)), uint256(SettlarkSubscription.State.Expired));
        vm.prank(executor);
        vm.expectRevert(SettlarkSubscription.Expired.selector);
        subs.charge(id2);
    }

    function test_wrongChainCannotDeploy() public {
        MockUSD8 token = new MockUSD8();
        vm.chainId(1);
        vm.expectRevert();
        new SettlarkCheckout(address(token));
    }

    function test_mockTokenCannotDeployOnAevum() public {
        vm.chainId(44005);
        vm.expectRevert(MockUSD8.MockDisabledOnAevum.selector);
        new MockUSD8();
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
