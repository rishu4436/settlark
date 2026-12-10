// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";
import {SettlarkAgentVault} from "../src/SettlarkAgentVault.sol";
import {ChainGuard} from "../src/libraries/ChainGuard.sol";

contract ShortTransferToken is MockUSD8 {
    bool public shortTransfers;

    function setShort(bool value) external {
        shortTransfers = value;
    }

    function _update(address from, address to, uint256 amount) internal override {
        super._update(from, to, shortTransfers && from != address(0) && amount != 0 ? amount - 1 : amount);
    }
}

contract AgentVaultTest is Test {
    MockUSD8 internal token;
    SettlarkAgentVault internal vault;
    address internal owner;
    address internal agent;
    address internal seller;
    address internal other;
    uint64 internal expiry;

    function setUp() public {
        vm.chainId(31337);
        vm.warp(2 days + 1 hours);
        owner = makeAddr("owner");
        agent = makeAddr("agent");
        seller = makeAddr("seller");
        other = makeAddr("other");
        expiry = uint64(block.timestamp + 4 days);
        token = new MockUSD8();
        vault = new SettlarkAgentVault(address(token));
        token.mint(owner, 1e6);
        vm.startPrank(owner);
        token.approve(address(vault), 1e6);
        vault.deposit(1e6);
        vm.stopPrank();
    }

    function recipients(address recipient) internal pure returns (address[] memory out) {
        out = new address[](1);
        out[0] = recipient;
    }

    function grant(address recipient) internal {
        vm.prank(owner);
        vault.grant(agent, expiry, 100_000, 500_000, 300_000, recipients(recipient));
    }

    function pay(uint256 amount, uint256 ref, uint64 epoch) internal {
        vm.prank(agent);
        vault.pay(owner, seller, amount, bytes32(ref), epoch, expiry);
    }

    function testFullLifecycleAndNoAgentCustody() public {
        grant(seller);
        pay(30_000, 1, 1);
        assertEq(vault.balanceOfOwner(owner), 970_000);
        assertEq(vault.totalLiabilities(), 970_000);
        assertEq(token.balanceOf(seller), 30_000);
        assertEq(token.balanceOf(agent), 0);

        vm.prank(owner);
        vault.revoke(agent);
        vm.expectRevert(SettlarkAgentVault.NotAuthorized.selector);
        pay(30_000, 2, 1);

        vm.prank(owner);
        vault.withdraw(970_000);
        assertEq(token.balanceOf(owner), 970_000);
        assertEq(token.balanceOf(address(vault)), 0);
        assertEq(vault.totalLiabilities(), 0);
    }

    function testOwnerScopedReferenceAndWalletIsolation() public {
        grant(seller);
        vm.prank(other);
        vm.expectRevert(SettlarkAgentVault.NotAuthorized.selector);
        vault.pay(owner, seller, 30_000, bytes32(uint256(1)), 1, expiry);

        vm.prank(other);
        vm.expectRevert(SettlarkAgentVault.InsufficientBalance.selector);
        vault.withdraw(1);

        pay(30_000, 1, 1);
        vm.expectRevert(SettlarkAgentVault.AlreadyPaid.selector);
        pay(30_000, 1, 1);
        assertEq(token.balanceOf(seller), 30_000);
    }

    function testPerPaymentDailyAndLifetimeCaps() public {
        grant(seller);
        vm.expectRevert(SettlarkAgentVault.ExceedsCap.selector);
        pay(100_001, 9, 1);
        pay(100_000, 1, 1);
        pay(100_000, 2, 1);
        pay(100_000, 3, 1);
        assertEq(vault.remaining(owner, agent), 0);
        vm.expectRevert(SettlarkAgentVault.ExceedsCap.selector);
        pay(1, 4, 1);
        vm.warp(3 days);
        assertEq(vault.remaining(owner, agent), 100_000);
        pay(100_000, 4, 1);
        pay(80_000, 5, 1);
        assertEq(vault.remaining(owner, agent), 20_000);
        pay(20_000, 6, 1);
        vm.warp(4 days);
        vm.expectRevert(SettlarkAgentVault.ExceedsCap.selector);
        pay(1, 7, 1);
    }

    function testRegrantDiscardsOldRecipientsAndEpochButNotPaidRef() public {
        grant(seller);
        pay(30_000, 1, 1);
        grant(other);
        assertFalse(vault.allowed(owner, agent, seller));
        assertTrue(vault.allowed(owner, agent, other));
        vm.expectRevert(SettlarkAgentVault.NotAuthorized.selector);
        pay(1, 2, 1);
        vm.expectRevert(SettlarkAgentVault.DeniedRecipient.selector);
        pay(1, 2, 2);
        grant(seller);
        vm.expectRevert(SettlarkAgentVault.AlreadyPaid.selector);
        pay(30_000, 1, 3);
    }

    function testFreezeAllowsWithdrawalButDisablesAgentAndDeposits() public {
        grant(seller);
        vm.prank(owner);
        vault.setFrozen(true);
        vm.expectRevert(SettlarkAgentVault.Frozen.selector);
        pay(30_000, 1, 1);
        vm.prank(owner);
        vm.expectRevert(SettlarkAgentVault.Frozen.selector);
        vault.deposit(1);
        assertFalse(vault.allowed(owner, agent, seller));
        assertEq(vault.remaining(owner, agent), 0);
        vm.prank(owner);
        vault.withdraw(1e6);
        assertEq(vault.totalLiabilities(), 0);
    }

    function testDeadlinePolicyExpiryAndInvalidGrant() public {
        grant(seller);
        vm.prank(agent);
        vm.expectRevert(SettlarkAgentVault.InvalidTerms.selector);
        vault.pay(owner, seller, 1, bytes32(uint256(1)), 1, uint64(block.timestamp));
        vm.prank(owner);
        vm.expectRevert(SettlarkAgentVault.InvalidPolicy.selector);
        vault.grant(agent, expiry, 100_000, 500_000, 90_000, recipients(seller));
        expiry += 1 days;
        vm.warp(expiry - 1 days);
        vm.expectRevert(SettlarkAgentVault.NotAuthorized.selector);
        pay(1, 2, 1);
    }

    function testInexactTokenTransferRollsBackState() public {
        ShortTransferToken shortToken = new ShortTransferToken();
        SettlarkAgentVault shortVault = new SettlarkAgentVault(address(shortToken));
        shortToken.mint(owner, 1e6);
        vm.prank(owner);
        shortToken.approve(address(shortVault), 1e6);
        shortToken.setShort(true);
        vm.prank(owner);
        vm.expectRevert(SettlarkAgentVault.InexactTransfer.selector);
        shortVault.deposit(1e6);
        assertEq(shortVault.totalLiabilities(), 0);
        shortToken.setShort(false);
        vm.prank(owner);
        shortVault.deposit(1e6);
        vm.prank(owner);
        shortVault.grant(agent, expiry, 100_000, 500_000, 300_000, recipients(seller));
        shortToken.setShort(true);
        vm.prank(agent);
        vm.expectRevert(SettlarkAgentVault.InexactTransfer.selector);
        shortVault.pay(owner, seller, 30_000, bytes32(uint256(1)), 1, expiry);
        assertFalse(shortVault.paidRef(owner, bytes32(uint256(1))));
        assertEq(shortVault.balanceOfOwner(owner), 1e6);
        assertEq(shortToken.balanceOf(seller), 0);
    }

    function testDisallowedChainAndWrongAevumToken() public {
        vm.chainId(1);
        vm.expectRevert(abi.encodeWithSelector(ChainGuard.WrongChain.selector, 1));
        new SettlarkAgentVault(address(token));
        vm.chainId(44005);
        vm.expectRevert(SettlarkAgentVault.WrongToken.selector);
        new SettlarkAgentVault(address(token));
    }

    function testFuzz_Conservation(uint96 first, uint96 second, uint96 withdrawal) public {
        grant(seller);
        uint256 a = bound(first, 1, 100_000);
        uint256 b = bound(second, 1, 100_000);
        pay(a, 1, 1);
        pay(b, 2, 1);
        uint256 w = bound(withdrawal, 1, 1e6 - a - b);
        vm.prank(owner);
        vault.withdraw(w);
        assertEq(vault.totalLiabilities(), 1e6 - a - b - w);
        assertEq(token.balanceOf(address(vault)), vault.totalLiabilities());
        assertEq(token.balanceOf(seller), a + b);
        assertEq(token.balanceOf(owner), w);
    }
}
