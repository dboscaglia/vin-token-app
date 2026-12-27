// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {VINPAY} from "../src/VINPAY.sol";

contract VINPAYTest is Test {
    VINPAY token;
    address ana = makeAddr("ana");

    function setUp() public {
        token = new VINPAY();
    }

    function test_RepartoInicial() public view {
        assertEq(token.totalSupply(), 1_000_000 ether);
        assertEq(token.balanceOf(address(this)), 500_000 ether);
        assertEq(token.balanceOf(address(token)), 500_000 ether);
    }

    function test_AnaReclama() public {
        vm.prank(ana);
        token.reclamar();
        assertEq(token.balanceOf(ana), 100 ether);
    }

    function test_NoPuedeReclamarDosVeces() public {
        vm.startPrank(ana);
        token.reclamar();
        uint256 desde = token.proximoReclamo(ana);
        vm.expectRevert(abi.encodeWithSelector(VINPAY.DebeEsperar.selector, desde));
        token.reclamar();
    }

    function test_PuedeReclamarAlDiaSiguiente() public {
        vm.startPrank(ana);
        token.reclamar();
        vm.warp(block.timestamp + 1 days);
        token.reclamar();
        assertEq(token.balanceOf(ana), 200 ether);
    }

    function testFuzz_Transferir(uint256 monto) public {
        monto = bound(monto, 0, 500_000 ether);
        assertTrue(token.transfer(ana, monto));
        assertEq(token.balanceOf(ana), monto);
        assertEq(token.totalSupply(), 1_000_000 ether);
    }
}
