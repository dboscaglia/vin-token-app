import { BaseError, ContractFunctionRevertedError } from "viem";
import { readContract } from "wagmi/actions";
import { gatewayAbi, vinTokenAbi } from "./abis";

/** El motivo con el que un contrato rechazó la llamada, o undefined si falló por otra cosa */
export const rechazo = (error) =>
  error instanceof BaseError ? error.walk((e) => e instanceof ContractFunctionRevertedError)?.data : undefined;

/** Un token quemado da null; cualquier otro problema sigue siendo un error */
export const siExiste = (lectura) =>
  lectura.catch((error) => {
    if (rechazo(error)?.errorName === "ERC721NonexistentToken") return null;
    throw error;
  });

// shortcut: revisa todas las botellas una por una, pasar a la base de datos cuando haya cientos
export async function leerBotellas(config, contratos) {
  const vino = (functionName, ...args) =>
    readContract(config, { address: contratos.vinToken, abi: vinTokenAbi, functionName, args });
  const gateway = (functionName, ...args) =>
    readContract(config, { address: contratos.gateway, abi: gatewayAbi, functionName, args });
  const lotes = {};

  const botellas = await Promise.all(
    Array.from({ length: Number(await vino("totalEmitidas")) }, async (_, i) => {
      const id = BigInt(i + 1);
      const [titular, autorizado, [cava, loteId, serie], aprobacion, [vendedor, precio], [solicitante], custodiaHasta] =
        await Promise.all([
          siExiste(vino("ownerOf", id)),
          siExiste(vino("getApproved", id)),
          vino("botellas", id),
          vino("canjeAprobado", id),
          gateway("publicaciones", id),
          gateway("solicitudes", id),
          gateway("custodiaPagadaHasta", id),
        ]);
      if (!titular) return null; // ya se retiró de la cava
      const autorizada = autorizado?.toLowerCase() === contratos.gateway.toLowerCase();
      return {
        id,
        loteId,
        serie,
        cava,
        titular,
        autorizada,
        custodiaHasta,
        solicitante, // quien pidió el canje; mientras espera, la botella está a nombre del gateway
        canjeAprobado: BigInt(aprobacion) !== 0n,
        precio: autorizada && titular === vendedor ? precio : 0n, // 0 = no está en venta
        lote: await (lotes[loteId] ??= vino("lote", loteId)),
      };
    })
  );
  return botellas.filter(Boolean);
}
