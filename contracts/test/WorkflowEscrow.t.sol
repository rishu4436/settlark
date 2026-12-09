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
        _fund(orderId);
        vm.prank(agent);
        escrow.settle(orderId, _exampleRows(), 0, keccak256("delivery"));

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
        _fund(orderId);
        SettlarkWorkflowEscrow.SettlementRow[] memory expensive = _exampleRows();
        expensive[0].amount = 900_000;
        expensive[4].amount = 280_000;
        vm.prank(agent);
        vm.expectRevert(SettlarkWorkflowEscrow.OverProviderCap.selector);
        escrow.settle(orderId, expensive, 0, keccak256("delivery"));

        vm.prank(agent);
        escrow.settle(orderId, _exampleRows(), 0, keccak256("delivery"));
        assertEq(token.balanceOf(merchant), 780_000);
    }

    function test_revokedAgentCannotSettleAndPayerCanRefund() public {
        bytes32 orderId = keccak256("revoke");
        _fund(orderId);
        vm.prank(payer);
        escrow.revokeAgent(orderId);
        vm.prank(agent);
        vm.expectRevert(SettlarkWorkflowEscrow.Revoked.selector);
        escrow.settle(orderId, _exampleRows(), 0, keccak256("delivery"));
        vm.prank(payer);
        escrow.refund(orderId);
        assertEq(token.balanceOf(payer), 100e6);
    }

    function test_expiryRefundIsPublicAndSettleIsRejected() public {
        bytes32 orderId = keccak256("expiry");
        _fund(orderId);
        vm.warp(block.timestamp + 2 days);
        vm.prank(agent);
        vm.expectRevert(SettlarkWorkflowEscrow.Expired.selector);
        escrow.settle(orderId, _exampleRows(), 0, keccak256("delivery"));
        vm.prank(makeAddr("stranger"));
        escrow.refund(orderId);
        assertEq(token.balanceOf(payer), 100e6);
    }

    function test_strangerCannotRefundEarly() public {
        bytes32 orderId = keccak256("early");
        _fund(orderId);
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(SettlarkWorkflowEscrow.Unauthorized.selector);
        escrow.refund(orderId);
    }

    function test_unauthorizedRecipientReverts() public {
        bytes32 orderId = keccak256("stranger-pay");
        _fund(orderId);
        SettlarkWorkflowEscrow.SettlementRow[] memory rows = _exampleRows();
        rows[0].recipient = makeAddr("thief");
        vm.prank(agent);
        vm.expectRevert(SettlarkWorkflowEscrow.NotAllowlisted.selector);
        escrow.settle(orderId, rows, 0, keccak256("delivery"));
        assertEq(token.balanceOf(address(escrow)), GROSS);
    }

    function test_pauseBlocksSettlementAndStillRefunds() public {
        bytes32 orderId = keccak256("pause");
        _fund(orderId);
        vm.prank(guardian);
        escrow.pause();
        vm.prank(agent);
        vm.expectRevert(SettlarkWorkflowEscrow.EnforcedPause.selector);
        escrow.settle(orderId, _exampleRows(), 0, keccak256("delivery"));
        vm.prank(payer);
        escrow.refund(orderId);
        assertEq(token.balanceOf(payer), 100e6);
    }

    function test_prepaidSpendIsIrreversibleAndRemainderRefunds() public {
        bytes32 orderId = keccak256("prepaid");
        _fund(orderId);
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
        _fund(orderId);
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
        _fund(a);
        _fund(b);
        vm.prank(agent);
        escrow.settle(a, _exampleRows(), 0, keccak256("delivery"));
        assertEq(token.balanceOf(address(escrow)), GROSS);
        assertEq(escrow.totalLiabilities(), GROSS);
        vm.prank(payer);
        escrow.refund(b);
        assertEq(token.balanceOf(address(escrow)), 0);
    }

    function test_replayAndInfeasiblePolicy() public {
        bytes32 orderId = keccak256("replay");
        _fund(orderId);
        vm.prank(agent);
        escrow.settle(orderId, _exampleRows(), 0, keccak256("delivery"));
        vm.prank(agent);
        vm.expectRevert(SettlarkWorkflowEscrow.BadStatus.selector);
        escrow.settle(orderId, _exampleRows(), 0, keccak256("delivery"));

        SettlarkWorkflowEscrow.Terms memory terms = _baseTerms();
        terms.maxProviderCost = 1_900_000;
        terms.recipientsHash = _hash(_caps());
        vm.prank(payer);
        vm.expectRevert(SettlarkWorkflowEscrow.Infeasible.selector);
        escrow.fund(keccak256("bad-policy"), terms, _caps());
    }

    function test_lowerFinalChargeStillMeetsMargin() public {
        bytes32 orderId = keccak256("cheaper");
        _fund(orderId);
        SettlarkWorkflowEscrow.SettlementRow[] memory rows = new SettlarkWorkflowEscrow.SettlementRow[](3);
        rows[0] = SettlarkWorkflowEscrow.SettlementRow(data, 200_000, SettlarkWorkflowEscrow.RowKind.Provider);
        rows[1] = SettlarkWorkflowEscrow.SettlementRow(feeTo, FEE, SettlarkWorkflowEscrow.RowKind.Fee);
        rows[2] = SettlarkWorkflowEscrow.SettlementRow(merchant, 780_000, SettlarkWorkflowEscrow.RowKind.Merchant);
        vm.prank(agent);
        escrow.settle(orderId, rows, 1_000_000, keccak256("delivery"));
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
        _fund(orderId);
        SettlarkWorkflowEscrow.SettlementRow[] memory rows = _exampleRows();
        rows[0].amount = da;
        rows[1].amount = db;
        rows[2].amount = dc;
        rows[4].amount = net;
        uint256 payerBefore = token.balanceOf(payer);
        vm.prank(agent);
        escrow.settle(orderId, rows, 0, keccak256("delivery"));
        assertEq(token.balanceOf(address(escrow)), 0);
        assertEq(
            token.balanceOf(data) + token.balanceOf(compute) + token.balanceOf(analytics) + token.balanceOf(feeTo)
                + token.balanceOf(merchant),
            GROSS
        );
        assertEq(token.balanceOf(payer), payerBefore);
    }

    function _fund(bytes32 orderId) internal {
        SettlarkWorkflowEscrow.Terms memory terms = _terms();
        SettlarkWorkflowEscrow.RecipientCap[] memory caps = _caps();
        vm.prank(payer);
        escrow.fund(orderId, terms, caps);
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
