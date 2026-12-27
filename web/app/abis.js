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
]);

export const recibosAbi = parseAbi(["function tokenURI(uint256) view returns (string)"]);

export const gatewayAbi = parseAbi([
  "function publicaciones(uint256) view returns (address vendedor, uint256 precio)",
  "function payForPurchase(uint256 tokenId, uint256 maxPrice) returns (uint256 reciboId)",
  "event PagoLiquidado(bytes32 indexed paymentId, uint8 indexed concepto, address indexed pagador, address cobrador, uint256 monto, uint256 comision, uint256 reciboId)",
  "error NoPublicada(uint256 tokenId)",
  "error PrecioSuperaMaximo(uint256 precio, uint256 maximo)",
  "error DestinatarioSinKYC(address cuenta)",
  "error EnforcedPause()",
  // estos vienen de VinToken y de VINPAY, a los que llama el gateway
  "error WalletSinKYC(address wallet)",
  "error ERC721InsufficientApproval(address operador, uint256 tokenId)",
  "error ERC20InsufficientBalance(address cuenta, uint256 saldo, uint256 necesario)",
]);
