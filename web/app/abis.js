import { parseAbi } from "viem";

// Solo las funciones que usa la página. Si cambia un contrato, hay que actualizarlas acá
export const vinpayAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address dueno, address gastador) view returns (uint256)",
  "function approve(address gastador, uint256 monto) returns (bool)",
  "function reclamar()",
  "error DebeEsperar(uint256 disponibleDesde)",
]);

export const vinTokenAbi = parseAbi([
  "struct DatosLote { string vino; string varietal; uint16 cosecha; uint16 cantidad; address cava; bytes32 hashCertificado; string uri; }",
  "struct Lote { DatosLote datos; address bodega; uint16 botellasVivas; uint16 incidenciasAbiertas; bool tokenizado; bytes32 hashVerificacion; bytes32 hashCustodia; }",
  "function totalEmitidas() view returns (uint256)",
  "function ownerOf(uint256) view returns (address)",
  "function getApproved(uint256) view returns (address)",
  "function esAprobada(address) view returns (bool)",
  "function botellas(uint256) view returns (address cava, uint64 loteId, uint16 serie)",
  "function lote(uint256) view returns (Lote)",
  "function canjeAprobado(uint256) view returns (bytes32)",
  "function approve(address operador, uint256 tokenId)",
  "function aprobarCanje(uint256 tokenId, bytes32 hashSolicitud)",
  "error NoEsLaCava(address cuenta)",
  "error ERC721NonexistentToken(uint256 tokenId)",
]);

export const recibosAbi = parseAbi([
  "function tokenURI(uint256) view returns (string)",
  "function ownerOf(uint256) view returns (address)",
  "function totalRecibos() view returns (uint256)",
  "error ERC721NonexistentToken(uint256 tokenId)",
]);

export const gatewayAbi = parseAbi([
  "function publicaciones(uint256) view returns (address vendedor, uint256 precio)",
  "function payForPurchase(uint256 tokenId, uint256 maxPrice) returns (uint256 reciboId)",
  "function cargos(uint8 concepto) view returns (uint256)",
  "function precioCustodia(address cava) view returns (uint256)",
  "function custodiaPagadaHasta(uint256) view returns (uint256)",
  "function solicitudes(uint256) view returns (address titular, uint256 cargo)",
  "function publicar(uint256 tokenId, uint256 precio)",
  "function despublicar(uint256 tokenId)",
  "function regalar(uint256 tokenId, address hacia) returns (uint256 reciboId)",
  "function pagarCustodia(uint256 tokenId, uint16 meses) returns (uint256 reciboId)",
  "function solicitarCanje(uint256 tokenId)",
  "function completarCanje(uint256 tokenId) returns (uint256 reciboId)",
  "function cancelarCanje(uint256 tokenId, bytes32 motivo)",
  "event PagoLiquidado(bytes32 indexed paymentId, uint8 indexed concepto, address indexed pagador, address cobrador, uint256 monto, uint256 comision, uint256 reciboId)",
  "error NoPublicada(uint256 tokenId)",
  "error PrecioSuperaMaximo(uint256 precio, uint256 maximo)",
  "error DestinatarioSinKYC(address cuenta)",
  "error EnforcedPause()",
  "error NoEsElTitular(address cuenta)",
  "error NoEsLaCava(address cuenta)",
  "error CustodiaImpaga(uint256 tokenId, uint256 pagadaHasta)",
  "error CanjeYaAprobado(uint256 tokenId)",
  "error CanjeNoAprobado(uint256 tokenId)",
  "error LoteConIncidencia(uint256 loteId)",
  // estos vienen de VinToken y de VINPAY, a los que llama el gateway
  "error WalletSinKYC(address wallet)",
  "error ERC721InsufficientApproval(address operador, uint256 tokenId)",
  "error ERC20InsufficientBalance(address cuenta, uint256 saldo, uint256 necesario)",
]);
