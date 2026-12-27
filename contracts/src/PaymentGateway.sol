// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ReceiptNFT} from "./ReceiptNFT.sol";
import {VinToken} from "./VinToken.sol";

/// @title PaymentGateway: cobra en VINPAY, reparte y emite un recibo por cada pago
/// @dev Necesita OPERADOR_ROLE en VinToken y EMISOR_ROLE en ReceiptNFT
contract PaymentGateway is AccessControl, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct Publicacion {
        address vendedor;
        uint256 precio;
    }

    struct SolicitudCanje {
        address titular;
        uint256 cargo; // queda en depósito hasta que el canje se completa o se cancela
    }

    /// @notice Cuenta del backend de Mercado Pago; quitarle el rol la frena sin pausar el resto
    bytes32 public constant RELAYER_ROLE = keccak256("RELAYER_ROLE");

    // Los porcentajes están en puntos básicos: 10_000 = 100 %
    uint256 public constant MAX_FEE = 1_000; // 10 %
    uint256 public constant COMISION_CUSTODIA = 1_000; // 10 % plataforma, 90 % cava
    uint256 public constant MES = 30 days;

    IERC20 public immutable VINPAY;
    VinToken public immutable VINO;
    ReceiptNFT public immutable RECIBOS;

    address public tesoreria;
    uint256 public comisionVenta = 200; // 2 %
    uint256 public fondoLiquidez;
    uint256 public totalPagos;

    mapping(ReceiptNFT.Concepto => uint256) public cargos;
    mapping(address cava => uint256) public precioPropioDeCava;
    mapping(uint256 tokenId => Publicacion) public publicaciones;
    mapping(uint256 tokenId => SolicitudCanje) public solicitudes;
    mapping(address cuenta => uint256) public pendienteDeRetiro;
    /// @notice Fecha en que se pagó la tokenización del lote; desde ahí corre la custodia
    mapping(uint256 loteId => uint256) public tokenizacionPagada;
    mapping(uint256 tokenId => uint256) private _custodiaHasta;
    /// @notice Recibo de cada orden de Mercado Pago ya liquidada (0 = sin liquidar)
    mapping(bytes32 orderId => uint256 reciboId) public settledOrders;

    event Publicada(uint256 indexed tokenId, address indexed vendedor, uint256 precio);
    event Despublicada(uint256 indexed tokenId);
    event PagoLiquidado(
        bytes32 indexed paymentId,
        ReceiptNFT.Concepto indexed concepto,
        address indexed pagador,
        address cobrador,
        uint256 monto,
        uint256 comision,
        uint256 reciboId
    );
    event OrdenLiquidada(bytes32 indexed orderId, address indexed comprador, uint256 indexed tokenId, uint256 reciboId);
    event CustodiaPagada(uint256 indexed tokenId, uint256 hasta);
    event CanjeSolicitado(uint256 indexed tokenId, address indexed titular);
    event CanjeCompletado(uint256 indexed tokenId, address indexed titular);
    event CanjeCancelado(uint256 indexed tokenId, address indexed por, bytes32 motivo);
    event Retirado(address indexed cuenta, uint256 monto);
    event LiquidezDepositada(address indexed cuenta, uint256 monto);
    event LiquidezRetirada(address indexed cuenta, uint256 monto);
    event ComisionCambiada(uint256 bps);
    event CargoCambiado(ReceiptNFT.Concepto indexed concepto, uint256 monto);
    event PrecioCustodiaCambiado(address indexed cava, uint256 precio);
    event TesoreriaCambiada(address tesoreria);

    error DireccionCero();
    error MontoCero();
    error SuperaElTope(uint256 pedido, uint256 tope);
    error NoEsElTitular(address cuenta);
    error NoEsLaCava(address cuenta);
    error NoPublicada(uint256 tokenId);
    error PrecioSuperaMaximo(uint256 precio, uint256 maximo);
    error DestinatarioSinKYC(address cuenta);
    error LoteSinTokenizar(uint256 loteId);
    error TokenizacionYaPagada(uint256 loteId);
    error TokenizacionImpaga(uint256 loteId);
    error OrdenYaLiquidada(bytes32 orderId);
    error FondoInsuficiente(uint256 disponible, uint256 necesario);
    error CustodiaImpaga(uint256 tokenId, uint256 pagadaHasta);
    error CanjeYaAprobado(uint256 tokenId);

    constructor(IERC20 vinpay, VinToken vino, ReceiptNFT recibos, address tesoreria_) {
        VINPAY = vinpay;
        VINO = vino;
        RECIBOS = recibos;
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
        _fijarTesoreria(tesoreria_);

        cargos[ReceiptNFT.Concepto.Tokenizacion] = 2 ether; // por botella
        cargos[ReceiptNFT.Concepto.Custodia] = 10 ether; // por botella y por mes
        cargos[ReceiptNFT.Concepto.Regalo] = 1 ether;
        cargos[ReceiptNFT.Concepto.Canje] = 5 ether;
    }

    // ---------- Compraventa ----------

    /// @notice Además hay que aprobar esa botella en VinToken: approve(gateway, tokenId)
    function publicar(uint256 tokenId, uint256 precio) external whenNotPaused {
        _exigirTitular(tokenId);
        _exigirTokenizacionPaga(tokenId);
        if (precio == 0) revert MontoCero();
        publicaciones[tokenId] = Publicacion(msg.sender, precio);
        emit Publicada(tokenId, msg.sender, precio);
    }

    function despublicar(uint256 tokenId) external {
        _exigirTitular(tokenId);
        delete publicaciones[tokenId];
        emit Despublicada(tokenId);
    }

    /// @param maxPrice lo máximo que acepta pagar el comprador, por si el precio sube en el medio
    function payForPurchase(uint256 tokenId, uint256 maxPrice)
        external
        whenNotPaused
        nonReentrant
        returns (uint256 reciboId)
    {
        reciboId = _comprar(msg.sender, msg.sender, tokenId, maxPrice);
    }

    /// @notice Liquida una compra pagada en pesos: usa el fondo de liquidez y entrega al comprador
    function payForPurchaseFor(address comprador, uint256 tokenId, bytes32 orderId, uint256 maxPrice)
        external
        onlyRole(RELAYER_ROLE)
        whenNotPaused
        nonReentrant
        returns (uint256 reciboId)
    {
        if (settledOrders[orderId] != 0) revert OrdenYaLiquidada(orderId);
        reciboId = _comprar(address(this), comprador, tokenId, maxPrice);
        settledOrders[orderId] = reciboId;
        emit OrdenLiquidada(orderId, comprador, tokenId, reciboId);
    }

    // ---------- Servicios ----------

    /// @notice Se paga una vez por lote ya tokenizado, y habilita a operar sus botellas
    function pagarTokenizacion(uint256 loteId) external whenNotPaused nonReentrant returns (uint256 reciboId) {
        VinToken.Lote memory lote = VINO.lote(loteId);
        if (!lote.tokenizado) revert LoteSinTokenizar(loteId);
        if (tokenizacionPagada[loteId] != 0) revert TokenizacionYaPagada(loteId);

        tokenizacionPagada[loteId] = block.timestamp;
        uint256 monto = cargos[ReceiptNFT.Concepto.Tokenizacion] * lote.datos.cantidad;
        reciboId = _cobrarServicio(ReceiptNFT.Concepto.Tokenizacion, tesoreria, monto, 0, 0);
    }

    /// @notice Cualquiera puede pagar la custodia de una botella; primero se cubre lo adeudado
    function pagarCustodia(uint256 tokenId, uint16 meses)
        external
        whenNotPaused
        nonReentrant
        returns (uint256 reciboId)
    {
        if (meses == 0) revert MontoCero();
        VINO.ownerOf(tokenId); // revierte si la botella ya se retiró
        _exigirTokenizacionPaga(tokenId);

        uint256 hasta = custodiaPagadaHasta(tokenId) + meses * MES;
        _custodiaHasta[tokenId] = hasta;
        emit CustodiaPagada(tokenId, hasta);

        address cava = _cavaDe(tokenId);
        uint256 monto = precioCustodia(cava) * meses;
        uint256 comision = monto * COMISION_CUSTODIA / 10_000;
        reciboId = _cobrarServicio(ReceiptNFT.Concepto.Custodia, cava, monto, comision, tokenId);
    }

    function regalar(uint256 tokenId, address hacia) external whenNotPaused nonReentrant returns (uint256 reciboId) {
        _exigirTitular(tokenId);
        _exigirTokenizacionPaga(tokenId);
        _exigirKYC(hacia);

        delete publicaciones[tokenId];
        uint256 monto = cargos[ReceiptNFT.Concepto.Regalo];
        reciboId = _cobrarServicio(ReceiptNFT.Concepto.Regalo, tesoreria, monto, 0, tokenId);
        _moverBotella(msg.sender, hacia, tokenId);
    }

    // ---------- Canje: la botella espera en este contrato la respuesta de la cava ----------

    function solicitarCanje(uint256 tokenId) external whenNotPaused nonReentrant {
        _exigirTitular(tokenId);
        _exigirTokenizacionPaga(tokenId);
        // DECISIÓN: con custodia impaga se puede vender o regalar, pero no retirar
        uint256 hasta = custodiaPagadaHasta(tokenId);
        if (hasta < block.timestamp) revert CustodiaImpaga(tokenId, hasta);

        delete publicaciones[tokenId];
        uint256 cargo = cargos[ReceiptNFT.Concepto.Canje];
        solicitudes[tokenId] = SolicitudCanje(msg.sender, cargo);
        emit CanjeSolicitado(tokenId, msg.sender);

        VINPAY.safeTransferFrom(msg.sender, address(this), cargo);
        _moverBotella(msg.sender, address(this), tokenId);
    }

    /// @notice Lo confirma el titular al retirar, después de que la cava aprobó en VinToken
    function completarCanje(uint256 tokenId) external whenNotPaused nonReentrant returns (uint256 reciboId) {
        SolicitudCanje memory solicitud = solicitudes[tokenId];
        if (msg.sender != solicitud.titular) revert NoEsElTitular(msg.sender);
        // el token está a nombre de este contrato, así que VinToken no ve si el titular perdió el KYC
        _exigirKYC(msg.sender);

        delete solicitudes[tokenId];
        emit CanjeCompletado(tokenId, msg.sender);
        reciboId =
            _registrarPago(msg.sender, ReceiptNFT.Concepto.Canje, msg.sender, tesoreria, solicitud.cargo, 0, tokenId);
        pendienteDeRetiro[tesoreria] += solicitud.cargo;
        VINO.canjear(tokenId);
    }

    /// @notice Devuelve la botella y el cargo. Lo hace la cava, o el titular si la cava todavía no aprobó
    function cancelarCanje(uint256 tokenId, bytes32 motivo) external whenNotPaused nonReentrant {
        SolicitudCanje memory solicitud = solicitudes[tokenId];
        if (msg.sender == solicitud.titular) {
            if (VINO.canjeAprobado(tokenId) != 0) revert CanjeYaAprobado(tokenId);
        } else if (solicitud.titular == address(0) || msg.sender != _cavaDe(tokenId)) {
            revert NoEsLaCava(msg.sender);
        }

        delete solicitudes[tokenId];
        emit CanjeCancelado(tokenId, msg.sender, motivo);
        VINPAY.safeTransfer(solicitud.titular, solicitud.cargo);
        _moverBotella(address(this), solicitud.titular, tokenId);
    }

    // ---------- Retiros y fondo de liquidez ----------

    /// @notice La tesorería y las cavas retiran lo que cobraron
    function retirar() external whenNotPaused nonReentrant {
        uint256 monto = pendienteDeRetiro[msg.sender];
        if (monto == 0) revert MontoCero();
        pendienteDeRetiro[msg.sender] = 0;
        emit Retirado(msg.sender, monto);
        VINPAY.safeTransfer(msg.sender, monto);
    }

    function depositarLiquidez(uint256 monto) external whenNotPaused nonReentrant {
        fondoLiquidez += monto;
        emit LiquidezDepositada(msg.sender, monto);
        VINPAY.safeTransferFrom(msg.sender, address(this), monto);
    }

    function retirarLiquidez(uint256 monto) external onlyRole(DEFAULT_ADMIN_ROLE) nonReentrant {
        _descontarFondo(monto);
        emit LiquidezRetirada(msg.sender, monto);
        VINPAY.safeTransfer(msg.sender, monto);
    }

    // ---------- Configuración ----------

    function fijarComisionVenta(uint256 bps) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (bps > MAX_FEE) revert SuperaElTope(bps, MAX_FEE);
        comisionVenta = bps;
        emit ComisionCambiada(bps);
    }

    function fijarCargo(ReceiptNFT.Concepto concepto, uint256 monto) external onlyRole(DEFAULT_ADMIN_ROLE) {
        uint256 tope = topeDe(concepto);
        if (monto > tope) revert SuperaElTope(monto, tope);
        cargos[concepto] = monto;
        emit CargoCambiado(concepto, monto);
    }

    /// @notice Cada cava puede poner su precio mensual; con 0 vuelve al precio general
    function fijarPrecioCustodia(uint256 precio) external {
        if (!VINO.hasRole(VINO.CAVA_ROLE(), msg.sender)) revert NoEsLaCava(msg.sender);
        uint256 tope = topeDe(ReceiptNFT.Concepto.Custodia);
        if (precio > tope) revert SuperaElTope(precio, tope);
        precioPropioDeCava[msg.sender] = precio;
        emit PrecioCustodiaCambiado(msg.sender, precio);
    }

    function fijarTesoreria(address nueva) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _fijarTesoreria(nueva);
    }

    function pausar() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function reanudar() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    // ---------- Consultas ----------

    /// @notice Tope de cada cargo fijo: cinco veces su valor inicial. Nadie puede cambiarlo
    function topeDe(ReceiptNFT.Concepto concepto) public pure returns (uint256) {
        if (concepto == ReceiptNFT.Concepto.Tokenizacion) return 10 ether;
        if (concepto == ReceiptNFT.Concepto.Custodia) return 50 ether;
        if (concepto == ReceiptNFT.Concepto.Regalo) return 5 ether;
        if (concepto == ReceiptNFT.Concepto.Canje) return 25 ether;
        return 0; // la compra se cobra por porcentaje
    }

    function precioCustodia(address cava) public view returns (uint256) {
        uint256 propio = precioPropioDeCava[cava];
        return propio == 0 ? cargos[ReceiptNFT.Concepto.Custodia] : propio;
    }

    /// @notice Si la fecha ya pasó, la botella tiene custodia adeudada
    function custodiaPagadaHasta(uint256 tokenId) public view returns (uint256) {
        uint256 hasta = _custodiaHasta[tokenId];
        return hasta == 0 ? tokenizacionPagada[_loteDe(tokenId)] : hasta;
    }

    // ---------- Interno ----------

    function _comprar(address pagador, address comprador, uint256 tokenId, uint256 maxPrice)
        private
        returns (uint256 reciboId)
    {
        Publicacion memory p = publicaciones[tokenId];
        if (p.vendedor == address(0) || VINO.ownerOf(tokenId) != p.vendedor) revert NoPublicada(tokenId);
        if (p.precio > maxPrice) revert PrecioSuperaMaximo(p.precio, maxPrice);
        _exigirKYC(comprador);

        delete publicaciones[tokenId];
        uint256 comision = p.precio * comisionVenta / 10_000;
        uint256 neto = p.precio - comision;
        pendienteDeRetiro[tesoreria] += comision;

        if (pagador == address(this)) {
            _descontarFondo(p.precio); // la comisión ya está en el contrato: solo cambia de dueño
        } else {
            VINPAY.safeTransferFrom(pagador, address(this), p.precio);
        }
        reciboId =
            _registrarPago(comprador, ReceiptNFT.Concepto.Compra, pagador, p.vendedor, p.precio, comision, tokenId);
        VINPAY.safeTransfer(p.vendedor, neto);
        _moverBotella(p.vendedor, comprador, tokenId);
    }

    /// @dev El cobrador recibe monto - comision, y la tesorería la comision
    function _cobrarServicio(
        ReceiptNFT.Concepto concepto,
        address cobrador,
        uint256 monto,
        uint256 comision,
        uint256 tokenId
    ) private returns (uint256 reciboId) {
        pendienteDeRetiro[cobrador] += monto - comision;
        pendienteDeRetiro[tesoreria] += comision;
        VINPAY.safeTransferFrom(msg.sender, address(this), monto);
        reciboId = _registrarPago(msg.sender, concepto, msg.sender, cobrador, monto, comision, tokenId);
    }

    function _registrarPago(
        address titular,
        ReceiptNFT.Concepto concepto,
        address pagador,
        address cobrador,
        uint256 monto,
        uint256 comision,
        uint256 tokenId
    ) private returns (uint256 reciboId) {
        bytes32 paymentId = keccak256(abi.encode(block.chainid, address(this), ++totalPagos));
        reciboId = RECIBOS.mintReceipt(
            titular, ReceiptNFT.Pago(paymentId, concepto, pagador, cobrador, monto, comision, tokenId)
        );
        emit PagoLiquidado(paymentId, concepto, pagador, cobrador, monto, comision, reciboId);
    }

    /// @dev transferFrom y no safeTransferFrom: no llama al que recibe, que ya pasó el KYC
    function _moverBotella(address desde, address hacia, uint256 tokenId) private {
        VINO.transferFrom(desde, hacia, tokenId);
    }

    function _descontarFondo(uint256 monto) private {
        if (monto > fondoLiquidez) revert FondoInsuficiente(fondoLiquidez, monto);
        fondoLiquidez -= monto;
    }

    function _fijarTesoreria(address nueva) private {
        if (nueva == address(0)) revert DireccionCero();
        tesoreria = nueva;
        emit TesoreriaCambiada(nueva);
    }

    function _exigirTitular(uint256 tokenId) private view {
        if (VINO.ownerOf(tokenId) != msg.sender) revert NoEsElTitular(msg.sender);
    }

    function _exigirTokenizacionPaga(uint256 tokenId) private view {
        uint256 loteId = _loteDe(tokenId);
        if (tokenizacionPagada[loteId] == 0) revert TokenizacionImpaga(loteId);
    }

    function _exigirKYC(address cuenta) private view {
        if (!VINO.esAprobada(cuenta)) revert DestinatarioSinKYC(cuenta);
    }

    function _loteDe(uint256 tokenId) private view returns (uint256 loteId) {
        (, loteId,) = VINO.botellas(tokenId);
    }

    function _cavaDe(uint256 tokenId) private view returns (address cava) {
        (cava,,) = VINO.botellas(tokenId);
    }
}
