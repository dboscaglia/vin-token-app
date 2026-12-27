// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script} from "forge-std/Script.sol";
import {PaymentGateway} from "../src/PaymentGateway.sol";
import {VINPAY} from "../src/VINPAY.sol";
import {VinToken} from "../src/VinToken.sol";

/// @notice Carga datos de ejemplo en la red local o en Base Sepolia, una sola vez y después de Deploy
contract Demo is Script {
    uint256 constant GAS_POR_CUENTA = 0.0001 ether; // sobra para lo que hace cada una en Base Sepolia

    // El administrador es quien ejecuta el script
    address BODEGA;
    address VERIFICADOR;
    address CAVA;
    address VENDEDOR;
    address COMPRADOR;

    VINPAY vinpay;
    VinToken vino;
    PaymentGateway gateway;

    function run() external {
        bool local = block.chainid == 31337;
        require(local || block.chainid == 84532, "los datos de ejemplo son solo para redes de prueba");
        string memory json = vm.readFile(string.concat("deployments/", vm.toString(block.chainid), ".json"));
        vinpay = VINPAY(vm.parseJsonAddress(json, ".vinpay"));
        vino = VinToken(vm.parseJsonAddress(json, ".vinToken"));
        gateway = PaymentGateway(vm.parseJsonAddress(json, ".gateway"));
        require(vino.totalLotes() == 0, "los datos de ejemplo ya estaban cargados");

        if (local) {
            // Cuentas de prueba de Anvil. Sus claves son públicas: nunca usarlas en una red real
            BODEGA = 0x70997970C51812dc3A010C7d01b50e0d17dc79C8;
            VERIFICADOR = 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC;
            CAVA = 0x90F79bf6EB2c4f870365E785982E1f101E93b906;
            VENDEDOR = 0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65;
            COMPRADOR = 0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc;
        } else {
            _prepararTestnet();
        }

        vm.startBroadcast(msg.sender);
        vino.grantRole(vino.BODEGA_ROLE(), BODEGA);
        vino.grantRole(vino.VERIFICADOR_ROLE(), VERIFICADOR);
        vino.grantRole(vino.CAVA_ROLE(), CAVA);
        vino.grantRole(vino.KYC_ROLE(), msg.sender);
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
        vm.broadcast(msg.sender);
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

    /// @dev Las cuentas salen de FRASE_DEMO, una frase propia que solo se usa en la red de prueba
    function _prepararTestnet() private {
        string memory frase = vm.envString("FRASE_DEMO");
        // la de Anvil es pública: cualquiera podría usar esas cuentas
        require(
            keccak256(bytes(frase)) != keccak256("test test test test test test test test test test test junk"),
            "FRASE_DEMO no puede ser la frase de Anvil"
        );
        BODEGA = _cuenta(frase, 1);
        VERIFICADOR = _cuenta(frase, 2);
        CAVA = _cuenta(frase, 3);
        VENDEDOR = _cuenta(frase, 4);
        COMPRADOR = vm.envAddress("WALLET_DEMO"); // la wallet propia de quien muestra la demo
        address relayer = _cuenta(frase, 7);
        address custodio = _cuenta(frase, 8);

        vm.startBroadcast(msg.sender);
        payable(BODEGA).transfer(GAS_POR_CUENTA);
        payable(VERIFICADOR).transfer(GAS_POR_CUENTA);
        payable(CAVA).transfer(GAS_POR_CUENTA);
        payable(VENDEDOR).transfer(GAS_POR_CUENTA);
        payable(relayer).transfer(4 * GAS_POR_CUENTA);
        payable(custodio).transfer(4 * GAS_POR_CUENTA); // además paga el gas de los retiros

        vinpay.approve(address(gateway), 50_000 ether);
        gateway.depositarLiquidez(50_000 ether);
        gateway.grantRole(gateway.RELAYER_ROLE(), relayer);
        require(vinpay.transfer(custodio, 1_000 ether));
        vino.grantRole(vino.KYC_ROLE(), custodio);
        vm.stopBroadcast();
    }

    function _cuenta(string memory frase, uint32 indice) private returns (address) {
        return vm.rememberKey(vm.deriveKey(frase, indice));
    }

    function _publicar(address titular, uint256 tokenId, uint256 precio) private {
        vm.startBroadcast(titular);
        vino.approve(address(gateway), tokenId);
        gateway.publicar(tokenId, precio);
        vm.stopBroadcast();
    }
}
