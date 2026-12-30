// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC721Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {PaymentGateway} from "../src/PaymentGateway.sol";
import {ReceiptNFT} from "../src/ReceiptNFT.sol";
import {VINPAY} from "../src/VINPAY.sol";
import {VinToken} from "../src/VinToken.sol";
import {VinTokenBase} from "./VinToken.t.sol";

abstract contract GatewayBase is VinTokenBase {
    IERC20 vinpay;
    ReceiptNFT recibos;
    PaymentGateway pagos;
    address tesoreria = makeAddr("tesoreria");
    address relayer = makeAddr("relayer");

    function setUp() public virtual override {
        VinTokenBase.setUp();
        vm.warp(1_800_000_000);
        vinpay = _crearMoneda();

        vm.startPrank(admin);
        recibos = new ReceiptNFT("ipfs://ejemplo/recibo.png");
        pagos = new PaymentGateway(vinpay, vino, recibos, tesoreria);
        gateway = address(pagos);
        vino.grantRole(vino.OPERADOR_ROLE(), gateway);
        recibos.grantRole(recibos.EMISOR_ROLE(), gateway);
        pagos.grantRole(pagos.RELAYER_ROLE(), relayer);
        vm.stopPrank();

        vm.prank(kyc);
        vino.aprobarWallet(beto);
        address[4] memory cuentas = [admin, bodega, ana, beto];
        for (uint256 i; i < cuentas.length; i++) {
            assertTrue(vinpay.transfer(cuentas[i], 50_000 ether));
            vm.prank(cuentas[i]);
            vinpay.approve(gateway, type(uint256).max);
        }
    }

    function _crearMoneda() internal virtual returns (IERC20) {
        return new VINPAY();
    }

    /// @dev Lote de 12 ya tokenizado y con la tokenización paga: botellas 1 a 12, de la bodega
    function _loteHabilitado() internal returns (uint256 loteId) {
        loteId = _tokenizar(12);
        vm.prank(bodega);
        pagos.pagarTokenizacion(loteId);
    }

    function _publicar(uint256 tokenId, uint256 precio) internal {
        address titular = vino.ownerOf(tokenId);
        vm.startPrank(titular);
        vino.approve(gateway, tokenId);
        pagos.publicar(tokenId, precio);
        vm.stopPrank();
    }

    function _fondear(uint256 monto) internal {
        vm.prank(admin);
        pagos.depositarLiquidez(monto);
    }

    function _pagarCustodia(uint256 tokenId, uint16 meses) internal {
        vm.prank(vino.ownerOf(tokenId));
        pagos.pagarCustodia(tokenId, meses);
    }

    function _solicitarCanje(uint256 tokenId) internal {
        vm.startPrank(vino.ownerOf(tokenId));
        vino.approve(gateway, tokenId);
        pagos.solicitarCanje(tokenId);
        vm.stopPrank();
    }

    function _saldo(address cuenta) internal view returns (uint256) {
        return vinpay.balanceOf(cuenta);
    }
}

contract PaymentGatewayTest is GatewayBase {
    uint256 loteId;
    uint256 inicial; // lo que ya cobró la tesorería por tokenizar

    function setUp() public override {
        super.setUp();
        loteId = _loteHabilitado();
        inicial = pagos.pendienteDeRetiro(tesoreria);
    }

    function _esperarFaltaDeRol(address cuenta, bytes32 rol) internal {
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, cuenta, rol));
    }

    /// @dev Lee el último recibo emitido
    function _ultimoRecibo() internal view returns (ReceiptNFT.Pago memory pago, address titular) {
        uint256 id = recibos.totalRecibos();
        (pago,) = recibos.recibos(id);
        titular = recibos.ownerOf(id);
    }

    function _assertRecibo(
        ReceiptNFT.Concepto concepto,
        address titular,
        address pagador,
        address cobrador,
        uint256 monto,
        uint256 comision,
        uint256 botella
    ) internal view {
        (ReceiptNFT.Pago memory p, address dueno) = _ultimoRecibo();
        assertEq(uint256(p.concepto), uint256(concepto));
        assertEq(dueno, titular);
        assertEq(p.pagador, pagador);
        assertEq(p.cobrador, cobrador);
        assertEq(p.monto, monto);
        assertEq(p.comision, comision);
        assertEq(p.botella, botella);
    }

    // ---------- Compraventa ----------

    function test_BR005_LaCompraReparteEnElActo() public {
        _publicar(1, 100 ether);
        uint256 antesBodega = _saldo(bodega);
        uint256 antesAna = _saldo(ana);
        vm.prank(ana);
        pagos.payForPurchase(1, 100 ether);

        assertEq(vino.ownerOf(1), ana);
        assertEq(antesAna - _saldo(ana), 100 ether);
        assertEq(_saldo(bodega) - antesBodega, 98 ether);
        assertEq(pagos.pendienteDeRetiro(tesoreria) - inicial, 2 ether);
    }

    function test_BR004_LaCompraEmiteRecibo() public {
        _publicar(1, 100 ether);
        vm.prank(ana);
        pagos.payForPurchase(1, 100 ether);
        _assertRecibo(ReceiptNFT.Concepto.Compra, ana, ana, bodega, 100 ether, 2 ether, 1);
    }

    function test_LaPrimeraYLaUltimaPuedenValerDistinto() public {
        _publicar(1, 500 ether);
        _publicar(12, 100 ether);
        vm.startPrank(ana);
        pagos.payForPurchase(1, 500 ether);
        pagos.payForPurchase(12, 100 ether);
        assertEq(vino.balanceOf(ana), 2);
    }

    function test_ElPrecioSubeMientrasPaga() public {
        _publicar(1, 100 ether);
        _publicar(1, 150 ether);
        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.PrecioSuperaMaximo.selector, 150 ether, 100 ether));
        vm.prank(ana);
        pagos.payForPurchase(1, 100 ether);
    }

    function test_BR001_CompradorSinKYC() public {
        _publicar(1, 100 ether);
        vm.prank(kyc);
        vino.revocarWallet(ana);
        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.DestinatarioSinKYC.selector, ana));
        vm.prank(ana);
        pagos.payForPurchase(1, 100 ether);
    }

    function test_BR011_VendedorConKYCRevocadoNoVende() public {
        _publicar(1, 100 ether);
        vm.prank(kyc);
        vino.revocarWallet(bodega);
        uint256 antes = _saldo(ana);
        vm.expectRevert(abi.encodeWithSelector(VinToken.WalletSinKYC.selector, bodega));
        vm.prank(ana);
        pagos.payForPurchase(1, 100 ether);
        assertEq(_saldo(ana), antes);
    }

    function test_SinAprobarLaBotellaNoSeVende() public {
        vm.prank(bodega);
        pagos.publicar(1, 100 ether);
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721InsufficientApproval.selector, gateway, 1));
        vm.prank(ana);
        pagos.payForPurchase(1, 100 ether);
    }

    function test_SoloSeCompraLoPublicado() public {
        bytes memory noPublicada = abi.encodeWithSelector(PaymentGateway.NoPublicada.selector, 1);
        vm.expectRevert(noPublicada);
        vm.prank(ana);
        pagos.payForPurchase(1, 100 ether);

        _publicar(1, 100 ether);
        vm.prank(bodega);
        pagos.despublicar(1);
        vm.expectRevert(noPublicada);
        vm.prank(ana);
        pagos.payForPurchase(1, 100 ether);
    }

    function test_LaPublicacionViejaNoSirveSiLaMovioOtroOperador() public {
        _publicar(1, 100 ether);
        address otroOperador = makeAddr("otroOperador");
        bytes32 rol = vino.OPERADOR_ROLE();
        vm.prank(admin);
        vino.grantRole(rol, otroOperador);
        vm.prank(bodega);
        vino.approve(otroOperador, 1);
        vm.prank(otroOperador);
        vino.transferFrom(bodega, beto, 1);

        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.NoPublicada.selector, 1));
        vm.prank(ana);
        pagos.payForPurchase(1, 100 ether);
    }

    function test_PublicarExigeTitularYPrecio() public {
        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.NoEsElTitular.selector, ana));
        vm.prank(ana);
        pagos.publicar(1, 100 ether);
        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.NoEsElTitular.selector, ana));
        vm.prank(ana);
        pagos.despublicar(1);
        vm.expectRevert(PaymentGateway.MontoCero.selector);
        vm.prank(bodega);
        pagos.publicar(1, 0);
    }

    // ---------- Mercado Pago ----------

    function test_MP_LiquidaConElFondoYEntregaAlComprador() public {
        _fondear(1_000 ether);
        _publicar(1, 100 ether);
        uint256 antesBodega = _saldo(bodega);
        uint256 antesAna = _saldo(ana);
        vm.prank(relayer);
        uint256 reciboId = pagos.payForPurchaseFor(ana, 1, "orden-1", 100 ether);

        assertEq(vino.ownerOf(1), ana);
        assertEq(_saldo(ana), antesAna);
        assertEq(_saldo(bodega) - antesBodega, 98 ether);
        assertEq(pagos.fondoLiquidez(), 900 ether);
        assertEq(pagos.pendienteDeRetiro(tesoreria) - inicial, 2 ether);
        assertEq(pagos.settledOrders("orden-1"), reciboId);
        _assertRecibo(ReceiptNFT.Concepto.Compra, ana, gateway, bodega, 100 ether, 2 ether, 1);
    }

    function test_MP_UnaOrdenNoSeLiquidaDosVeces() public {
        _fondear(1_000 ether);
        _publicar(1, 100 ether);
        _publicar(2, 100 ether);
        vm.startPrank(relayer);
        pagos.payForPurchaseFor(ana, 1, "orden-1", 100 ether);
        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.OrdenYaLiquidada.selector, bytes32("orden-1")));
        pagos.payForPurchaseFor(ana, 2, "orden-1", 100 ether);
    }

    function test_MP_ElPrecioSubeYLaOrdenQuedaSinLiquidar() public {
        _fondear(1_000 ether);
        _publicar(1, 150 ether);
        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.PrecioSuperaMaximo.selector, 150 ether, 100 ether));
        vm.prank(relayer);
        pagos.payForPurchaseFor(ana, 1, "orden-1", 100 ether);
        assertEq(pagos.settledOrders("orden-1"), 0);
    }

    function test_MP_SinFondoSuficienteNoTocaPlataAjena() public {
        // hay VINPAY de la tesorería en el contrato, pero el fondo no alcanza
        _fondear(10 ether);
        _publicar(1, 20 ether);
        assertGt(_saldo(gateway), 20 ether);
        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.FondoInsuficiente.selector, 10 ether, 20 ether));
        vm.prank(relayer);
        pagos.payForPurchaseFor(ana, 1, "orden-1", 20 ether);
    }

    function test_MP_SoloElRelayerYSePuedeRevocar() public {
        bytes32 rol = pagos.RELAYER_ROLE();
        _esperarFaltaDeRol(admin, rol);
        vm.prank(admin);
        pagos.payForPurchaseFor(ana, 1, "orden-1", 100 ether);

        vm.prank(admin);
        pagos.revokeRole(rol, relayer);
        _esperarFaltaDeRol(relayer, rol);
        vm.prank(relayer);
        pagos.payForPurchaseFor(ana, 1, "orden-1", 100 ether);
    }

    function test_FondoSoloLoRetiraElAdminYHastaElFondo() public {
        _fondear(10 ether);
        _esperarFaltaDeRol(relayer, bytes32(0));
        vm.prank(relayer);
        pagos.retirarLiquidez(1);

        vm.startPrank(admin);
        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.FondoInsuficiente.selector, 10 ether, 11 ether));
        pagos.retirarLiquidez(11 ether);
        pagos.retirarLiquidez(10 ether);
        assertEq(pagos.fondoLiquidez(), 0);
        assertEq(_saldo(gateway), inicial);
    }

    // ---------- Tokenización ----------

    function test_BR004_TokenizacionCobraDosPorBotella() public view {
        assertEq(inicial, 24 ether);
        _assertRecibo(ReceiptNFT.Concepto.Tokenizacion, bodega, bodega, tesoreria, 24 ether, 0, 0);
    }

    function test_TokenizacionUnaSolaVezYConElLoteEmitido() public {
        vm.startPrank(bodega);
        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.TokenizacionYaPagada.selector, loteId));
        pagos.pagarTokenizacion(loteId);
        vm.stopPrank();

        uint256 sinEmitir = _registrar(12);
        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.LoteSinTokenizar.selector, sinEmitir));
        vm.prank(bodega);
        pagos.pagarTokenizacion(sinEmitir);
    }

    function test_SinPagarLaTokenizacionNoSeOpera() public {
        uint256 impago = _tokenizar(1);
        bytes memory error_ = abi.encodeWithSelector(PaymentGateway.TokenizacionImpaga.selector, impago);
        vm.startPrank(bodega);
        vm.expectRevert(error_);
        pagos.publicar(13, 1 ether);
        vm.expectRevert(error_);
        pagos.regalar(13, ana);
        vm.expectRevert(error_);
        pagos.pagarCustodia(13, 1);
        vm.expectRevert(error_);
        pagos.solicitarCanje(13);
    }

    // ---------- Custodia ----------

    function test_CustodiaReparteDiezYNoventa() public {
        _pagarCustodia(1, 3);
        assertEq(pagos.pendienteDeRetiro(cava), 27 ether);
        assertEq(pagos.pendienteDeRetiro(tesoreria) - inicial, 3 ether);
        assertEq(pagos.custodiaPagadaHasta(1), 1_800_000_000 + 90 days);
        _assertRecibo(ReceiptNFT.Concepto.Custodia, bodega, bodega, cava, 30 ether, 3 ether, 1);
    }

    function test_CustodiaCubrePrimeroLaDeuda() public {
        vm.warp(block.timestamp + 45 days);
        _pagarCustodia(1, 1);
        // pagó un mes, pero debía uno y medio: sigue atrasada
        assertLt(pagos.custodiaPagadaHasta(1), block.timestamp);
        _pagarCustodia(1, 1);
        assertGt(pagos.custodiaPagadaHasta(1), block.timestamp);
    }

    function test_CadaCavaFijaSuPrecioHastaElTope() public {
        vm.startPrank(cava);
        pagos.fijarPrecioCustodia(20 ether);
        assertEq(pagos.precioCustodia(cava), 20 ether);
        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.SuperaElTope.selector, 50 ether + 1, 50 ether));
        pagos.fijarPrecioCustodia(50 ether + 1);
        vm.stopPrank();
        _pagarCustodia(1, 1);
        assertEq(pagos.pendienteDeRetiro(cava), 18 ether);

        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.NoEsLaCava.selector, ana));
        vm.prank(ana);
        pagos.fijarPrecioCustodia(1 ether);
    }

    function test_CustodiaDeCeroMesesOBotellaInexistente() public {
        vm.startPrank(ana);
        vm.expectRevert(PaymentGateway.MontoCero.selector);
        pagos.pagarCustodia(1, 0);
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, 99));
        pagos.pagarCustodia(99, 1);
    }

    // ---------- Regalo ----------

    function test_RegaloCobraUnoYBorraLaPublicacion() public {
        _publicar(1, 100 ether);
        uint256 antes = _saldo(bodega);
        vm.prank(bodega);
        pagos.regalar(1, ana);

        assertEq(vino.ownerOf(1), ana);
        assertEq(antes - _saldo(bodega), 1 ether);
        assertEq(pagos.pendienteDeRetiro(tesoreria) - inicial, 1 ether);
        (address vendedor,) = pagos.publicaciones(1);
        assertEq(vendedor, address(0));
        _assertRecibo(ReceiptNFT.Concepto.Regalo, bodega, bodega, tesoreria, 1 ether, 0, 1);
    }

    function test_RegaloExigeTitularYDestinoConKYC() public {
        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.NoEsElTitular.selector, ana));
        vm.prank(ana);
        pagos.regalar(1, ana);
        address desconocido = makeAddr("desconocido");
        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.DestinatarioSinKYC.selector, desconocido));
        vm.prank(bodega);
        pagos.regalar(1, desconocido);
    }

    // ---------- Canje ----------

    function test_BR006_CanjeCompleto() public {
        _publicar(1, 100 ether);
        _pagarCustodia(1, 1);
        uint256 antes = pagos.pendienteDeRetiro(tesoreria);
        uint256 pagosAntes = pagos.totalPagos();
        _solicitarCanje(1);
        assertEq(vino.ownerOf(1), gateway);
        assertEq(pagos.totalPagos(), pagosAntes); // el cargo está en depósito, todavía no es un pago
        (address vendedor,) = pagos.publicaciones(1);
        assertEq(vendedor, address(0));

        vm.prank(cava);
        vino.aprobarCanje(1, "solicitud");
        vm.prank(bodega);
        pagos.completarCanje(1);

        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, 1));
        vino.ownerOf(1);
        assertEq(pagos.pendienteDeRetiro(tesoreria) - antes, 5 ether);
        _assertRecibo(ReceiptNFT.Concepto.Canje, bodega, bodega, tesoreria, 5 ether, 0, 1);

        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.NoEsElTitular.selector, bodega));
        vm.prank(bodega);
        pagos.completarCanje(1);
    }

    function test_CanjeRechazadoDevuelveBotellaYCargoSinRecibo() public {
        _pagarCustodia(1, 1);
        uint256 antes = _saldo(bodega);
        uint256 pagosAntes = pagos.totalPagos();
        _solicitarCanje(1);
        vm.prank(cava);
        pagos.cancelarCanje(1, "identidad");

        assertEq(vino.ownerOf(1), bodega);
        assertEq(_saldo(bodega), antes);
        assertEq(pagos.totalPagos(), pagosAntes);
    }

    function test_ElTitularCancelaSoloAntesDeLaAprobacion() public {
        _pagarCustodia(1, 1);
        _solicitarCanje(1);
        vm.prank(bodega);
        pagos.cancelarCanje(1, "");
        assertEq(vino.ownerOf(1), bodega);

        _solicitarCanje(1);
        vm.prank(cava);
        vino.aprobarCanje(1, "solicitud");
        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.CanjeYaAprobado.selector, 1));
        vm.prank(bodega);
        pagos.cancelarCanje(1, "");
    }

    function test_CanjeOtrosNoIntervienen() public {
        _pagarCustodia(1, 1);
        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.NoEsElTitular.selector, ana));
        vm.prank(ana);
        pagos.solicitarCanje(1);
        // sin solicitud, ni la cava puede cancelar
        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.NoEsLaCava.selector, cava));
        vm.prank(cava);
        pagos.cancelarCanje(1, "");

        _solicitarCanje(1);
        vm.startPrank(otraCava);
        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.NoEsLaCava.selector, otraCava));
        pagos.cancelarCanje(1, "");
        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.NoEsElTitular.selector, otraCava));
        pagos.completarCanje(1);
        vm.stopPrank();

        vm.expectRevert(abi.encodeWithSelector(VinToken.CanjeNoAprobado.selector, 1));
        vm.prank(bodega);
        pagos.completarCanje(1);
    }

    function test_CanjeExigeCustodiaAlDia() public {
        _pagarCustodia(1, 1);
        uint256 hasta = pagos.custodiaPagadaHasta(1);
        vm.warp(hasta + 1);
        vm.prank(bodega);
        vino.approve(gateway, 1);
        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.CustodiaImpaga.selector, 1, hasta));
        vm.prank(bodega);
        pagos.solicitarCanje(1);
    }

    function test_ConCustodiaImpagaSePuedeVender() public {
        vm.warp(block.timestamp + 60 days);
        _publicar(1, 100 ether);
        vm.prank(ana);
        pagos.payForPurchase(1, 100 ether);
        // la deuda viaja con la botella
        assertLt(pagos.custodiaPagadaHasta(1), block.timestamp);
    }

    function test_BR008_LoteConIncidenciaNoCompletaElCanje() public {
        _pagarCustodia(1, 1);
        _solicitarCanje(1);
        vm.startPrank(cava);
        vino.aprobarCanje(1, "solicitud");
        vino.registrarIncidencia(2, "temperatura");
        vm.stopPrank();
        vm.expectRevert(abi.encodeWithSelector(VinToken.LoteConIncidencia.selector, loteId));
        vm.prank(bodega);
        pagos.completarCanje(1);
    }

    function test_BR011_ConKYCRevocadoNoSeCompletaElCanje() public {
        _pagarCustodia(1, 1);
        _solicitarCanje(1);
        vm.prank(cava);
        vino.aprobarCanje(1, "solicitud");
        vm.prank(kyc);
        vino.revocarWallet(bodega);
        vm.expectRevert(abi.encodeWithSelector(PaymentGateway.DestinatarioSinKYC.selector, bodega));
        vm.prank(bodega);
        pagos.completarCanje(1);
    }

    // ---------- Retiros, topes y pausa ----------

    function test_RetiroPull() public {
        _pagarCustodia(1, 1);
        vm.prank(cava);
        pagos.retirar();
        assertEq(_saldo(cava), 9 ether);
        vm.expectRevert(PaymentGateway.MontoCero.selector);
        vm.prank(cava);
        pagos.retirar();
    }

    function testFuzz_BR010_ComisionConTope(uint256 bps) public {
        vm.prank(admin);
        if (bps > 1_000) {
            vm.expectRevert(abi.encodeWithSelector(PaymentGateway.SuperaElTope.selector, bps, 1_000));
        }
        pagos.fijarComisionVenta(bps);
        assertLe(pagos.comisionVenta(), 1_000);
    }

    function test_BR010_CadaCargoFijoTieneTope() public {
        uint256[5] memory topes = [uint256(0), 10 ether, 50 ether, 5 ether, 25 ether];
        vm.startPrank(admin);
        for (uint256 i; i < 5; i++) {
            ReceiptNFT.Concepto concepto = ReceiptNFT.Concepto(i);
            assertEq(pagos.topeDe(concepto), topes[i]);
            pagos.fijarCargo(concepto, topes[i]);
            assertEq(pagos.cargos(concepto), topes[i]);
            vm.expectRevert(abi.encodeWithSelector(PaymentGateway.SuperaElTope.selector, topes[i] + 1, topes[i]));
            pagos.fijarCargo(concepto, topes[i] + 1);
        }
    }

    function test_SoloElAdminConfigura() public {
        vm.startPrank(ana);
        _esperarFaltaDeRol(ana, bytes32(0));
        pagos.fijarComisionVenta(1);
        _esperarFaltaDeRol(ana, bytes32(0));
        pagos.fijarCargo(ReceiptNFT.Concepto.Regalo, 1);
        _esperarFaltaDeRol(ana, bytes32(0));
        pagos.fijarTesoreria(ana);
        _esperarFaltaDeRol(ana, bytes32(0));
        pagos.pausar();
        _esperarFaltaDeRol(ana, bytes32(0));
        pagos.reanudar();
    }

    function test_CambiarTesoreriaNoTocaLoYaCobrado() public {
        vm.startPrank(admin);
        vm.expectRevert(PaymentGateway.DireccionCero.selector);
        pagos.fijarTesoreria(address(0));
        pagos.fijarTesoreria(beto);
        vm.stopPrank();
        vm.prank(bodega);
        vino.approve(gateway, 1);
        vm.prank(bodega);
        pagos.regalar(1, ana);
        assertEq(pagos.pendienteDeRetiro(tesoreria), inicial);
        assertEq(pagos.pendienteDeRetiro(beto), 1 ether);
    }

    function test_BR009_LaPausaFrenaLosPagos() public {
        _publicar(1, 100 ether);
        vm.prank(admin);
        pagos.pausar();
        bytes4 pausado = Pausable.EnforcedPause.selector;

        vm.startPrank(bodega);
        vm.expectRevert(pausado);
        pagos.publicar(2, 1);
        vm.expectRevert(pausado);
        pagos.payForPurchase(1, 100 ether);
        vm.expectRevert(pausado);
        pagos.pagarTokenizacion(loteId);
        vm.expectRevert(pausado);
        pagos.pagarCustodia(1, 1);
        vm.expectRevert(pausado);
        pagos.regalar(1, ana);
        vm.expectRevert(pausado);
        pagos.solicitarCanje(1);
        vm.expectRevert(pausado);
        pagos.completarCanje(1);
        vm.expectRevert(pausado);
        pagos.cancelarCanje(1, "");
        vm.expectRevert(pausado);
        pagos.depositarLiquidez(1);
        vm.stopPrank();
        vm.expectRevert(pausado);
        vm.prank(relayer);
        pagos.payForPurchaseFor(ana, 1, "orden-1", 100 ether);
        vm.expectRevert(pausado);
        vm.prank(tesoreria);
        pagos.retirar();

        vm.prank(admin);
        pagos.reanudar();
        vm.prank(ana);
        pagos.payForPurchase(1, 100 ether);
    }

    // ---------- Fuzz ----------

    function testFuzz_BR005_LoQueEntraEsIgualALoQueSeReparte(uint256 precio, uint256 bps) public {
        precio = bound(precio, 1, 50_000 ether);
        bps = bound(bps, 0, 1_000);
        vm.prank(admin);
        pagos.fijarComisionVenta(bps);
        _publicar(1, precio);
        uint256 antesBodega = _saldo(bodega);
        uint256 antesAna = _saldo(ana);
        vm.prank(ana);
        pagos.payForPurchase(1, precio);

        uint256 neto = _saldo(bodega) - antesBodega;
        uint256 comision = pagos.pendienteDeRetiro(tesoreria) - inicial;
        assertEq(antesAna - _saldo(ana), precio);
        assertEq(neto + comision, precio);
        assertLe(comision, precio / 10);
    }

    function testFuzz_CustodiaReparteTodo(uint256 precio, uint16 meses) public {
        precio = bound(precio, 1, 50 ether);
        meses = uint16(bound(meses, 1, 900));
        vm.prank(cava);
        pagos.fijarPrecioCustodia(precio);
        _pagarCustodia(1, meses);
        uint256 plataforma = pagos.pendienteDeRetiro(tesoreria) - inicial;
        assertEq(pagos.pendienteDeRetiro(cava) + plataforma, precio * meses);
        assertEq(plataforma, precio * meses / 10);
    }
}

/// @dev Moneda tramposa: al moverse, intenta volver a entrar al gateway
contract MonedaMaliciosa is ERC20 {
    address objetivo;
    bytes llamada;

    constructor() ERC20("Mala", "MALA") {
        _mint(msg.sender, 1_000_000 ether);
    }

    function armar(address objetivo_, bytes calldata llamada_) external {
        (objetivo, llamada) = (objetivo_, llamada_);
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (objetivo == address(0)) return;
        (bool ok, bytes memory error_) = objetivo.call(llamada);
        if (!ok) {
            assembly ("memory-safe") {
                revert(add(error_, 32), mload(error_))
            }
        }
    }
}

contract ReentradaTest is GatewayBase {
    function _crearMoneda() internal override returns (IERC20) {
        return new MonedaMaliciosa();
    }

    function test_NingunaFuncionAceptaReentrada() public {
        MonedaMaliciosa mala = MonedaMaliciosa(address(vinpay));
        _loteHabilitado();
        vm.startPrank(admin);
        pagos.grantRole(pagos.RELAYER_ROLE(), address(mala));
        pagos.grantRole(pagos.DEFAULT_ADMIN_ROLE(), address(mala));
        vm.stopPrank();

        bytes[] memory llamadas = new bytes[](11);
        llamadas[0] = abi.encodeCall(pagos.payForPurchase, (1, 1));
        llamadas[1] = abi.encodeCall(pagos.payForPurchaseFor, (ana, 1, "x", 1));
        llamadas[2] = abi.encodeCall(pagos.pagarTokenizacion, (1));
        llamadas[3] = abi.encodeCall(pagos.pagarCustodia, (1, 1));
        llamadas[4] = abi.encodeCall(pagos.regalar, (1, ana));
        llamadas[5] = abi.encodeCall(pagos.solicitarCanje, (1));
        llamadas[6] = abi.encodeCall(pagos.completarCanje, (1));
        llamadas[7] = abi.encodeCall(pagos.cancelarCanje, (1, ""));
        llamadas[8] = abi.encodeCall(pagos.retirar, ());
        llamadas[9] = abi.encodeCall(pagos.retirarLiquidez, (0));
        llamadas[10] = abi.encodeCall(pagos.depositarLiquidez, (0));
        for (uint256 i; i < llamadas.length; i++) {
            mala.armar(gateway, llamadas[i]);
            vm.expectRevert(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
            vm.prank(tesoreria);
            pagos.retirar();
        }
    }
}

/// @dev Hace pagos al azar y anota aparte cuánto entró y cuánto cobró cada vendedor
contract PagosAlAzar is GatewayBase {
    uint256 public cobrado; // suma de los montos de todos los pagos
    uint256 public paraVendedores;
    uint256 public cantidadDePagos;
    uint256 public enDeposito; // cargos de canjes sin resolver
    uint256 ordenes;

    function setUp() public override {}

    constructor() {
        GatewayBase.setUp();
        for (uint256 i; i < 2; i++) {
            _loteHabilitado();
            _anotar(24 ether);
        }
        _fondear(20_000 ether);
    }

    function contratos() external view returns (PaymentGateway, ReceiptNFT, IERC20, address, address) {
        return (pagos, recibos, vinpay, tesoreria, cava);
    }

    function comprar(uint256 semilla, uint256 precio, bool enPesos) external {
        (bool libre, uint256 id) = _elegir(semilla);
        if (!libre) return;
        precio = bound(precio, 1, 100 ether);
        address vendedor = vino.ownerOf(id);
        address comprador = vendedor == ana ? beto : ana;
        _publicar(id, precio);
        uint256 antes = _saldo(vendedor);
        if (enPesos) {
            if (pagos.fondoLiquidez() < precio) return;
            vm.prank(relayer);
            pagos.payForPurchaseFor(comprador, id, bytes32(++ordenes), precio);
        } else {
            vm.prank(comprador);
            pagos.payForPurchase(id, precio);
        }
        paraVendedores += _saldo(vendedor) - antes;
        _anotar(precio);
    }

    function regalar(uint256 semilla) external {
        (bool libre, uint256 id) = _elegir(semilla);
        if (!libre) return;
        address titular = vino.ownerOf(id);
        vm.startPrank(titular);
        vino.approve(gateway, id);
        pagos.regalar(id, titular == ana ? beto : ana);
        vm.stopPrank();
        _anotar(1 ether);
    }

    function pagarCustodia(uint256 semilla, uint16 meses) external {
        (bool libre, uint256 id) = _elegir(semilla);
        if (!libre) return;
        meses = uint16(bound(meses, 1, 3));
        _pagarCustodia(id, meses);
        _anotar(10 ether * uint256(meses));
    }

    function solicitarCanje(uint256 semilla) external {
        (bool libre, uint256 id) = _elegir(semilla);
        if (!libre || pagos.custodiaPagadaHasta(id) < block.timestamp) return;
        _solicitarCanje(id);
        enDeposito += 5 ether;
    }

    function resolverCanje(uint256 semilla, bool aprobar) external {
        uint256 id = bound(semilla, 1, vino.totalEmitidas());
        (address titular,) = pagos.solicitudes(id);
        if (titular == address(0)) return;
        enDeposito -= 5 ether;
        vm.prank(cava);
        if (!aprobar) return pagos.cancelarCanje(id, "no");
        vino.aprobarCanje(id, "si");
        vm.prank(titular);
        pagos.completarCanje(id);
        _anotar(5 ether);
    }

    function retirar(bool esCava) external {
        address cuenta = esCava ? cava : tesoreria;
        if (pagos.pendienteDeRetiro(cuenta) == 0) return;
        vm.prank(cuenta);
        pagos.retirar();
    }

    function _anotar(uint256 monto) internal {
        cobrado += monto;
        cantidadDePagos++;
    }

    /// @dev Libre = no se retiró y no está esperando un canje
    function _elegir(uint256 semilla) internal view returns (bool libre, uint256 id) {
        id = bound(semilla, 1, vino.totalEmitidas());
        try vino.ownerOf(id) returns (address titular) {
            libre = titular != gateway;
        } catch {}
    }
}

contract PaymentGatewayInvariantes is VinTokenBase {
    PagosAlAzar azar;
    PaymentGateway pagos;
    ReceiptNFT recibos;
    IERC20 vinpay;
    address tesoreria;

    function setUp() public override {
        azar = new PagosAlAzar();
        (pagos, recibos, vinpay, tesoreria, cava) = azar.contratos();
        bytes4[] memory f = new bytes4[](6);
        f[0] = PagosAlAzar.comprar.selector;
        f[1] = PagosAlAzar.regalar.selector;
        f[2] = PagosAlAzar.pagarCustodia.selector;
        f[3] = PagosAlAzar.solicitarCanje.selector;
        f[4] = PagosAlAzar.resolverCanje.selector;
        f[5] = PagosAlAzar.retirar.selector;
        targetContract(address(azar));
        targetSelector(FuzzSelector(address(azar), f));
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 64
    /// forge-config: default.invariant.fail-on-revert = true
    function invariant_LasCuentasCierran() public view {
        uint256 pendientes = pagos.pendienteDeRetiro(tesoreria) + pagos.pendienteDeRetiro(cava);
        uint256 retirado = vinpay.balanceOf(tesoreria) + vinpay.balanceOf(cava);

        // lo que entra es igual a lo que se reparte
        assertEq(azar.cobrado(), azar.paraVendedores() + pendientes + retirado);
        // el contrato tiene exactamente lo que debe: retiros, fondo y cargos en depósito
        assertEq(vinpay.balanceOf(address(pagos)), pendientes + pagos.fondoLiquidez() + azar.enDeposito());
        // BR-004: tantos recibos como pagos
        assertEq(recibos.totalRecibos(), azar.cantidadDePagos());
        assertEq(pagos.totalPagos(), azar.cantidadDePagos());
    }
}
