// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {SettlarkCheckout} from "../../src/SettlarkCheckout.sol";
import {SettlarkWorkflowEscrow} from "../../src/SettlarkWorkflowEscrow.sol";

interface IForkToken {
    function decimals() external view returns (uint8);
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
}

/// @notice Local fork of Aevum against the real tUSD8. `deal` changes the fork only.
contract AevumForkTest is Test {
    IForkToken internal constant TUSD8 = IForkToken(0x456569838f1d43009A91ebA4263147Afd7233483);

    function setUp() public {
        vm.createSelectFork(vm.rpcUrl("aevum"));
    }

    function test_realTokenDomainAndDecimals() public view {
        assertEq(block.chainid, 44005);
        assertEq(TUSD8.decimals(), 6);
        bytes32 expected = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("tUSD8"),
                keccak256("2"),
                uint256(44005),
                address(TUSD8)
            )
        );
        assertEq(TUSD8.DOMAIN_SEPARATOR(), expected);
    }

    function test_forkCheckoutPaysRealToken() public {
        address merchant = makeAddr("merchant");
        address buyer = makeAddr("buyer");
        SettlarkCheckout checkout = new SettlarkCheckout(address(TUSD8));
        deal(address(TUSD8), buyer, 5e6);
        vm.prank(merchant);
        bytes32 id = checkout.create(
            keccak256("fork-invoice"), buyer, 2e6, uint64(block.timestamp + 1 days), keccak256("terms")
        );
        vm.startPrank(buyer);
        TUSD8.approve(address(checkout), 2e6);
        checkout.pay(id, merchant, 2e6, keccak256("terms"));
        vm.stopPrank();
        assertEq(TUSD8.balanceOf(merchant), 2e6);
    }

    function test_forkEscrowSettlesExample() public {
        address payer = makeAddr("payer");
        address merchant = makeAddr("merchant");
        address agent = makeAddr("agent");
        address feeTo = makeAddr("fee");
        address data = makeAddr("data");
        address compute = makeAddr("compute");
        address analytics = makeAddr("analytics");
        SettlarkWorkflowEscrow escrow = new SettlarkWorkflowEscrow(address(TUSD8), makeAddr("guardian"));
        deal(address(TUSD8), payer, 2e6);

        SettlarkWorkflowEscrow.RecipientCap[] memory caps = new SettlarkWorkflowEscrow.RecipientCap[](5);
        caps[0] = SettlarkWorkflowEscrow.RecipientCap(merchant, 1_980_000);
        caps[1] = SettlarkWorkflowEscrow.RecipientCap(feeTo, 20_000);
        caps[2] = SettlarkWorkflowEscrow.RecipientCap(data, 400_000);
        caps[3] = SettlarkWorkflowEscrow.RecipientCap(compute, 600_000);
        caps[4] = SettlarkWorkflowEscrow.RecipientCap(analytics, 200_000);
        SettlarkWorkflowEscrow.Terms memory terms;
        terms.payer = payer;
        terms.merchant = merchant;
        terms.agent = agent;
        terms.feeRecipient = feeTo;
        terms.grossPrice = 2_000_000;
        terms.maxProviderCost = 1_380_000;
        terms.platformFee = 20_000;
        terms.maxPerAction = 1_380_000;
        terms.minMarginBps = 3_000;
        terms.expiry = uint64(block.timestamp + 1 days);
        terms.policyVersion = 1;
        terms.workflowHash = keccak256("fork-workflow");
        terms.recipientsHash = escrow.hashCaps(caps);

        vm.startPrank(payer);
        TUSD8.approve(address(escrow), 2e6);
        bytes32 orderId = escrow.fund(keccak256("fork-order"), terms, caps);
        vm.stopPrank();

        SettlarkWorkflowEscrow.SettlementRow[] memory rows = new SettlarkWorkflowEscrow.SettlementRow[](5);
        rows[0] = SettlarkWorkflowEscrow.SettlementRow(data, 400_000, SettlarkWorkflowEscrow.RowKind.Provider);
        rows[1] = SettlarkWorkflowEscrow.SettlementRow(compute, 600_000, SettlarkWorkflowEscrow.RowKind.Provider);
        rows[2] = SettlarkWorkflowEscrow.SettlementRow(analytics, 200_000, SettlarkWorkflowEscrow.RowKind.Provider);
        rows[3] = SettlarkWorkflowEscrow.SettlementRow(feeTo, 20_000, SettlarkWorkflowEscrow.RowKind.Fee);
        rows[4] = SettlarkWorkflowEscrow.SettlementRow(merchant, 780_000, SettlarkWorkflowEscrow.RowKind.Merchant);
        vm.prank(agent);
        escrow.settle(orderId, rows, 0, keccak256("fork-output"), keccak256("fork-receipt"));
        assertEq(TUSD8.balanceOf(merchant), 780_000);
        assertEq(
            TUSD8.balanceOf(data) + TUSD8.balanceOf(compute) + TUSD8.balanceOf(analytics) + TUSD8.balanceOf(feeTo),
            1_220_000
        );
        assertEq(TUSD8.balanceOf(address(escrow)), 0);
    }
}
