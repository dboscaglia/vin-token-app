// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC721Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {ReceiptNFT} from "../src/ReceiptNFT.sol";

contract ReceiptNFTTest is Test {
    ReceiptNFT nft;
    address gateway = makeAddr("gateway");
    address ana = makeAddr("ana");
    address beto = makeAddr("beto");
    address bodega = makeAddr("bodega");

    function setUp() public {
        vm.warp(1_800_000_000);
        nft = new ReceiptNFT("ipfs://ejemplo/recibo.png");
        nft.grantRole(nft.EMISOR_ROLE(), gateway);
    }

    function _pago(bytes32 paymentId) internal view returns (ReceiptNFT.Pago memory) {
        return ReceiptNFT.Pago({
            paymentId: paymentId,
            concepto: ReceiptNFT.Concepto.Compra,
            pagador: ana,
            cobrador: bodega,
            monto: 50.05 ether,
            comision: 1.5 ether,
            botella: 7
        });
    }

    function _emitir(ReceiptNFT.Pago memory pago) internal returns (uint256) {
        vm.prank(gateway);
        return nft.mintReceipt(ana, pago);
    }

    function _json(uint256 reciboId) internal view returns (string memory) {
        string memory codificado = vm.replace(nft.tokenURI(reciboId), "data:application/json;base64,", "");
        return string(Base64.decode(codificado));
    }

    function _valor(string memory json, uint256 i) internal pure returns (string memory) {
        return vm.parseJsonString(json, string.concat(".attributes[", vm.toString(i), "].value"));
    }

    function test_EmiteUnReciboPorPago() public {
        vm.expectEmit();
        emit ReceiptNFT.ReciboEmitido("pago-1", 1, ana, 50.05 ether);
        assertEq(_emitir(_pago("pago-1")), 1);
        assertEq(_emitir(_pago("pago-2")), 2);

        assertEq(nft.ownerOf(1), ana);
        assertEq(nft.totalRecibos(), 2);
        assertEq(nft.reciboDePago("pago-2"), 2);
    }

    function test_SoloElEmisorPuedeEmitir() public {
        bytes32 rol = nft.EMISOR_ROLE();
        // ni siquiera el administrador que desplegó puede emitir
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, address(this), rol)
        );
        nft.mintReceipt(ana, _pago("pago-1"));
    }

    function test_NoHayDosRecibosParaElMismoPago() public {
        _emitir(_pago("pago-1"));
        vm.expectRevert(abi.encodeWithSelector(ReceiptNFT.PagoYaTieneRecibo.selector, bytes32("pago-1"), 1));
        _emitir(_pago("pago-1"));
    }

    function test_NoSePuedeTransferir() public {
        _emitir(_pago("pago-1"));
        bytes memory error_ = abi.encodeWithSelector(ReceiptNFT.ReciboIntransferible.selector, 1);

        vm.startPrank(ana);
        vm.expectRevert(error_);
        nft.transferFrom(ana, beto, 1);
        vm.expectRevert(error_);
        nft.safeTransferFrom(ana, beto, 1);

        nft.approve(beto, 1);
        vm.stopPrank();
        vm.prank(beto);
        vm.expectRevert(error_);
        nft.transferFrom(ana, beto, 1);

        assertEq(nft.ownerOf(1), ana);
    }

    function test_ElTitularPuedeQuemarYElPagoNoSeReutiliza() public {
        _emitir(_pago("pago-1"));
        vm.prank(ana);
        nft.quemar(1);

        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, 1));
        nft.tokenURI(1);
        assertEq(nft.totalRecibos(), 1);

        vm.expectRevert(abi.encodeWithSelector(ReceiptNFT.PagoYaTieneRecibo.selector, bytes32("pago-1"), 1));
        _emitir(_pago("pago-1"));
    }

    function test_OtraPersonaNoPuedeQuemar() public {
        _emitir(_pago("pago-1"));
        vm.prank(beto);
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721InsufficientApproval.selector, beto, 1));
        nft.quemar(1);
    }

    function test_EmiteAUnContratoSinReceptor() public {
        // address(this) no implementa onERC721Received: con _safeMint esto fallaría
        vm.prank(gateway);
        nft.mintReceipt(address(this), _pago("pago-1"));
        assertEq(nft.ownerOf(1), address(this));
    }

    function test_MetadataOnChain() public {
        _emitir(_pago("pago-1"));
        string memory json = _json(1);

        assertEq(vm.parseJsonString(json, ".name"), "Recibo Vin Token #1");
        assertEq(vm.parseJsonString(json, ".image"), "ipfs://ejemplo/recibo.png");
        assertEq(_valor(json, 0), "Compra");
        assertEq(_valor(json, 1), "50.05");
        assertEq(_valor(json, 2), "1.5");
        assertEq(_valor(json, 3), vm.toString(ana));
        assertEq(_valor(json, 4), vm.toString(bodega));
        assertEq(_valor(json, 5), "7");
        assertEq(_valor(json, 6), vm.toString(bytes32("pago-1")));
        assertEq(vm.parseJsonUint(json, ".attributes[7].value"), 1_800_000_000);
    }

    function test_CadaConceptoTieneSuNombre() public {
        string[5] memory nombres = ["Compra", unicode"Tokenización", "Custodia", "Regalo", "Canje"];
        for (uint256 i; i < nombres.length; i++) {
            ReceiptNFT.Pago memory pago = _pago(bytes32(i + 1));
            pago.concepto = ReceiptNFT.Concepto(i);
            assertEq(_valor(_json(_emitir(pago)), 0), nombres[i]);
        }
    }

    function test_PagoSinBotella() public {
        ReceiptNFT.Pago memory pago = _pago("lote-1");
        pago.concepto = ReceiptNFT.Concepto.Tokenizacion;
        pago.botella = 0;
        _emitir(pago);
        assertEq(_valor(_json(1), 5), "No aplica");
    }

    function test_ElAdminCambiaLaImagen() public {
        _emitir(_pago("pago-1"));
        nft.cambiarImagen("ipfs://otra");
        assertEq(vm.parseJsonString(_json(1), ".image"), "ipfs://otra");
    }

    function test_OtraPersonaNoCambiaLaImagen() public {
        vm.expectRevert(
            abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, ana, bytes32(0))
        );
        vm.prank(ana);
        nft.cambiarImagen("ipfs://otra");
    }

    function test_InterfacesQueDeclara() public view {
        assertTrue(nft.supportsInterface(type(IERC721).interfaceId));
        assertTrue(nft.supportsInterface(type(IAccessControl).interfaceId));
    }

    function testFuzz_NuncaSeTransfiere(address destino) public {
        vm.assume(destino != address(0));
        _emitir(_pago("pago-1"));
        vm.prank(ana);
        vm.expectRevert(abi.encodeWithSelector(ReceiptNFT.ReciboIntransferible.selector, 1));
        nft.transferFrom(ana, destino, 1);
    }

    function testFuzz_ElMontoDelReciboEsExacto(uint256 monto) public {
        ReceiptNFT.Pago memory pago = _pago("pago-1");
        pago.monto = monto;
        _emitir(pago);

        // rearma el número a partir del texto y lo compara con el original
        string[] memory partes = vm.split(_valor(_json(1), 1), ".");
        uint256 leido = vm.parseUint(partes[0]) * 1 ether;
        if (partes.length == 2) {
            leido += vm.parseUint(partes[1]) * 10 ** (18 - bytes(partes[1]).length);
        }
        assertEq(leido, monto);
    }
}
