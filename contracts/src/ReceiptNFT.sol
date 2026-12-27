// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/// @title ReceiptNFT: recibo intransferible que se emite con cada pago en Vin Token
contract ReceiptNFT is ERC721, AccessControl {
    using Strings for uint256;
    using Strings for address;

    enum Concepto {
        Compra,
        Tokenizacion,
        Custodia,
        Regalo,
        Canje
    }

    struct Pago {
        bytes32 paymentId;
        Concepto concepto;
        address pagador;
        address cobrador;
        uint256 monto; // en VINPAY, con 18 decimales
        uint256 comision;
        uint256 botella; // 0 = el pago no corresponde a una botella puntual
    }

    struct Recibo {
        Pago pago;
        uint256 fecha;
    }

    /// @notice Quien puede emitir recibos: va a ser el PaymentGateway
    bytes32 public constant EMISOR_ROLE = keccak256("EMISOR_ROLE");

    /// @notice Recibos emitidos en total; los quemados siguen contando
    uint256 public totalRecibos;
    string public imagenURI;

    mapping(uint256 reciboId => Recibo recibo) public recibos;
    mapping(bytes32 paymentId => uint256 reciboId) public reciboDePago;

    event ReciboEmitido(bytes32 indexed paymentId, uint256 indexed reciboId, address indexed titular, uint256 monto);
    event ImagenCambiada(string imagenURI);

    error PagoYaTieneRecibo(bytes32 paymentId, uint256 reciboId);
    error ReciboIntransferible(uint256 reciboId);

    constructor(string memory imagenInicial) ERC721("Recibo Vin Token", "VINREC") {
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
        imagenURI = imagenInicial;
    }

    /// @param titular quien recibe el recibo; puede no ser el pagador (por ejemplo, si paga en pesos)
    function mintReceipt(address titular, Pago calldata pago)
        external
        onlyRole(EMISOR_ROLE)
        returns (uint256 reciboId)
    {
        uint256 existente = reciboDePago[pago.paymentId];
        if (existente != 0) revert PagoYaTieneRecibo(pago.paymentId, existente);

        reciboId = ++totalRecibos;
        reciboDePago[pago.paymentId] = reciboId;
        recibos[reciboId] = Recibo(pago, block.timestamp);
        emit ReciboEmitido(pago.paymentId, reciboId, titular, pago.monto);

        // _mint y no _safeMint: no llama al titular, que podría reentrar o hacer fallar el pago
        _mint(titular, reciboId);
    }

    /// @notice El titular puede destruir su recibo; el pago no puede volver a tener otro
    function quemar(uint256 reciboId) external {
        _update(address(0), reciboId, msg.sender);
    }

    function cambiarImagen(string calldata nuevaImagen) external onlyRole(DEFAULT_ADMIN_ROLE) {
        imagenURI = nuevaImagen;
        emit ImagenCambiada(nuevaImagen);
    }

    /// @notice Devuelve el JSON del recibo, armado on-chain y codificado en base64
    function tokenURI(uint256 reciboId) public view override returns (string memory) {
        _requireOwned(reciboId);
        Recibo memory recibo = recibos[reciboId];
        Pago memory pago = recibo.pago;

        string memory datosPago = string.concat(
            _atributo("Concepto", _nombre(pago.concepto)),
            ",",
            _atributo("Monto (VINPAY)", _enDecimal(pago.monto)),
            ",",
            _atributo(unicode"Comisión (VINPAY)", _enDecimal(pago.comision)),
            ",",
            _atributo(unicode"Pagó", pago.pagador.toChecksumHexString()),
            ",",
            _atributo(unicode"Cobró", pago.cobrador.toChecksumHexString())
        );
        string memory json = string.concat(
            '{"name":"Recibo Vin Token #',
            reciboId.toString(),
            '","description":"Comprobante de pago intransferible de Vin Token","image":"',
            Strings.escapeJSON(imagenURI),
            '","attributes":[',
            datosPago,
            ",",
            _atributo("Botella", pago.botella == 0 ? "No aplica" : pago.botella.toString()),
            ",",
            _atributo("ID de pago", uint256(pago.paymentId).toHexString(32)),
            ',{"trait_type":"Fecha","display_type":"date","value":',
            recibo.fecha.toString(),
            "}]}"
        );
        return string.concat("data:application/json;base64,", Base64.encode(bytes(json)));
    }

    function supportsInterface(bytes4 interfaceId) public view override(ERC721, AccessControl) returns (bool) {
        return super.supportsInterface(interfaceId);
    }

    /// @dev Toda emisión, transferencia o quema pasa por acá
    function _update(address to, uint256 reciboId, address auth) internal override returns (address from) {
        from = super._update(to, reciboId, auth);
        if (from != address(0) && to != address(0)) revert ReciboIntransferible(reciboId);
    }

    function _atributo(string memory nombre, string memory valor) private pure returns (string memory) {
        return string.concat('{"trait_type":"', nombre, '","value":"', valor, '"}');
    }

    function _nombre(Concepto concepto) private pure returns (string memory) {
        if (concepto == Concepto.Compra) return "Compra";
        if (concepto == Concepto.Tokenizacion) return unicode"Tokenización";
        if (concepto == Concepto.Custodia) return "Custodia";
        if (concepto == Concepto.Regalo) return "Regalo";
        return "Canje";
    }

    /// @dev Pasa de 18 decimales a texto legible: 1500000000000000000 -> "1.5"
    function _enDecimal(uint256 monto) private pure returns (string memory) {
        string memory entero = (monto / 1 ether).toString();
        uint256 resto = monto % 1 ether;
        if (resto == 0) return entero;

        uint256 escala = 1 ether;
        while (resto % 10 == 0) {
            resto /= 10;
            escala /= 10;
        }
        // sumar la escala conserva los ceros de adelante (0.05 -> "105"); el 1 se reemplaza por el punto
        bytes memory decimales = bytes((escala + resto).toString());
        decimales[0] = ".";
        return string.concat(entero, string(decimales));
    }
}
