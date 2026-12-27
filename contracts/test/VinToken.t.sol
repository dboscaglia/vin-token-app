// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IAccessControl} from "@openzeppelin/contracts/access/IAccessControl.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IERC721Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {VinToken} from "../src/VinToken.sol";

abstract contract VinTokenBase is Test {
    VinToken vino;
    address admin = makeAddr("admin");
    address bodega = makeAddr("bodega");
    address verificador = makeAddr("verificador");
    address cava = makeAddr("cava");
    address otraCava = makeAddr("otraCava");
    address kyc = makeAddr("kyc");
    address gateway = makeAddr("gateway");
    address ana = makeAddr("ana");
    address beto = makeAddr("beto");

    function setUp() public virtual {
        vm.startPrank(admin);
        vino = new VinToken();
        vino.grantRole(vino.BODEGA_ROLE(), bodega);
        vino.grantRole(vino.VERIFICADOR_ROLE(), verificador);
        vino.grantRole(vino.CAVA_ROLE(), cava);
        vino.grantRole(vino.CAVA_ROLE(), otraCava);
        vino.grantRole(vino.KYC_ROLE(), kyc);
        vino.grantRole(vino.OPERADOR_ROLE(), gateway);
        vm.stopPrank();

        vm.startPrank(kyc);
        vino.aprobarWallet(bodega);
        vino.aprobarWallet(ana);
        vm.stopPrank();
    }

    function _datos(uint16 cantidad) internal view returns (VinToken.DatosLote memory) {
        return VinToken.DatosLote({
            vino: "Gran Reserva",
            varietal: "Malbec",
            cosecha: 2020,
            cantidad: cantidad,
            cava: cava,
            hashCertificado: "certificado",
            uri: "ipfs://lote/"
        });
    }

    function _registrar(uint16 cantidad) internal returns (uint256) {
        vm.prank(bodega);
        return vino.registrarLote(_datos(cantidad));
    }

    function _loteListo(uint16 cantidad) internal returns (uint256 loteId) {
        loteId = _registrar(cantidad);
        vm.prank(verificador);
        vino.verificarLote(loteId, "verificacion");
        vm.prank(cava);
        vino.confirmarCustodia(loteId, "custodia");
    }

    function _tokenizar(uint16 cantidad) internal returns (uint256 loteId) {
        loteId = _loteListo(cantidad);
        vm.prank(admin);
        vino.tokenizarLote(loteId);
    }

    /// @dev Como en una venta real: el dueño aprueba esa botella y el gateway la mueve
    function _mover(address desde, address hacia, uint256 tokenId) internal {
        vm.prank(desde);
        vino.approve(gateway, tokenId);
        vm.prank(gateway);
        vino.transferFrom(desde, hacia, tokenId);
    }

    function _vivas(uint256 loteId) internal view returns (uint256) {
        return vino.lote(loteId).botellasVivas;
    }
}

contract VinTokenTest is VinTokenBase {
    function _esperarFaltaDeRol(address cuenta, bytes32 rol) internal {
        vm.expectRevert(abi.encodeWithSelector(IAccessControl.AccessControlUnauthorizedAccount.selector, cuenta, rol));
    }

    function _aprobarParaCanje(uint256 tokenId) internal {
        vm.prank(vino.ownerOf(tokenId));
        vino.approve(gateway, tokenId);
        vm.prank(cava);
        vino.aprobarCanje(tokenId, "solicitud");
    }

    // ---------- KYC ----------

    function test_BR001_SinKYCNoSeRecibe() public {
        _tokenizar(1);
        vm.prank(bodega);
        vino.approve(gateway, 1);
        vm.expectRevert(abi.encodeWithSelector(VinToken.WalletSinKYC.selector, beto));
        vm.prank(gateway);
        vino.transferFrom(bodega, beto, 1);
    }

    function test_BR001_ElOperadorPuedeTenerBotellasEnEscrow() public {
        _tokenizar(1);
        _mover(bodega, gateway, 1);
        assertEq(vino.ownerOf(1), gateway);
    }

    function test_BR001_BodegaSinKYCNoRecibeSusBotellas() public {
        uint256 loteId = _loteListo(1);
        vm.prank(kyc);
        vino.revocarWallet(bodega);
        vm.expectRevert(abi.encodeWithSelector(VinToken.WalletSinKYC.selector, bodega));
        vm.prank(admin);
        vino.tokenizarLote(loteId);
    }

    function test_BR011_RevocarBloqueaPeroNoQuitaLaPropiedad() public {
        _tokenizar(1);
        _mover(bodega, ana, 1);
        _aprobarParaCanje(1);
        vm.prank(kyc);
        vino.revocarWallet(ana);

        assertEq(vino.ownerOf(1), ana);
        bytes memory sinKyc = abi.encodeWithSelector(VinToken.WalletSinKYC.selector, ana);
        vm.startPrank(gateway);
        vm.expectRevert(sinKyc);
        vino.transferFrom(ana, bodega, 1);
        vm.expectRevert(sinKyc);
        vino.canjear(1);
        vm.stopPrank();

        // al regularizar, vuelve a poder
        vm.prank(kyc);
        vino.aprobarWallet(ana);
        vm.prank(gateway);
        vino.transferFrom(ana, bodega, 1);
        assertEq(vino.ownerOf(1), bodega);
    }

    // ---------- Tokenización ----------

    function test_BR002_SinVerificacionNoSeTokeniza() public {
        uint256 loteId = _registrar(12);
        vm.prank(cava);
        vino.confirmarCustodia(loteId, "custodia");
        vm.expectRevert(abi.encodeWithSelector(VinToken.FaltaVerificacion.selector, loteId));
        vm.prank(admin);
        vino.tokenizarLote(loteId);
    }

    function test_BR002_SinCustodiaNoSeTokeniza() public {
        uint256 loteId = _registrar(12);
        vm.prank(verificador);
        vino.verificarLote(loteId, "verificacion");
        vm.expectRevert(abi.encodeWithSelector(VinToken.FaltaCustodia.selector, loteId));
        vm.prank(admin);
        vino.tokenizarLote(loteId);
    }

    function test_BR002_CadaPasoTieneSuRol() public {
        bytes32 rolBodega = vino.BODEGA_ROLE();
        bytes32 rolVerificador = vino.VERIFICADOR_ROLE();
        bytes32 rolCava = vino.CAVA_ROLE();
        uint256 loteId = _registrar(12);

        vm.startPrank(admin);
        _esperarFaltaDeRol(admin, rolBodega);
        vino.registrarLote(_datos(12));
        _esperarFaltaDeRol(admin, rolVerificador);
        vino.verificarLote(loteId, "x");
        _esperarFaltaDeRol(admin, rolCava);
        vino.confirmarCustodia(loteId, "x");
        vm.stopPrank();

        _esperarFaltaDeRol(bodega, bytes32(0));
        vm.prank(bodega);
        vino.tokenizarLote(loteId);
    }

    function test_BR002_SoloLaCavaDelLoteConfirmaCustodia() public {
        uint256 loteId = _registrar(12);
        vm.expectRevert(abi.encodeWithSelector(VinToken.NoEsLaCava.selector, otraCava));
        vm.prank(otraCava);
        vino.confirmarCustodia(loteId, "custodia");
    }

    function test_BR002_LosHashesNoPuedenSerVaciosNiReemplazarse() public {
        uint256 loteId = _loteListo(12);
        VinToken.DatosLote memory datos = _datos(12);
        datos.hashCertificado = 0;

        vm.expectRevert(VinToken.HashVacio.selector);
        vm.prank(bodega);
        vino.registrarLote(datos);

        vm.startPrank(verificador);
        vm.expectRevert(VinToken.HashVacio.selector);
        vino.verificarLote(loteId, 0);
        vm.expectRevert(abi.encodeWithSelector(VinToken.YaRegistrado.selector, loteId));
        vino.verificarLote(loteId, "otro");
        vm.stopPrank();

        vm.expectRevert(abi.encodeWithSelector(VinToken.YaRegistrado.selector, loteId));
        vm.prank(cava);
        vino.confirmarCustodia(loteId, "otro");
    }

    function test_BR002_LoteInexistente() public {
        vm.expectRevert(abi.encodeWithSelector(VinToken.LoteInexistente.selector, 99));
        vm.prank(verificador);
        vino.verificarLote(99, "x");
    }

    function test_BR003_UnLoteSeTokenizaUnaSolaVez() public {
        uint256 loteId = _tokenizar(12);
        vm.expectRevert(abi.encodeWithSelector(VinToken.LoteYaTokenizado.selector, loteId));
        vm.prank(admin);
        vino.tokenizarLote(loteId);
        assertEq(vino.totalEmitidas(), 12);
    }

    function test_BR003_CantidadFueraDeRango() public {
        vm.startPrank(bodega);
        vm.expectRevert(abi.encodeWithSelector(VinToken.CantidadInvalida.selector, 0));
        vino.registrarLote(_datos(0));
        vm.expectRevert(abi.encodeWithSelector(VinToken.CantidadInvalida.selector, 101));
        vino.registrarLote(_datos(101));
    }

    function testFuzz_BR003_SeEmitenExactamenteLasVerificadas(uint16 cantidad) public {
        cantidad = uint16(bound(cantidad, 1, vino.MAX_BOTELLAS_POR_LOTE()));
        uint256 loteId = _tokenizar(cantidad);
        assertEq(vino.balanceOf(bodega), cantidad);
        assertEq(_vivas(loteId), cantidad);
        assertEq(vino.totalEmitidas(), cantidad);
    }

    function test_BR014_CadaTokenEsUnaBotellaEnteraYNumerada() public {
        _tokenizar(3);
        uint256 segundo = _tokenizar(12);

        // el segundo lote sigue la numeración de tokens, pero su serie vuelve a empezar en 1
        for (uint256 i; i < 12; i++) {
            (address enCava, uint64 loteId, uint16 serie) = vino.botellas(4 + i);
            assertEq(enCava, cava);
            assertEq(loteId, segundo);
            assertEq(serie, i + 1);
            assertEq(vino.ownerOf(4 + i), bodega);
        }
        assertEq(vino.tokenURI(4), "ipfs://lote/1.json");
        assertEq(vino.tokenURI(15), "ipfs://lote/12.json");
    }

    // ---------- Canje ----------

    function test_BR006_ElCanjeQuemaElToken() public {
        uint256 loteId = _tokenizar(12);
        _mover(bodega, ana, 2);
        _aprobarParaCanje(2);

        vm.expectEmit();
        emit VinToken.BotellaCanjeada(2, loteId, ana, "solicitud");
        vm.prank(gateway);
        vino.canjear(2);

        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, 2));
        vino.ownerOf(2);
        assertEq(_vivas(loteId), 11);
    }

    function test_BR006_SinAprobacionDeLaCavaNoHayCanje() public {
        _tokenizar(1);
        vm.prank(bodega);
        vino.approve(gateway, 1);
        vm.expectRevert(abi.encodeWithSelector(VinToken.CanjeNoAprobado.selector, 1));
        vm.prank(gateway);
        vino.canjear(1);
    }

    function test_BR006_ElOperadorNoQuemaSinPermisoDelTitular() public {
        _tokenizar(1);
        vm.prank(cava);
        vino.aprobarCanje(1, "solicitud");
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721InsufficientApproval.selector, gateway, 1));
        vm.prank(gateway);
        vino.canjear(1);
    }

    function test_BR006_SoloElOperadorEjecutaElCanje() public {
        _tokenizar(1);
        _aprobarParaCanje(1);
        _esperarFaltaDeRol(bodega, vino.OPERADOR_ROLE());
        vm.prank(bodega);
        vino.canjear(1);
    }

    function test_BR006_SiCambiaDeDuenoLaCavaApruebaDeNuevo() public {
        _tokenizar(1);
        vm.prank(cava);
        vino.aprobarCanje(1, "solicitud");
        _mover(bodega, ana, 1);
        assertEq(vino.canjeAprobado(1), 0);
    }

    function test_BR007_NoSeCanjeaDosVeces() public {
        _tokenizar(1);
        _aprobarParaCanje(1);
        vm.startPrank(gateway);
        vino.canjear(1);
        vm.expectRevert(abi.encodeWithSelector(VinToken.CanjeNoAprobado.selector, 1));
        vino.canjear(1);
        vm.stopPrank();

        // la cava tampoco puede volver a aprobar una botella ya entregada
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, 1));
        vm.prank(cava);
        vino.aprobarCanje(1, "otra");
    }

    // ---------- Custodia ----------

    function test_BR008_UnaIncidenciaBloqueaElCanjeDeTodoElLote() public {
        uint256 loteId = _tokenizar(12);
        _aprobarParaCanje(2);
        vm.prank(cava);
        vino.registrarIncidencia(1, "temperatura");

        vm.expectRevert(abi.encodeWithSelector(VinToken.LoteConIncidencia.selector, loteId));
        vm.prank(gateway);
        vino.canjear(2);

        vm.prank(cava);
        vino.resolverIncidencia(loteId, "revisado");
        vm.prank(gateway);
        vino.canjear(2);
        assertEq(_vivas(loteId), 11);
    }

    function test_BR008_NoAfectaAOtroLote() public {
        _tokenizar(1);
        uint256 segundo = _tokenizar(1);
        vm.prank(cava);
        vino.registrarIncidencia(1, "temperatura");
        _aprobarParaCanje(2);
        vm.prank(gateway);
        vino.canjear(2);
        assertEq(_vivas(segundo), 0);
    }

    function test_BR008_ConDosCavasHayQueResolverLasDos() public {
        uint256 loteId = _tokenizar(3);
        vm.startPrank(cava);
        vino.traspasarBotella(1, otraCava, "acta");
        vino.registrarIncidencia(2, "temperatura");
        vm.expectRevert(abi.encodeWithSelector(VinToken.IncidenciaYaAbierta.selector, loteId));
        vino.registrarIncidencia(3, "humedad");
        vm.stopPrank();
        vm.prank(otraCava);
        vino.registrarIncidencia(1, "humedad");
        _aprobarParaCanje(3);

        vm.prank(cava);
        vino.resolverIncidencia(loteId, "ok");
        vm.expectRevert(abi.encodeWithSelector(VinToken.LoteConIncidencia.selector, loteId));
        vm.prank(gateway);
        vino.canjear(3);

        vm.prank(otraCava);
        vino.resolverIncidencia(loteId, "ok");
        vm.prank(gateway);
        vino.canjear(3);
    }

    function test_BR012_SoloLaCavaRegistraIncidencias() public {
        uint256 loteId = _tokenizar(1);
        _esperarFaltaDeRol(admin, vino.CAVA_ROLE());
        vm.prank(admin);
        vino.registrarIncidencia(1, "x");

        // otra cava certificada tampoco, si la botella no está ahí
        vm.startPrank(otraCava);
        vm.expectRevert(abi.encodeWithSelector(VinToken.NoEsLaCava.selector, otraCava));
        vino.registrarIncidencia(1, "x");
        vm.expectRevert(abi.encodeWithSelector(VinToken.SinIncidencia.selector, loteId));
        vino.resolverIncidencia(loteId, "x");
        vm.stopPrank();
    }

    function test_TraspasoEntreCavasNoSacaLaBotellaDelMercado() public {
        uint256 loteId = _tokenizar(2);
        _aprobarParaCanje(1);

        vm.expectEmit();
        emit VinToken.BotellaTraspasada(1, cava, otraCava, "acta");
        vm.prank(cava);
        vino.traspasarBotella(1, otraCava, "acta");

        (address enCava,,) = vino.botellas(1);
        assertEq(enCava, otraCava);
        assertEq(vino.ownerOf(1), bodega);
        assertEq(_vivas(loteId), 2);
        assertEq(vino.canjeAprobado(1), 0);
    }

    function test_TraspasoSoloACavaCertificadaYDesdeLaActual() public {
        _tokenizar(1);
        vm.expectRevert(abi.encodeWithSelector(VinToken.CavaInvalida.selector, beto));
        vm.prank(cava);
        vino.traspasarBotella(1, beto, "acta");
        vm.expectRevert(abi.encodeWithSelector(VinToken.NoEsLaCava.selector, otraCava));
        vm.prank(otraCava);
        vino.traspasarBotella(1, otraCava, "acta");
    }

    // ---------- Pausa y transferencias directas ----------

    function test_BR009_LaPausaFrenaEmisionTransferenciaYCanje() public {
        _tokenizar(1);
        _aprobarParaCanje(1);
        uint256 listo = _loteListo(1);
        vm.prank(admin);
        vino.pausar();

        bytes4 pausado = Pausable.EnforcedPause.selector;
        vm.expectRevert(pausado);
        vm.prank(admin);
        vino.tokenizarLote(listo);
        vm.startPrank(gateway);
        vm.expectRevert(pausado);
        vino.transferFrom(bodega, ana, 1);
        vm.expectRevert(pausado);
        vino.canjear(1);
        vm.stopPrank();

        // el historial sigue ahí, y al reanudar todo funciona
        assertEq(vino.ownerOf(1), bodega);
        vm.prank(admin);
        vino.reanudar();
        vm.prank(gateway);
        vino.canjear(1);
    }

    function test_BR009_SoloElAdminPausa() public {
        _esperarFaltaDeRol(ana, bytes32(0));
        vm.prank(ana);
        vino.pausar();
    }

    function test_BR005_NoHayTransferenciasDirectas() public {
        _tokenizar(1);
        bytes memory directa = abi.encodeWithSelector(VinToken.TransferenciaDirecta.selector, bodega);
        vm.startPrank(bodega);
        vm.expectRevert(directa);
        vino.transferFrom(bodega, ana, 1);
        vm.expectRevert(directa);
        vino.safeTransferFrom(bodega, ana, 1);

        // aprobar a un tercero sin rol tampoco sirve
        vino.approve(ana, 1);
        vm.stopPrank();
        vm.expectRevert(abi.encodeWithSelector(VinToken.TransferenciaDirecta.selector, ana));
        vm.prank(ana);
        vino.transferFrom(bodega, ana, 1);
    }

    function test_ElOperadorNoMueveSinPermisoDelTitular() public {
        _tokenizar(1);
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721InsufficientApproval.selector, gateway, 1));
        vm.prank(gateway);
        vino.transferFrom(bodega, ana, 1);
    }

    function test_SoloElAdminCambiaLaURI() public {
        uint256 loteId = _tokenizar(1);
        vm.prank(admin);
        vino.cambiarURI(loteId, "ipfs://v2/");
        assertEq(vino.tokenURI(1), "ipfs://v2/1.json");
        _esperarFaltaDeRol(bodega, bytes32(0));
        vm.prank(bodega);
        vino.cambiarURI(loteId, "x");
    }

    function test_SoloElRolKYCApruebaWallets() public {
        bytes32 rol = vino.KYC_ROLE();
        vm.startPrank(beto);
        _esperarFaltaDeRol(beto, rol);
        vino.aprobarWallet(beto);
        _esperarFaltaDeRol(beto, rol);
        vino.revocarWallet(ana);
    }

    function test_InterfacesQueDeclara() public view {
        assertTrue(vino.supportsInterface(type(IERC721).interfaceId));
        assertTrue(vino.supportsInterface(type(IAccessControl).interfaceId));
    }

    function test_Gas_TokenizarDoceYCien() public {
        uint256 doce = _loteListo(12);
        uint256 cien = _loteListo(100);
        vm.startPrank(admin);
        vino.tokenizarLote(doce);
        uint256 gasDoce = vm.lastFrameGas().gasTotalUsed;
        vino.tokenizarLote(cien);
        uint256 gasCien = vm.lastFrameGas().gasTotalUsed;
        emit log_named_uint("gas de tokenizar 12", gasDoce);
        emit log_named_uint("gas de tokenizar 100", gasCien);
        // 16.777.216 es el maximo de gas por transaccion en Ethereum (EIP-7825)
        assertLt(gasCien, 16_777_216);
    }
}

/// @dev Hace acciones al azar sobre VinToken y lleva su propia cuenta de lo que debería pasar
contract AccionesAlAzar is VinTokenBase {
    mapping(uint256 loteId => uint256) public quemadas;

    function setUp() public override {}

    constructor() {
        VinTokenBase.setUp();
    }

    function contrato() external view returns (VinToken) {
        return vino;
    }

    function tokenizar(uint16 cantidad) external {
        if (vino.totalLotes() < 5) _tokenizar(uint16(bound(cantidad, 1, 12)));
    }

    function vender(uint256 tokenId) external {
        (bool viva, uint256 id) = _elegir(tokenId);
        if (!viva) return;
        address titular = vino.ownerOf(id);
        _mover(titular, titular == bodega ? ana : bodega, id);
    }

    function traspasar(uint256 tokenId) external {
        (bool viva, uint256 id) = _elegir(tokenId);
        if (!viva) return;
        (address actual,,) = vino.botellas(id);
        vm.prank(actual);
        vino.traspasarBotella(id, actual == cava ? otraCava : cava, "acta");
    }

    function canjear(uint256 tokenId) external {
        (bool viva, uint256 id) = _elegir(tokenId);
        if (!viva) return;
        (address actual, uint64 loteId,) = vino.botellas(id);
        vm.prank(vino.ownerOf(id));
        vino.approve(gateway, id);
        vm.prank(actual);
        vino.aprobarCanje(id, "solicitud");
        vm.prank(gateway);
        vino.canjear(id);
        quemadas[loteId]++;
    }

    function _elegir(uint256 semilla) internal view returns (bool viva, uint256 id) {
        if (vino.totalEmitidas() == 0) return (false, 0);
        id = bound(semilla, 1, vino.totalEmitidas());
        viva = existe(id);
    }

    function existe(uint256 id) public view returns (bool) {
        try vino.ownerOf(id) returns (address) {
            return true;
        } catch {
            return false;
        }
    }
}

contract VinTokenInvariantes is Test {
    AccionesAlAzar acciones;
    VinToken vino;

    function setUp() public {
        acciones = new AccionesAlAzar();
        vino = acciones.contrato();
        bytes4[] memory funciones = new bytes4[](4);
        funciones[0] = AccionesAlAzar.tokenizar.selector;
        funciones[1] = AccionesAlAzar.vender.selector;
        funciones[2] = AccionesAlAzar.traspasar.selector;
        funciones[3] = AccionesAlAzar.canjear.selector;
        targetContract(address(acciones));
        targetSelector(FuzzSelector(address(acciones), funciones));
    }

    /// forge-config: default.invariant.runs = 64
    /// forge-config: default.invariant.depth = 64
    /// forge-config: default.invariant.fail-on-revert = true
    function invariant_BR003_VivasEsEmitidasMenosQuemadas() public view {
        uint256[] memory contadas = new uint256[](vino.totalLotes() + 1);
        for (uint256 id = 1; id <= vino.totalEmitidas(); id++) {
            (, uint64 loteId,) = vino.botellas(id);
            if (acciones.existe(id)) contadas[loteId]++;
        }

        uint256 verificadas;
        for (uint256 loteId = 1; loteId <= vino.totalLotes(); loteId++) {
            VinToken.Lote memory l = vino.lote(loteId);
            verificadas += l.datos.cantidad;
            assertEq(l.botellasVivas, l.datos.cantidad - acciones.quemadas(loteId));
            assertEq(l.botellasVivas, contadas[loteId]);
        }
        assertEq(vino.totalEmitidas(), verificadas);
    }
}
