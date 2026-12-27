// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, VmSafe} from "forge-std/Script.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {PaymentGateway} from "../src/PaymentGateway.sol";
import {ReceiptNFT} from "../src/ReceiptNFT.sol";
import {VINPAY} from "../src/VINPAY.sol";
import {VinToken} from "../src/VinToken.sol";

/// @notice Publica los cuatro contratos y les da permisos entre ellos. Sirve para cualquier red:
///         la red y la cuenta se eligen al ejecutarlo, y acá no hay ninguna clave.
contract Deploy is Script {
    bytes constant IMAGEN_RECIBO =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#5b1129"/><text x="100" y="95" fill="#fff" font-family="serif" font-size="24" text-anchor="middle">Vin Token</text><text x="100" y="125" fill="#e8c9a0" font-family="serif" font-size="16" text-anchor="middle">Recibo</text></svg>';

    function run() external {
        address tesoreria = vm.envOr("TESORERIA", msg.sender);

        vm.startBroadcast();
        VINPAY vinpay = new VINPAY();
        VinToken vino = new VinToken();
        ReceiptNFT recibos = new ReceiptNFT(string.concat("data:image/svg+xml;base64,", Base64.encode(IMAGEN_RECIBO)));
        PaymentGateway gateway = new PaymentGateway(vinpay, vino, recibos, tesoreria);

        vino.grantRole(vino.OPERADOR_ROLE(), address(gateway)); // mueve botellas
        recibos.grantRole(recibos.EMISOR_ROLE(), address(gateway)); // emite recibos
        vm.stopBroadcast();

        // En un ensayo sin --broadcast no hay contratos publicados, así que no se guarda nada
        if (!vm.isContext(VmSafe.ForgeContext.ScriptBroadcast)) return;
        vm.createDir("deployments", true); // en una copia recién bajada del repo todavía no existe
        string memory json = "contratos";
        vm.serializeUint(json, "chainId", block.chainid);
        vm.serializeAddress(json, "vinpay", address(vinpay));
        vm.serializeAddress(json, "vinToken", address(vino));
        vm.serializeAddress(json, "recibos", address(recibos));
        vm.writeJson(vm.serializeAddress(json, "gateway", address(gateway)), archivo());
    }

    /// @notice Lee la red, después de publicar, y falla si algo no quedó conectado
    function verificar() external view {
        string memory json = vm.readFile(archivo());
        VinToken vino = VinToken(vm.parseJsonAddress(json, ".vinToken"));
        ReceiptNFT recibos = ReceiptNFT(vm.parseJsonAddress(json, ".recibos"));
        PaymentGateway gateway = PaymentGateway(vm.parseJsonAddress(json, ".gateway"));

        require(address(gateway.VINPAY()) == vm.parseJsonAddress(json, ".vinpay"), "gateway: otra moneda");
        require(address(gateway.VINO()) == address(vino), "gateway: otro VinToken");
        require(address(gateway.RECIBOS()) == address(recibos), "gateway: otros recibos");
        require(vino.hasRole(vino.OPERADOR_ROLE(), address(gateway)), "el gateway no puede mover botellas");
        require(recibos.hasRole(recibos.EMISOR_ROLE(), address(gateway)), "el gateway no puede emitir recibos");
    }

    function archivo() public view returns (string memory) {
        return string.concat("deployments/", vm.toString(block.chainid), ".json");
    }
}
