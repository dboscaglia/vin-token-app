import { createWalletClient, http, parseAbi, parseEther } from "viem";
import { mnemonicToAccount, privateKeyToAccount } from "viem/accounts";
import { cliente, esperar, leerContratos } from "./chain.js";

// Wallets de los compradores que no tienen una propia. Todas las claves salen de una sola frase secreta:
// no se guardan en la base, se calculan en el momento de firmar
const { CHAIN_URL, CUSTODIA_FRASE, CUSTODIO_PRIVATE_KEY, CUSTODIO_ADDRESS } = process.env;
const FRASE_DE_PRUEBA = "test test test test test test test test test test test junk"; // es la de Anvil, pública
const billetera = createWalletClient({ transport: http(CHAIN_URL, { timeout: 5_000 }) });
// Aprueba el KYC y paga el gas y el cargo de los retiros. No es el relayer: cada cuenta tiene solo su permiso
const custodio = CUSTODIO_PRIVATE_KEY ? privateKeyToAccount(CUSTODIO_PRIVATE_KEY) : CUSTODIO_ADDRESS;

const GAS_PARA_RETIRAR = parseEther("0.01");
const REGALO = 3; // ReceiptNFT.Concepto.Regalo

const vinoAbi = parseAbi([
  "function esAprobada(address) view returns (bool)",
  "function ownerOf(uint256) view returns (address)",
  "function getApproved(uint256) view returns (address)",
  "function aprobarWallet(address)",
  "function approve(address, uint256)",
  "event WalletRevocada(address indexed wallet)",
]);
const vinpayAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address, address) view returns (uint256)",
  "function transfer(address, uint256) returns (bool)",
  "function approve(address, uint256) returns (bool)",
]);
const gatewayAbi = parseAbi([
  "function cargos(uint8) view returns (uint256)",
  "function regalar(uint256 tokenId, address hacia) returns (uint256)",
]);

async function cuentaDeCustodia(indice) {
  if (!CUSTODIA_FRASE && (await cliente.getChainId()) !== 31337)
    throw new Error("Falta CUSTODIA_FRASE: la frase de prueba es pública y solo sirve en la red local");
  // accountIndex 1: con 0 y la frase de prueba saldrían las mismas cuentas de Anvil
  return mnemonicToAccount(CUSTODIA_FRASE || FRASE_DE_PRUEBA, { accountIndex: 1, addressIndex: indice });
}

async function contratos() {
  const { vinToken, vinpay, gateway } = await leerContratos();
  return {
    vino: { address: vinToken, abi: vinoAbi },
    vinpay: { address: vinpay, abi: vinpayAbi },
    gateway: { address: gateway, abi: gatewayAbi },
  };
}

const leer = (contrato, functionName, ...args) => cliente.readContract({ ...contrato, functionName, args });

async function confirmar(hash) {
  if ((await esperar(hash)) !== "ok") throw new Error(`la transacción ${hash} no se completó`);
}
const escribir = async (account, contrato, functionName, ...args) =>
  confirmar(await billetera.writeContract({ ...contrato, account, functionName, args, chain: null }));

export const walletDeCustodia = async (indice) => (await cuentaDeCustodia(indice)).address;
export const firmaDeWallet = ({ wallet, mensaje, firma }) =>
  cliente.verifyMessage({ address: wallet, message: mensaje, signature: firma });
export const titularDe = async (tokenId) => leer((await contratos()).vino, "ownerOf", tokenId);
export const tieneKYC = async (wallet) => leer((await contratos()).vino, "esAprobada", wallet);
export const aprobarKYC = async (wallet) => escribir(custodio, (await contratos()).vino, "aprobarWallet", wallet);

// shortcut: busca desde el primer bloque, guardar el bloque del despliegue al pasar a una red pública
export async function fueRevocada(wallet) {
  const eventos = await cliente.getContractEvents({
    ...(await contratos()).vino,
    eventName: "WalletRevocada",
    args: { wallet },
    fromBlock: 0n,
  });
  return eventos.length > 0;
}

/** VinToken no permite transferencias directas: la botella sale con regalar(), y la plataforma paga gas y cargo */
export async function enviarDesdeCustodia({ indice, custodia, tokenId, wallet }) {
  const firmante = await cuentaDeCustodia(indice);
  if (firmante.address !== custodia) throw new Error("CUSTODIA_FRASE no es la frase con la que se creó esta cuenta");
  const { vino, vinpay, gateway } = await contratos();
  const cargo = await leer(gateway, "cargos", REGALO);

  if ((await cliente.getBalance({ address: custodia })) < GAS_PARA_RETIRAR / 2n)
    await confirmar(
      await billetera.sendTransaction({ account: custodio, to: custodia, value: GAS_PARA_RETIRAR, chain: null })
    );
  const saldo = await leer(vinpay, "balanceOf", custodia);
  if (saldo < cargo) await escribir(custodio, vinpay, "transfer", custodia, cargo - saldo);
  await escribir(firmante, vinpay, "approve", gateway.address, cargo);
  await escribir(firmante, vino, "approve", gateway.address, tokenId);
  await escribir(firmante, gateway, "regalar", tokenId, wallet);
}
