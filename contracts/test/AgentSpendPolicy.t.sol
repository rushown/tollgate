// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {AgentSpendPolicy} from "../src/AgentSpendPolicy.sol";

contract AgentSpendPolicyTest is Test {
    AgentSpendPolicy p;
    address owner = address(0xA11CE);
    address agent = address(0xB0B);
    address payee = address(0xCAFE);

    function setUp() public {
        p = new AgentSpendPolicy(owner);
        vm.startPrank(owner);
        p.setLimits(agent, 100, 250);
        p.setPayee(agent, payee, true);
        vm.stopPrank();
    }

    function test_record() public {
        vm.prank(agent); p.recordSpend(payee, 100, bytes32("p1"), bytes32("t1"));
        assertEq(p.spentOnDay(agent, block.timestamp / 1 days), 100);
    }

    function test_revert_overPerTx() public {
        vm.prank(agent); vm.expectRevert(AgentSpendPolicy.OverPerTx.selector);
        p.recordSpend(payee, 101, bytes32("p1"), bytes32("t1"));
    }

    function test_revert_overDaily() public {
        vm.startPrank(agent);
        p.recordSpend(payee, 100, bytes32("p1"), 0);
        p.recordSpend(payee, 100, bytes32("p2"), 0);
        vm.expectRevert(AgentSpendPolicy.OverDaily.selector);
        p.recordSpend(payee, 100, bytes32("p3"), 0);
        vm.stopPrank();
    }

    function test_dailyResets() public {
        vm.startPrank(agent);
        p.recordSpend(payee, 100, bytes32("p1"), 0);
        p.recordSpend(payee, 100, bytes32("p2"), 0);
        vm.warp(block.timestamp + 1 days);
        p.recordSpend(payee, 100, bytes32("p3"), 0);
        vm.stopPrank();
    }

    function test_revert_replay() public {
        vm.startPrank(agent);
        p.recordSpend(payee, 10, bytes32("p1"), 0);
        vm.expectRevert(AgentSpendPolicy.AlreadyRecorded.selector);
        p.recordSpend(payee, 10, bytes32("p1"), 0);
        vm.stopPrank();
    }

    function test_revert_unknownPayee() public {
        vm.prank(agent); vm.expectRevert(AgentSpendPolicy.PayeeNotAllowed.selector);
        p.recordSpend(address(0xBAD), 10, bytes32("p1"), 0);
    }

    function test_revert_paused() public {
        vm.prank(owner); p.setPaused(true);
        vm.prank(agent); vm.expectRevert(AgentSpendPolicy.IsPaused.selector);
        p.recordSpend(payee, 10, bytes32("p1"), 0);
    }

    function test_revert_nonOwnerAdmin() public {
        vm.prank(agent); vm.expectRevert(AgentSpendPolicy.NotOwner.selector);
        p.setLimits(agent, type(uint128).max, type(uint128).max);
    }

    function test_twoStepOwnership() public {
        vm.prank(owner); p.transferOwnership(agent);
        assertEq(p.owner(), owner);
        vm.prank(agent); p.acceptOwnership();
        assertEq(p.owner(), agent);
    }

    function testFuzz_neverExceedsDaily(uint64 a, uint64 b) public {
        vm.startPrank(agent);
        try p.recordSpend(payee, a, bytes32("p1"), 0) {} catch {}
        try p.recordSpend(payee, b, bytes32("p2"), 0) {} catch {}
        vm.stopPrank();
        assertLe(p.spentOnDay(agent, block.timestamp / 1 days), 250);
    }
}
