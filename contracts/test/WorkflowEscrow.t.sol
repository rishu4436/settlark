// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";
import {SettlarkWorkflowEscrow} from "../src/SettlarkWorkflowEscrow.sol";

contract WorkflowEscrowTest is Test {
    uint256 internal constant GROSS = 2_000_000;
    uint256 internal constant MAX_COST = 1_380_000;
    uint256 internal constant FEE = 20_000;
    uint16 internal constant MARGIN = 3_000;

    bytes32 internal constant OUT = keccak256("output");
    bytes32 internal constant RCPT = keccak256("signed-receipt");

    MockUSD8 internal token;
    SettlarkWorkflowEscrow internal escrow;
    address internal payer;
    address internal merchant;
    address internal agent;
    address internal feeTo;
    address internal data;
    address internal compute;
    address internal analytics;
    address internal guardian;

    function setUp() public {
        token = new MockUSD8();
        payer = makeAddr("payer");
        merchant = makeAddr("merchant");
        agent = makeAddr("agent");
        feeTo = makeAddr("fee");
        data = makeAddr("data");
        compute = makeAddr("compute");
        analytics = makeAddr("analytics");
        guardian = makeAddr("guardian");
        escrow = new SettlarkWorkflowEscrow(address(token), guardian);
        token.mint(payer, 100e6);
        vm.prank(payer);
        token.approve(address(escrow), type(uint256).max);
    }

    function test_exampleSettlementConservesAndPaysMargin() public {
        bytes32 orderId = keccak256("order-1");
        orderId = _fund(orderId);
        vm.prank(agent);
        escrow.settle(orderId, _exampleRows(), 0, OUT, RCPT);

        assertEq(token.balanceOf(data), 400_000);
        assertEq(token.balanceOf(compute), 600_000);
        assertEq(token.balanceOf(analytics), 200_000);
        assertEq(token.balanceOf(feeTo), FEE);
        assertEq(token.balanceOf(merchant), 780_000);
        assertEq(token.balanceOf(address(escrow)), 0);
        assertEq(escrow.totalLiabilities(), 0);
        assertEq(uint256(escrow.statusOf(orderId)), uint256(SettlarkWorkflowEscrow.Status.Settled));
    }

    function test_fallbackQuoteFitsWhenPrimaryWouldBreakMargin() public {
        bytes32 orderId = keccak256("fallback");
        orderId = _fund(orderId);
        SettlarkWorkflowEscrow.SettlementRow[] memory expensive = _exampleRows();
        expensive[0].amount = 900_000;
        expensive[4].amount = 280_000;
        vm.prank(agent);
        vm.expectRevert(SettlarkWorkflowEscrow.OverProviderCap.selector);
        escrow.settle(orderId, expensive, 0, OUT, RCPT);

        vm.prank(agent);
        escrow.settle(orderId, _exampleRows(), 0, OUT, RCPT);
        assertEq(token.balanceOf(merchant), 780_000);
    }

    function test_revokedAgentCannotSettleAndPayerCanRefund() public {
        bytes32 orderId = keccak256("revoke");
        orderId = _fund(orderId);
        vm.prank(payer);
        escrow.revokeAgent(orderId);
        vm.prank(agent);
        vm.expectRevert(SettlarkWorkflowEscrow.Revoked.selector);
        escrow.settle(orderId, _exampleRows(), 0, OUT, RCPT);
        vm.prank(payer);
        escrow.refund(orderId);
        assertEq(token.balanceOf(payer), 100e6);
    }

    function test_expiryRefundIsPublicAndSettleIsRejected() public {
        bytes32 orderId = keccak256("expiry");
        orderId = _fund(orderId);
        vm.warp(block.timestamp + 2 days);
        vm.prank(agent);
        vm.expectRevert(SettlarkWorkflowEscrow.Expired.selector);
        escrow.settle(orderId, _exampleRows(), 0, OUT, RCPT);
        vm.prank(makeAddr("stranger"));
        escrow.refund(orderId);
        assertEq(token.balanceOf(payer), 100e6);
    }

    function test_strangerCannotRefundEarly() public {
        bytes32 orderId = keccak256("early");
        orderId = _fund(orderId);
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(SettlarkWorkflowEscrow.Unauthorized.selector);
        escrow.refund(orderId);
    }

    function test_unauthorizedRecipientReverts() public {
        bytes32 orderId = keccak256("stranger-pay");
        orderId = _fund(orderId);
        SettlarkWorkflowEscrow.SettlementRow[] memory rows = _exampleRows();
        rows[0].recipient = makeAddr("thief");
        vm.prank(agent);
        vm.expectRevert(SettlarkWorkflowEscrow.NotAllowlisted.selector);
        escrow.settle(orderId, rows, 0, OUT, RCPT);
        assertEq(token.balanceOf(address(escrow)), GROSS);
    }

    function test_pauseBlocksSettlementAndStillRefunds() public {
        bytes32 orderId = keccak256("pause");
        orderId = _fund(orderId);
        vm.prank(guardian);
        escrow.pause();
        vm.prank(agent);
        vm.expectRevert(SettlarkWorkflowEscrow.EnforcedPause.selector);
        escrow.settle(orderId, _exampleRows(), 0, OUT, RCPT);
        vm.prank(payer);
        escrow.refund(orderId);
        assertEq(token.balanceOf(payer), 100e6);
    }

    function test_prepaidSpendIsIrreversibleAndRemainderRefunds() public {
        bytes32 orderId = keccak256("prepaid");
        orderId = _fund(orderId);
        vm.prank(agent);
        escrow.reserve(orderId, data, 400_000, 1);
        vm.prank(agent);
        escrow.spend(orderId, data, 400_000);
        vm.prank(agent);
        vm.expectRevert(SettlarkWorkflowEscrow.NonceUsed.selector);
        escrow.reserve(orderId, data, 1, 1);
        vm.prank(payer);
        escrow.refund(orderId);
        assertEq(token.balanceOf(data), 400_000);
        assertEq(token.balanceOf(payer), 100e6 - 400_000);
        assertEq(uint256(escrow.statusOf(orderId)), uint256(SettlarkWorkflowEscrow.Status.Partial));
        assertEq(escrow.totalLiabilities(), 0);
    }

    function test_expiredRefundReleasesReserve() public {
        bytes32 orderId = keccak256("release");
        orderId = _fund(orderId);
        vm.prank(agent);
        escrow.reserve(orderId, compute, 600_000, 7);
        vm.warp(block.timestamp + 2 days);
        vm.prank(makeAddr("keeper"));
        escrow.refundExpired(orderId);
        assertEq(token.balanceOf(payer), 100e6);
        assertEq(token.balanceOf(compute), 0);
    }

    function test_twoOrdersCannotCrossFund() public {
        bytes32 a = keccak256("a");
        bytes32 b = keccak256("b");
        a = _fund(a);
        b = _fund(b);
        vm.prank(agent);
        escrow.settle(a, _exampleRows(), 0, OUT, RCPT);
        assertEq(token.balanceOf(address(escrow)), GROSS);
        assertEq(escrow.totalLiabilities(), GROSS);
        vm.prank(payer);
        escrow.refund(b);
        assertEq(token.balanceOf(address(escrow)), 0);
    }

    function test_replayAndInfeasiblePolicy() public {
        bytes32 orderId = keccak256("replay");
        orderId = _fund(orderId);
        vm.prank(agent);
        escrow.settle(orderId, _exampleRows(), 0, OUT, RCPT);
        vm.prank(agent);
        vm.expectRevert(SettlarkWorkflowEscrow.BadStatus.selector);
        escrow.settle(orderId, _exampleRows(), 0, OUT, RCPT);

        SettlarkWorkflowEscrow.Terms memory terms = _baseTerms();
        terms.maxProviderCost = 1_900_000;
        terms.recipientsHash = _hash(_caps());
        vm.prank(payer);
        vm.expectRevert(SettlarkWorkflowEscrow.Infeasible.selector);
        escrow.fund(keccak256("bad-policy"), terms, _caps());
    }

    function test_lowerFinalChargeStillMeetsMargin() public {
        bytes32 orderId = keccak256("cheaper");
        orderId = _fund(orderId);
        SettlarkWorkflowEscrow.SettlementRow[] memory rows = new SettlarkWorkflowEscrow.SettlementRow[](3);
        rows[0] = SettlarkWorkflowEscrow.SettlementRow(data, 200_000, SettlarkWorkflowEscrow.RowKind.Provider);
        rows[1] = SettlarkWorkflowEscrow.SettlementRow(feeTo, FEE, SettlarkWorkflowEscrow.RowKind.Fee);
        rows[2] = SettlarkWorkflowEscrow.SettlementRow(merchant, 780_000, SettlarkWorkflowEscrow.RowKind.Merchant);
        vm.prank(agent);
        escrow.settle(orderId, rows, 1_000_000, OUT, RCPT);
        assertEq(token.balanceOf(payer), 100e6 - GROSS + 1_000_000);
        assertEq(token.balanceOf(merchant), 780_000);
    }

    function testFuzz_boundedProviderCostConserves(uint96 a, uint96 b, uint96 c) public {
        uint256 da = bound(a, 1, 400_000);
        uint256 db = bound(b, 1, 500_000);
        uint256 dc = bound(c, 1, 300_000);
        uint256 cost = da + db + dc;
        uint256 net = GROSS - cost - FEE;
        vm.assume(net * 10_000 >= GROSS * uint256(MARGIN));

        bytes32 orderId = keccak256(abi.encode(a, b, c, "fuzz"));
        orderId = _fund(orderId);
        SettlarkWorkflowEscrow.SettlementRow[] memory rows = _exampleRows();
        rows[0].amount = da;
        rows[1].amount = db;
        rows[2].amount = dc;
        rows[4].amount = net;
        uint256 payerBefore = token.balanceOf(payer);
        vm.prank(agent);
        escrow.settle(orderId, rows, 0, OUT, RCPT);
        assertEq(token.balanceOf(address(escrow)), 0);
        assertEq(
            token.balanceOf(data) + token.balanceOf(compute) + token.balanceOf(analytics) + token.balanceOf(feeTo)
                + token.balanceOf(merchant),
            GROSS
        );
        assertEq(token.balanceOf(payer), payerBefore);
    }

    // ------------------------------------------------------------ regressions

    /// Regression (audit 4.1): multiple reservations cannot exceed the aggregate provider cap.
    function test_regression_aggregateEscrowCapAtReservation() public {
        bytes32 orderId = _fund("agg");
        vm.startPrank(agent);
        escrow.reserve(orderId, data, 600_000, 1);
        escrow.reserve(orderId, compute, 600_000, 2);
        // 1.2 reserved; 0.18 headroom. 0.2 more would exceed the 1.38 cap even though gross has room.
        vm.expectRevert(SettlarkWorkflowEscrow.OverProviderCap.selector);
        escrow.reserve(orderId, analytics, 200_000, 3);
        escrow.reserve(orderId, analytics, 180_000, 4);
        vm.expectRevert(SettlarkWorkflowEscrow.OverProviderCap.selector);
        escrow.reserve(orderId, analytics, 1, 5);
        vm.stopPrank();
    }

    /// Regression (audit 4.1): irreversible prepaid spend cannot exceed the cap across reserve/spend/reserve cycles.
    function test_regression_prepaidSpendCannotExceedCap() public {
        bytes32 orderId = _fund("prepaid-cap");
        vm.startPrank(agent);
        escrow.reserve(orderId, data, 1_000_000, 1);
        escrow.spend(orderId, data, 1_000_000);
        escrow.reserve(orderId, compute, 380_000, 2);
        escrow.spend(orderId, compute, 380_000);
        vm.expectRevert(SettlarkWorkflowEscrow.OverProviderCap.selector);
        escrow.reserve(orderId, analytics, 1, 3);
        vm.stopPrank();
        (, uint256 spent,,,,) = escrow.stateOf(orderId);
        assertEq(spent, MAX_COST);
        // Settlement after full prepaid spend: only fee + merchant remain; margin still holds.
        SettlarkWorkflowEscrow.SettlementRow[] memory rows = new SettlarkWorkflowEscrow.SettlementRow[](2);
        rows[0] = SettlarkWorkflowEscrow.SettlementRow(feeTo, FEE, SettlarkWorkflowEscrow.RowKind.Fee);
        rows[1] = SettlarkWorkflowEscrow.SettlementRow(
            merchant, GROSS - MAX_COST - FEE, SettlarkWorkflowEscrow.RowKind.Merchant
        );
        vm.prank(agent);
        escrow.settle(orderId, rows, 0, OUT, RCPT);
        assertEq(token.balanceOf(merchant), GROSS - MAX_COST - FEE);
        assertEq(token.balanceOf(address(escrow)), 0);
        assertEq(escrow.totalLiabilities(), 0);
    }

    /// Prepaid amounts count toward provider cost: settlement rows cannot pay the gross again.
    function test_settlementAccountsForPrepaidSpend() public {
        bytes32 orderId = _fund("prepaid-settle");
        vm.startPrank(agent);
        escrow.reserve(orderId, data, 400_000, 1);
        escrow.spend(orderId, data, 400_000);
        vm.stopPrank();
        // Rows that ignore the prepaid amount (sum to gross) are rejected.
        vm.prank(agent);
        vm.expectRevert();
        escrow.settle(orderId, _exampleRows(), 0, OUT, RCPT);
        SettlarkWorkflowEscrow.SettlementRow[] memory rows = new SettlarkWorkflowEscrow.SettlementRow[](4);
        rows[0] = SettlarkWorkflowEscrow.SettlementRow(compute, 600_000, SettlarkWorkflowEscrow.RowKind.Provider);
        rows[1] = SettlarkWorkflowEscrow.SettlementRow(analytics, 200_000, SettlarkWorkflowEscrow.RowKind.Provider);
        rows[2] = SettlarkWorkflowEscrow.SettlementRow(feeTo, FEE, SettlarkWorkflowEscrow.RowKind.Fee);
        rows[3] = SettlarkWorkflowEscrow.SettlementRow(merchant, 780_000, SettlarkWorkflowEscrow.RowKind.Merchant);
        vm.prank(agent);
        escrow.settle(orderId, rows, 0, OUT, RCPT);
        assertEq(token.balanceOf(data), 400_000);
        assertEq(token.balanceOf(merchant), 780_000);
        assertEq(token.balanceOf(address(escrow)), 0);
    }

    function test_marginBoundaryRounding() public {
        bytes32 orderId = _fund("margin-boundary");
        // charged = 2.00, margin 30% => merchant must be >= 600_000 exactly.
        SettlarkWorkflowEscrow.SettlementRow[] memory rows = new SettlarkWorkflowEscrow.SettlementRow[](3);
        rows[0] = SettlarkWorkflowEscrow.SettlementRow(data, 1_380_000, SettlarkWorkflowEscrow.RowKind.Provider);
        rows[1] = SettlarkWorkflowEscrow.SettlementRow(feeTo, FEE, SettlarkWorkflowEscrow.RowKind.Fee);
        rows[2] = SettlarkWorkflowEscrow.SettlementRow(merchant, 600_000, SettlarkWorkflowEscrow.RowKind.Merchant);
        vm.prank(agent);
        escrow.settle(orderId, rows, 0, OUT, RCPT);
        assertEq(token.balanceOf(merchant), 600_000);

        bytes32 second = _fund("margin-boundary-2");
        rows[0].amount = 1_000_000;
        rows[2].amount = 428_570; // charged 1_448_570: 30% => 434_571 needed; refund the rest
        vm.prank(agent);
        vm.expectRevert(SettlarkWorkflowEscrow.Margin.selector);
        escrow.settle(second, rows, GROSS - 1_000_000 - FEE - 428_570, OUT, RCPT);
    }

    function test_reserveReleaseAndNonceReuse() public {
        bytes32 orderId = _fund("release-reuse");
        vm.startPrank(agent);
        escrow.reserve(orderId, data, 500_000, 9);
        vm.expectRevert(SettlarkWorkflowEscrow.NonceUsed.selector);
        escrow.reserve(orderId, compute, 1, 9);
        vm.expectRevert(SettlarkWorkflowEscrow.ReservedOutstanding.selector);
        escrow.settle(orderId, _exampleRows(), 0, OUT, RCPT);
        vm.expectRevert(SettlarkWorkflowEscrow.InsufficientReserve.selector);
        escrow.spend(orderId, data, 500_001);
        escrow.release(orderId, data, 500_000);
        escrow.settle(orderId, _exampleRows(), 0, OUT, RCPT);
        vm.stopPrank();
        assertEq(token.balanceOf(address(escrow)), 0);
    }

    function test_perActionAndRecipientCaps() public {
        SettlarkWorkflowEscrow.Terms memory terms = _baseTerms();
        terms.maxPerAction = 300_000;
        SettlarkWorkflowEscrow.RecipientCap[] memory caps = _caps();
        caps[2].cap = 350_000;
        terms.recipientsHash = _hash(caps);
        vm.prank(payer);
        bytes32 orderId = escrow.fund("caps", terms, caps);
        vm.startPrank(agent);
        vm.expectRevert(SettlarkWorkflowEscrow.OverPerAction.selector);
        escrow.reserve(orderId, data, 300_001, 1);
        escrow.reserve(orderId, data, 300_000, 2);
        vm.expectRevert(SettlarkWorkflowEscrow.OverRecipientCap.selector);
        escrow.reserve(orderId, data, 50_001, 3);
        vm.expectRevert(SettlarkWorkflowEscrow.NotAllowlisted.selector);
        escrow.reserve(orderId, makeAddr("thief"), 1, 4);
        vm.expectRevert(SettlarkWorkflowEscrow.NotAllowlisted.selector);
        escrow.reserve(orderId, merchant, 1, 5);
        vm.stopPrank();
    }

    function test_invalidDeliveryAndMalformedRows() public {
        bytes32 orderId = _fund("delivery");
        vm.startPrank(agent);
        vm.expectRevert(SettlarkWorkflowEscrow.BadDelivery.selector);
        escrow.settle(orderId, _exampleRows(), 0, bytes32(0), RCPT);
        vm.expectRevert(SettlarkWorkflowEscrow.BadDelivery.selector);
        escrow.settle(orderId, _exampleRows(), 0, OUT, bytes32(0));
        SettlarkWorkflowEscrow.SettlementRow[] memory rows = _exampleRows();
        rows[1].recipient = data; // duplicate recipient
        vm.expectRevert(SettlarkWorkflowEscrow.DuplicateRecipient.selector);
        escrow.settle(orderId, rows, 0, OUT, RCPT);
        rows = _exampleRows();
        rows[3].amount = FEE - 1; // wrong fee
        rows[4].amount = 780_001;
        vm.expectRevert(SettlarkWorkflowEscrow.BadFee.selector);
        escrow.settle(orderId, rows, 0, OUT, RCPT);
        rows = _exampleRows();
        rows[4].recipient = makeAddr("fake-merchant");
        vm.expectRevert(SettlarkWorkflowEscrow.Unauthorized.selector);
        escrow.settle(orderId, rows, 0, OUT, RCPT);
        rows = _exampleRows();
        rows[2].amount = 0;
        vm.expectRevert(SettlarkWorkflowEscrow.ZeroAmount.selector);
        escrow.settle(orderId, rows, 200_000, OUT, RCPT);
        vm.expectRevert(SettlarkWorkflowEscrow.BadRows.selector);
        escrow.settle(orderId, new SettlarkWorkflowEscrow.SettlementRow[](0), GROSS, OUT, RCPT);
        escrow.settle(orderId, _exampleRows(), 0, OUT, RCPT);
        vm.stopPrank();
        (,,,,, bytes32 committed) = escrow.stateOf(orderId);
        assertEq(committed, escrow.deliveryCommitment(orderId, OUT, RCPT));
    }

    /// Regression: order ids are payer-scoped, so a stranger cannot squat or substitute an order id.
    function test_regression_orderIdSquattingImpossible() public {
        address attacker = makeAddr("attacker");
        token.mint(attacker, 10e6);
        SettlarkWorkflowEscrow.Terms memory terms = _terms();
        terms.payer = attacker;
        SettlarkWorkflowEscrow.RecipientCap[] memory caps = _caps();
        vm.startPrank(attacker);
        token.approve(address(escrow), type(uint256).max);
        bytes32 attackerOrder = escrow.fund("shared-ref", terms, caps);
        vm.stopPrank();
        bytes32 orderId = _fund("shared-ref");
        assertTrue(orderId != attackerOrder);
        SettlarkWorkflowEscrow.Terms memory mine = _terms();
        SettlarkWorkflowEscrow.RecipientCap[] memory myCaps = _caps();
        vm.prank(payer);
        vm.expectRevert(SettlarkWorkflowEscrow.OrderExists.selector);
        escrow.fund("shared-ref", mine, myCaps);
        // A stranger cannot fund an order on behalf of the payer with transferFrom.
        vm.prank(attacker);
        vm.expectRevert(SettlarkWorkflowEscrow.Unauthorized.selector);
        escrow.fund("victim", mine, myCaps);
    }

    function test_fundingPolicyValidation() public {
        SettlarkWorkflowEscrow.Terms memory terms = _terms();
        SettlarkWorkflowEscrow.RecipientCap[] memory caps = _caps();
        vm.startPrank(payer);
        terms.expiry = uint64(block.timestamp + 31 days);
        vm.expectRevert(SettlarkWorkflowEscrow.BadExpiry.selector);
        escrow.fund("a", terms, caps);
        terms = _terms();
        terms.workflowHash = bytes32(0);
        vm.expectRevert(SettlarkWorkflowEscrow.BadPolicy.selector);
        escrow.fund("b", terms, caps);
        terms = _terms();
        terms.maxPerAction = MAX_COST + 1;
        vm.expectRevert(SettlarkWorkflowEscrow.Infeasible.selector);
        escrow.fund("c", terms, caps);
        terms = _terms();
        terms.recipientsHash = keccak256("wrong");
        vm.expectRevert(SettlarkWorkflowEscrow.BadCaps.selector);
        escrow.fund("d", terms, caps);
        // provider cap above the aggregate provider budget is contradictory
        caps[2].cap = MAX_COST + 1;
        terms = _baseTerms();
        terms.recipientsHash = _hash(caps);
        vm.expectRevert(SettlarkWorkflowEscrow.BadCaps.selector);
        escrow.fund("e", terms, caps);
        // zero-fee policy with a fee cap row is rejected; without it, accepted
        caps = _caps();
        terms = _baseTerms();
        terms.platformFee = 0;
        terms.recipientsHash = _hash(caps);
        vm.expectRevert(SettlarkWorkflowEscrow.BadCaps.selector);
        escrow.fund("f", terms, caps);
        SettlarkWorkflowEscrow.RecipientCap[] memory noFee = new SettlarkWorkflowEscrow.RecipientCap[](2);
        noFee[0] = SettlarkWorkflowEscrow.RecipientCap(merchant, GROSS);
        noFee[1] = SettlarkWorkflowEscrow.RecipientCap(data, MAX_COST);
        terms.recipientsHash = _hash(noFee);
        escrow.fund("g", terms, noFee);
        vm.stopPrank();
    }

    function test_revokeStopsAgentButPayerRecovers() public {
        bytes32 orderId = _fund("revoke-recover");
        vm.prank(agent);
        escrow.reserve(orderId, data, 300_000, 1);
        vm.prank(agent);
        vm.expectRevert(SettlarkWorkflowEscrow.Unauthorized.selector);
        escrow.revokeAgent(orderId);
        vm.prank(payer);
        escrow.revokeAgent(orderId);
        vm.startPrank(agent);
        vm.expectRevert(SettlarkWorkflowEscrow.Revoked.selector);
        escrow.spend(orderId, data, 1);
        vm.expectRevert(SettlarkWorkflowEscrow.Revoked.selector);
        escrow.reserve(orderId, data, 1, 2);
        vm.stopPrank();
        vm.startPrank(payer);
        escrow.release(orderId, data, 300_000);
        escrow.refund(orderId);
        vm.stopPrank();
        assertEq(token.balanceOf(payer), 100e6);
        assertEq(escrow.totalLiabilities(), 0);
    }

    function test_pauseBlocksReserveSpendButAllowsRecovery() public {
        bytes32 orderId = _fund("pause-recovery");
        vm.prank(agent);
        escrow.reserve(orderId, data, 300_000, 1);
        vm.prank(guardian);
        escrow.pause();
        vm.startPrank(agent);
        vm.expectRevert(SettlarkWorkflowEscrow.EnforcedPause.selector);
        escrow.reserve(orderId, data, 1, 2);
        vm.expectRevert(SettlarkWorkflowEscrow.EnforcedPause.selector);
        escrow.spend(orderId, data, 1);
        vm.stopPrank();
        SettlarkWorkflowEscrow.Terms memory t = _terms();
        SettlarkWorkflowEscrow.RecipientCap[] memory c = _caps();
        vm.prank(payer);
        vm.expectRevert(SettlarkWorkflowEscrow.EnforcedPause.selector);
        escrow.fund("while-paused", t, c);
        vm.warp(block.timestamp + 2 days);
        escrow.refundExpired(orderId);
        assertEq(token.balanceOf(payer), 100e6);
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(SettlarkWorkflowEscrow.Unauthorized.selector);
        escrow.pause();
    }

    function test_unrelatedTokensDoNotAffectLiabilities() public {
        bytes32 orderId = _fund("donation");
        token.mint(address(escrow), 5e6); // unsolicited transfer
        vm.prank(agent);
        escrow.settle(orderId, _exampleRows(), 0, OUT, RCPT);
        assertEq(escrow.totalLiabilities(), 0);
        assertEq(token.balanceOf(address(escrow)), 5e6);
    }

    function test_relayedFundingBindsAllTerms() public {
        (address signer, uint256 key) = makeAddrAndKey("relay-payer");
        token.mint(signer, 5e6);
        SettlarkWorkflowEscrow.Terms memory terms = _baseTerms();
        terms.payer = signer;
        SettlarkWorkflowEscrow.RecipientCap[] memory caps = _caps();
        terms.recipientsHash = _hash(caps);
        vm.warp(block.timestamp + 10);
        uint256 validBefore = block.timestamp + 30 minutes;
        bytes32 nonce = escrow.authorizationNonce("relay", terms, caps);
        bytes32 typehash = keccak256(
            "ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
        );
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                token.DOMAIN_SEPARATOR(),
                keccak256(abi.encode(typehash, signer, address(escrow), GROSS, 0, validBefore, nonce))
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        // Changing any bound term (agent, workflow, margin) invalidates the signature.
        SettlarkWorkflowEscrow.Terms memory tampered = _baseTerms(); // fresh copy (memory structs alias)
        tampered.payer = signer;
        tampered.recipientsHash = terms.recipientsHash;
        tampered.agent = makeAddr("evil-agent");
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        escrow.fundWithAuthorization("relay", tampered, caps, 0, validBefore, v, r, s);
        bytes32 orderId = escrow.fundWithAuthorization("relay", terms, caps, 0, validBefore, v, r, s);
        assertEq(orderId, escrow.orderIdOf(signer, "relay"));
        assertEq(token.balanceOf(address(escrow)), GROSS);
    }

    function _fund(bytes32 orderRef) internal returns (bytes32 orderId) {
        SettlarkWorkflowEscrow.Terms memory terms = _terms();
        SettlarkWorkflowEscrow.RecipientCap[] memory caps = _caps();
        vm.prank(payer);
        orderId = escrow.fund(orderRef, terms, caps);
        assertEq(orderId, escrow.orderIdOf(payer, orderRef));
    }

    function _baseTerms() internal view returns (SettlarkWorkflowEscrow.Terms memory terms) {
        terms.payer = payer;
        terms.merchant = merchant;
        terms.agent = agent;
        terms.feeRecipient = feeTo;
        terms.grossPrice = GROSS;
        terms.maxProviderCost = MAX_COST;
        terms.platformFee = FEE;
        terms.maxPerAction = MAX_COST;
        terms.minMarginBps = MARGIN;
        terms.expiry = uint64(block.timestamp + 1 days);
        terms.policyVersion = 1;
        terms.workflowHash = keccak256("workflow");
    }

    function _caps() internal view returns (SettlarkWorkflowEscrow.RecipientCap[] memory caps) {
        caps = new SettlarkWorkflowEscrow.RecipientCap[](5);
        caps[0] = SettlarkWorkflowEscrow.RecipientCap(merchant, GROSS - FEE);
        caps[1] = SettlarkWorkflowEscrow.RecipientCap(feeTo, FEE);
        caps[2] = SettlarkWorkflowEscrow.RecipientCap(data, MAX_COST);
        caps[3] = SettlarkWorkflowEscrow.RecipientCap(compute, MAX_COST);
        caps[4] = SettlarkWorkflowEscrow.RecipientCap(analytics, MAX_COST);
    }

    function _terms() internal view returns (SettlarkWorkflowEscrow.Terms memory terms) {
        terms = _baseTerms();
        terms.recipientsHash = _hash(_caps());
    }

    function _hash(SettlarkWorkflowEscrow.RecipientCap[] memory caps) internal view returns (bytes32) {
        return escrow.hashCaps(caps);
    }

    function _exampleRows() internal view returns (SettlarkWorkflowEscrow.SettlementRow[] memory rows) {
        rows = new SettlarkWorkflowEscrow.SettlementRow[](5);
        rows[0] = SettlarkWorkflowEscrow.SettlementRow(data, 400_000, SettlarkWorkflowEscrow.RowKind.Provider);
        rows[1] = SettlarkWorkflowEscrow.SettlementRow(compute, 600_000, SettlarkWorkflowEscrow.RowKind.Provider);
        rows[2] = SettlarkWorkflowEscrow.SettlementRow(analytics, 200_000, SettlarkWorkflowEscrow.RowKind.Provider);
        rows[3] = SettlarkWorkflowEscrow.SettlementRow(feeTo, FEE, SettlarkWorkflowEscrow.RowKind.Fee);
        rows[4] = SettlarkWorkflowEscrow.SettlementRow(merchant, 780_000, SettlarkWorkflowEscrow.RowKind.Merchant);
    }
}
