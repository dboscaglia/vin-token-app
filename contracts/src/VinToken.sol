// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

/// @title VinToken: cada token es una botella numerada, guardada en una cava certificada
contract VinToken is ERC721, AccessControl, Pausable {
    using Strings for uint256;

    struct DatosLote {
        string vino;
        string varietal;
        uint16 cosecha;
        uint16 cantidad;
        address cava;
        bytes32 hashCertificado;
        string uri; // carpeta con un JSON por botella: "ipfs://CID/" + serie + ".json"
    }

    struct Lote {
        DatosLote datos;
        address bodega;
        uint16 botellasVivas;
        uint16 incidenciasAbiertas;
        bool tokenizado;
        bytes32 hashVerificacion;
        bytes32 hashCustodia;
    }

    struct Botella {
        address cava;
        uint64 loteId;
        uint16 serie; // n de N
    }

    bytes32 public constant BODEGA_ROLE = keccak256("BODEGA_ROLE");
    bytes32 public constant VERIFICADOR_ROLE = keccak256("VERIFICADOR_ROLE");
    bytes32 public constant CAVA_ROLE = keccak256("CAVA_ROLE");
    bytes32 public constant KYC_ROLE = keccak256("KYC_ROLE");
    /// @notice Contratos que mueven botellas: va a ser el PaymentGateway
    bytes32 public constant OPERADOR_ROLE = keccak256("OPERADOR_ROLE");

    /// @notice Tope para que tokenizar un lote entre en una sola transacción
    uint16 public constant MAX_BOTELLAS_POR_LOTE = 100;

    uint64 public totalLotes;
    uint256 public totalEmitidas;

    mapping(uint256 loteId => Lote) private _lotes;
    mapping(uint256 tokenId => Botella) public botellas;
    mapping(address wallet => bool) public esAprobada;
    mapping(uint256 loteId => mapping(address cava => bytes32 motivo)) public incidencias;
    mapping(uint256 tokenId => bytes32 hashSolicitud) public canjeAprobado;

    event LoteRegistrado(uint256 indexed loteId, address indexed bodega, address indexed cava, uint16 cantidad);
    event LoteVerificado(uint256 indexed loteId, address indexed verificador, bytes32 hashVerificacion);
    event CustodiaConfirmada(uint256 indexed loteId, address indexed cava, bytes32 hashCustodia);
    event LoteTokenizado(uint256 indexed loteId, uint256 primerTokenId, uint16 cantidad);
    event URICambiada(uint256 indexed loteId, string uri);
    event WalletAprobada(address indexed wallet);
    event WalletRevocada(address indexed wallet);
    event IncidenciaAbierta(uint256 indexed loteId, address indexed cava, uint256 tokenId, bytes32 motivo);
    event IncidenciaResuelta(uint256 indexed loteId, address indexed cava, bytes32 hashResolucion);
    event BotellaTraspasada(uint256 indexed tokenId, address indexed desde, address indexed hacia, bytes32 hashActa);
    event CanjeAprobado(uint256 indexed tokenId, address indexed cava, bytes32 hashSolicitud);
    event BotellaCanjeada(
        uint256 indexed tokenId, uint256 indexed loteId, address indexed titular, bytes32 hashSolicitud
    );

    error LoteInexistente(uint256 loteId);
    error CantidadInvalida(uint16 cantidad);
    error HashVacio();
    error YaRegistrado(uint256 loteId);
    error FaltaVerificacion(uint256 loteId);
    error FaltaCustodia(uint256 loteId);
    error LoteYaTokenizado(uint256 loteId);
    error NoEsLaCava(address cuenta);
    error CavaInvalida(address cava);
    error WalletSinKYC(address wallet);
    error TransferenciaDirecta(address cuenta);
    error IncidenciaYaAbierta(uint256 loteId);
    error SinIncidencia(uint256 loteId);
    error LoteConIncidencia(uint256 loteId);
    error CanjeNoAprobado(uint256 tokenId);

    /// @dev Un hash en cero significa "todavía no se hizo", por eso no se acepta como dato
    modifier conHash(bytes32 hash) {
        if (hash == 0) revert HashVacio();
        _;
    }

    constructor() ERC721("Vin Token", "VINO") {
        _grantRole(DEFAULT_ADMIN_ROLE, msg.sender);
    }

    // ---------- Alta del lote ----------

    function registrarLote(DatosLote calldata datos)
        external
        onlyRole(BODEGA_ROLE)
        conHash(datos.hashCertificado)
        returns (uint256 loteId)
    {
        if (datos.cantidad == 0 || datos.cantidad > MAX_BOTELLAS_POR_LOTE) {
            revert CantidadInvalida(datos.cantidad);
        }

        loteId = ++totalLotes;
        _lotes[loteId].datos = datos;
        _lotes[loteId].bodega = msg.sender;
        emit LoteRegistrado(loteId, msg.sender, datos.cava, datos.cantidad);
    }

    function verificarLote(uint256 loteId, bytes32 hashVerificacion)
        external
        onlyRole(VERIFICADOR_ROLE)
        conHash(hashVerificacion)
    {
        Lote storage l = _buscarLote(loteId);
        if (l.hashVerificacion != 0) revert YaRegistrado(loteId);
        l.hashVerificacion = hashVerificacion;
        emit LoteVerificado(loteId, msg.sender, hashVerificacion);
    }

    function confirmarCustodia(uint256 loteId, bytes32 hashCustodia)
        external
        onlyRole(CAVA_ROLE)
        conHash(hashCustodia)
    {
        Lote storage l = _buscarLote(loteId);
        if (msg.sender != l.datos.cava) revert NoEsLaCava(msg.sender);
        if (l.hashCustodia != 0) revert YaRegistrado(loteId);
        l.hashCustodia = hashCustodia;
        emit CustodiaConfirmada(loteId, msg.sender, hashCustodia);
    }

    /// @notice Emite de una vez todas las botellas verificadas, a nombre de la bodega
    function tokenizarLote(uint256 loteId) external onlyRole(DEFAULT_ADMIN_ROLE) {
        Lote storage l = _buscarLote(loteId);
        if (l.hashVerificacion == 0) revert FaltaVerificacion(loteId);
        if (l.hashCustodia == 0) revert FaltaCustodia(loteId);
        if (l.tokenizado) revert LoteYaTokenizado(loteId);

        uint16 cantidad = l.datos.cantidad;
        address bodega = l.bodega;
        address cava = l.datos.cava;
        uint256 anterior = totalEmitidas;

        l.tokenizado = true;
        l.botellasVivas = cantidad;
        totalEmitidas = anterior + cantidad;
        emit LoteTokenizado(loteId, anterior + 1, cantidad);

        for (uint16 serie = 1; serie <= cantidad; serie++) {
            // loteId sale de totalLotes, que es uint64
            // forge-lint: disable-next-line(unsafe-typecast)
            botellas[anterior + serie] = Botella(cava, uint64(loteId), serie);
            // _mint y no _safeMint: la bodega ya pasó el KYC y no hace falta llamarla en cada botella
            _mint(bodega, anterior + serie);
        }
    }

    function cambiarURI(uint256 loteId, string calldata uri) external onlyRole(DEFAULT_ADMIN_ROLE) {
        _buscarLote(loteId).datos.uri = uri;
        emit URICambiada(loteId, uri);
    }

    // ---------- KYC y pausa ----------

    function aprobarWallet(address wallet) external onlyRole(KYC_ROLE) {
        esAprobada[wallet] = true;
        emit WalletAprobada(wallet);
    }

    /// @notice Bloquea las botellas de esa wallet, pero no le quita la propiedad
    function revocarWallet(address wallet) external onlyRole(KYC_ROLE) {
        esAprobada[wallet] = false;
        emit WalletRevocada(wallet);
    }

    function pausar() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function reanudar() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    // ---------- Custodia ----------

    /// @notice La cava informa un problema en una botella suya; bloquea el canje de todo el lote
    function registrarIncidencia(uint256 tokenId, bytes32 motivo) external conHash(motivo) {
        _exigirCavaDe(tokenId);
        uint256 loteId = botellas[tokenId].loteId;
        if (incidencias[loteId][msg.sender] != 0) revert IncidenciaYaAbierta(loteId);

        incidencias[loteId][msg.sender] = motivo;
        _lotes[loteId].incidenciasAbiertas++;
        emit IncidenciaAbierta(loteId, msg.sender, tokenId, motivo);
    }

    /// @notice Solo la cava que abrió la incidencia puede cerrarla
    function resolverIncidencia(uint256 loteId, bytes32 hashResolucion)
        external
        onlyRole(CAVA_ROLE)
        conHash(hashResolucion)
    {
        if (incidencias[loteId][msg.sender] == 0) revert SinIncidencia(loteId);

        delete incidencias[loteId][msg.sender];
        _lotes[loteId].incidenciasAbiertas--;
        emit IncidenciaResuelta(loteId, msg.sender, hashResolucion);
    }

    /// @notice Lleva la botella a otra cava certificada; sigue en el mercado y con el mismo dueño
    function traspasarBotella(uint256 tokenId, address nuevaCava, bytes32 hashActa) external conHash(hashActa) {
        _exigirCavaDe(tokenId);
        if (nuevaCava == msg.sender || !hasRole(CAVA_ROLE, nuevaCava)) revert CavaInvalida(nuevaCava);

        botellas[tokenId].cava = nuevaCava;
        delete canjeAprobado[tokenId]; // la aprobación era de la cava anterior
        emit BotellaTraspasada(tokenId, msg.sender, nuevaCava, hashActa);
    }

    // ---------- Canje ----------

    function aprobarCanje(uint256 tokenId, bytes32 hashSolicitud) external conHash(hashSolicitud) {
        _exigirCavaDe(tokenId);
        canjeAprobado[tokenId] = hashSolicitud;
        emit CanjeAprobado(tokenId, msg.sender, hashSolicitud);
    }

    /// @notice Quema el token al entregar la botella. El operador necesita además permiso del dueño
    function canjear(uint256 tokenId) external onlyRole(OPERADOR_ROLE) {
        bytes32 hashSolicitud = canjeAprobado[tokenId];
        if (hashSolicitud == 0) revert CanjeNoAprobado(tokenId);
        uint256 loteId = botellas[tokenId].loteId;
        Lote storage l = _lotes[loteId];
        if (l.incidenciasAbiertas != 0) revert LoteConIncidencia(loteId);

        l.botellasVivas--;
        address titular = _update(address(0), tokenId, msg.sender);
        emit BotellaCanjeada(tokenId, loteId, titular, hashSolicitud);
    }

    // ---------- Consultas ----------

    function lote(uint256 loteId) external view returns (Lote memory) {
        return _buscarLote(loteId);
    }

    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        Botella memory b = botellas[tokenId];
        return string.concat(_lotes[b.loteId].datos.uri, uint256(b.serie).toString(), ".json");
    }

    function supportsInterface(bytes4 interfaceId) public view override(ERC721, AccessControl) returns (bool) {
        return super.supportsInterface(interfaceId);
    }

    // ---------- Reglas internas ----------

    /// @dev Toda emisión, transferencia o quema pasa por acá
    function _update(address to, uint256 tokenId, address auth) internal override whenNotPaused returns (address from) {
        from = super._update(to, tokenId, auth);
        _exigirKYC(from);
        _exigirKYC(to);
        if (from != address(0)) {
            if (to != address(0)) _exigirOperador();
            delete canjeAprobado[tokenId]; // si cambia de dueño, la cava tiene que aprobar de nuevo
        }
    }

    /// @dev DECISIÓN: no hay transferencias directas entre wallets, para que ninguna evite la comisión.
    ///      Para permitirlas alcanza con borrar esta función y su llamada en _update.
    function _exigirOperador() private view {
        if (!hasRole(OPERADOR_ROLE, msg.sender)) revert TransferenciaDirecta(msg.sender);
    }

    /// @dev address(0) aparece al emitir y al quemar; los operadores son contratos y no hacen KYC
    function _exigirKYC(address wallet) private view {
        if (wallet != address(0) && !esAprobada[wallet] && !hasRole(OPERADOR_ROLE, wallet)) {
            revert WalletSinKYC(wallet);
        }
    }

    function _exigirCavaDe(uint256 tokenId) private view onlyRole(CAVA_ROLE) {
        _requireOwned(tokenId);
        if (botellas[tokenId].cava != msg.sender) revert NoEsLaCava(msg.sender);
    }

    function _buscarLote(uint256 loteId) private view returns (Lote storage l) {
        l = _lotes[loteId];
        if (l.bodega == address(0)) revert LoteInexistente(loteId);
    }
}
