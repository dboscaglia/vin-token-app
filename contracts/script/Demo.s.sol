// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script} from "forge-std/Script.sol";
import {PaymentGateway} from "../src/PaymentGateway.sol";
import {VINPAY} from "../src/VINPAY.sol";
import {VinToken} from "../src/VinToken.sol";

/// @notice Carga datos de ejemplo en la blockchain local, después de Deploy
contract Demo is Script {
    // Cuentas de prueba de Anvil. Sus claves son públicas: nunca usarlas en una red real
    address constant ADMIN = 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266;
    address constant BODEGA = 0x70997970C51812dc3A010C7d01b50e0d17dc79C8;
    address constant VERIFICADOR = 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC;
    address constant CAVA = 0x90F79bf6EB2c4f870365E785982E1f101E93b906;
    address constant VENDEDOR = 0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65;
    address constant COMPRADOR = 0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc;

    VINPAY vinpay;
    VinToken vino;
    PaymentGateway gateway;

    function run() external {
        require(block.chainid == 31337, "los datos de ejemplo son solo para la red local");
        string memory json = vm.readFile("deployments/31337.json");
        vinpay = VINPAY(vm.parseJsonAddress(json, ".vinpay"));
        vino = VinToken(vm.parseJsonAddress(json, ".vinToken"));
        gateway = PaymentGateway(vm.parseJsonAddress(json, ".gateway"));

        vm.startBroadcast(ADMIN);
        vino.grantRole(vino.BODEGA_ROLE(), BODEGA);
        vino.grantRole(vino.VERIFICADOR_ROLE(), VERIFICADOR);
        vino.grantRole(vino.CAVA_ROLE(), CAVA);
        vino.grantRole(vino.KYC_ROLE(), ADMIN);
        vino.aprobarWallet(BODEGA);
        vino.aprobarWallet(VENDEDOR);
        vino.aprobarWallet(COMPRADOR);
        require(vinpay.transfer(BODEGA, 100 ether));
        require(vinpay.transfer(VENDEDOR, 200 ether));
        require(vinpay.transfer(COMPRADOR, 1_000 ether));
        vm.stopBroadcast();

        vm.broadcast(BODEGA);
        uint256 loteId = vino.registrarLote(
            VinToken.DatosLote({
                vino: "Gran Reserva de la Bodega Demo",
                varietal: "Malbec",
                cosecha: 2018,
                cantidad: 12,
                cava: CAVA,
                hashCertificado: keccak256("certificado de ejemplo"),
                uri: "ipfs://ejemplo/"
            })
        );
        vm.broadcast(VERIFICADOR);
        vino.verificarLote(loteId, keccak256("verificacion de ejemplo"));
        vm.broadcast(CAVA);
        vino.confirmarCustodia(loteId, keccak256("custodia de ejemplo"));
        vm.broadcast(ADMIN);
        vino.tokenizarLote(loteId);

        vm.startBroadcast(BODEGA);
        vinpay.approve(address(gateway), 24 ether); // 2 VINPAY por botella
        gateway.pagarTokenizacion(loteId);
        vm.stopBroadcast();

        // La misma cosecha, a distinto precio: la primera y la última valen más
        _publicar(BODEGA, 1, 300 ether);
        _publicar(BODEGA, 5, 150 ether);
        _publicar(BODEGA, 7, 150 ether);
        _publicar(BODEGA, 12, 250 ether);

        // El vendedor compra la 5 y la revende
        vm.startBroadcast(VENDEDOR);
        vinpay.approve(address(gateway), 150 ether);
        gateway.payForPurchase(5, 150 ether);
        vm.stopBroadcast();
        _publicar(VENDEDOR, 5, 180 ether);
    }

    function _publicar(address titular, uint256 tokenId, uint256 precio) private {
        vm.startBroadcast(titular);
        vino.approve(address(gateway), tokenId);
        gateway.publicar(tokenId, precio);
        vm.stopBroadcast();
    }
}
