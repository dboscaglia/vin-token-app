// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";

/// @title VINPAY: moneda de prueba para pagar en Vin Token (1 VINPAY = 1 USD)
contract VINPAY is ERC20, ERC20Permit {
    uint256 public constant SUPPLY_TOTAL = 1_000_000 ether;
    uint256 public constant MONTO_FAUCET = 100 ether;
    uint256 public constant ESPERA = 1 days;

    mapping(address cuenta => uint256 momento) public proximoReclamo;

    event FaucetReclamado(address indexed cuenta, uint256 monto);

    error DebeEsperar(uint256 disponibleDesde);

    constructor() ERC20("VINPAY", "VINPAY") ERC20Permit("VINPAY") {
        _mint(msg.sender, SUPPLY_TOTAL / 2);
        _mint(address(this), SUPPLY_TOTAL / 2);
    }

    function reclamar() external {
        uint256 disponibleDesde = proximoReclamo[msg.sender];
        if (block.timestamp < disponibleDesde) revert DebeEsperar(disponibleDesde);

        proximoReclamo[msg.sender] = block.timestamp + ESPERA;
        emit FaucetReclamado(msg.sender, MONTO_FAUCET);
        _transfer(address(this), msg.sender, MONTO_FAUCET);
    }
}
