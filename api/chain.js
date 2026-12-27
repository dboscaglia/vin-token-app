import { readFile } from "node:fs/promises";
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  http,
  parseAbi,
  stringToHex,
  TransactionNotFoundError,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

const { CHAIN_URL, CONTRATOS_FILE, RELAYER_PRIVATE_KEY, RELAYER_ADDRESS } = process.env;
const transport = http(CHAIN_URL, { timeout: 5_000 });
export const cliente = createPublicClient({ transport, pollingInterval: 1_000 });
const billetera = createWalletClient({ transport });
// En local firma Anvil por su cuenta de prueba; en otra red hace falta la clave del relayer
const relayer = RELAYER_PRIVATE_KEY ? privateKeyToAccount(RELAYER_PRIVATE_KEY) : RELAYER_ADDRESS;

const gatewayAbi = parseAbi([
  "function publicaciones(uint256) view returns (address vendedor, uint256 precio)",
  "function settledOrders(bytes32) view returns (uint256)",
  "function payForPurchaseFor(address comprador, uint256 tokenId, bytes32 orderId, uint256 maxPrice) returns (uint256)",
  "error NoPublicada(uint256 tokenId)",
  "error PrecioSuperaMaximo(uint256 precio, uint256 maximo)",
  "error DestinatarioSinKYC(address cuenta)",
  "error OrdenYaLiquidada(bytes32 orderId)",
  "error FondoInsuficiente(uint256 disponible, uint256 necesario)",
  "error EnforcedPause()",
  "error WalletSinKYC(address wallet)",
  "error ERC721InsufficientApproval(address operador, uint256 tokenId)",
]);

export async function leerContratos() {
  const contratos = JSON.parse(await readFile(CONTRATOS_FILE, "utf8"));
  // si la blockchain local se reinició, el archivo existe pero los contratos ya no
  if (!(await cliente.getCode({ address: contratos.gateway })))
    throw new Error("los contratos no están en esta blockchain");
  return contratos;
}

// El id sin guiones tiene 32 caracteres: entra justo en un bytes32 y se puede leer en la blockchain
const enBytes32 = (ordenId) => stringToHex(ordenId.replaceAll("-", ""), { size: 32 });

async function leer(functionName, args) {
  const { gateway } = await leerContratos();
  return cliente.readContract({ address: gateway, abi: gatewayAbi, functionName, args });
}

export const leerPrecio = async (tokenId) => (await leer("publicaciones", [tokenId]))[1];
export const reciboDeOrden = (ordenId) => leer("settledOrders", [enBytes32(ordenId)]);

/** Prueba la compra sin enviarla. Si el contrato la rechazaría, falla con el nombre del error */
export async function simularCompra({ id, comprador, tokenId, precio }) {
  const { gateway } = await leerContratos();
  const { request } = await cliente.simulateContract({
    account: relayer,
    address: gateway,
    abi: gatewayAbi,
    functionName: "payForPurchaseFor",
    args: [comprador, tokenId, enBytes32(id), precio],
  });
  return request;
}

export const enviarCompra = async (orden) =>
  billetera.writeContract({ ...(await simularCompra(orden)), chain: null });

/** "ok", "revertida", o null si la blockchain no conoce esa transacción */
export async function esperar(hash) {
  try {
    await cliente.getTransaction({ hash });
  } catch (error) {
    if (error instanceof TransactionNotFoundError) return null;
    throw error;
  }
  const { status } = await cliente.waitForTransactionReceipt({ hash, timeout: 30_000 });
  return status === "success" ? "ok" : "revertida";
}

export function motivoDelContrato(error) {
  if (!(error instanceof BaseError)) return null;
  return error.walk((e) => e instanceof ContractFunctionRevertedError)?.data?.errorName ?? null;
}
