"use client";

import { useState } from "react";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useQuery } from "@tanstack/react-query";
import { BaseError, ContractFunctionRevertedError, formatEther, parseEventLogs, UserRejectedRequestError } from "viem";
import { useAccount, useConfig } from "wagmi";
import {
  readContract,
  simulateContract,
  switchChain,
  waitForTransactionReceipt,
  writeContract,
} from "wagmi/actions";
import { gatewayAbi, recibosAbi, vinpayAbi, vinTokenAbi } from "./abis";

const enFecha = (segundos) =>
  new Date(Number(segundos) * 1000).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short", hourCycle: "h23" });
const enVinpay = (monto) => `${Number(formatEther(monto)).toLocaleString("es-AR")} VINPAY`;

const mensajes = {
  NoPublicada: () => "Esta botella ya no está en venta.",
  PrecioSuperaMaximo: ([precio, maximo]) =>
    `El precio subió a ${enVinpay(precio)} y habías aceptado hasta ${enVinpay(maximo)}. No se te cobró nada.`,
  DestinatarioSinKYC: () => "Tu wallet no tiene la verificación de identidad (KYC) aprobada.",
  WalletSinKYC: () => "La wallet que vende tiene la verificación de identidad (KYC) suspendida.",
  EnforcedPause: () => "Las operaciones están en pausa.",
  ERC721InsufficientApproval: () => "El vendedor retiró el permiso para vender esta botella.",
  ERC20InsufficientBalance: () => "No te alcanza el saldo de VINPAY.",
  DebeEsperar: ([desde]) =>
    `Ya reclamaste. Podés volver a pedir el ${enFecha(desde)}.`,
};

function explicar(error) {
  if (error instanceof BaseError) {
    if (error.walk((e) => e instanceof UserRejectedRequestError)) return "Cancelaste la operación en tu wallet.";
    const motivo = error.walk((e) => e instanceof ContractFunctionRevertedError)?.data;
    if (motivo && mensajes[motivo.errorName]) return mensajes[motivo.errorName](motivo.args);
  }
  console.error(error);
  return error.shortMessage ?? error.message;
}

// shortcut: revisa todas las botellas una por una, pasar a la base de datos cuando haya cientos
async function leerEnVenta(config, contratos) {
  const vino = { address: contratos.vinToken, abi: vinTokenAbi };
  const total = await readContract(config, { ...vino, functionName: "totalEmitidas" });
  const botellas = await Promise.all(
    Array.from({ length: Number(total) }, async (_, i) => {
      const id = BigInt(i + 1);
      const [vendedor, precio] = await readContract(config, {
        address: contratos.gateway,
        abi: gatewayAbi,
        functionName: "publicaciones",
        args: [id],
      });
      if (precio === 0n) return null;
      const [titular, autorizado, [, loteId, serie]] = await Promise.all([
        readContract(config, { ...vino, functionName: "ownerOf", args: [id] }),
        readContract(config, { ...vino, functionName: "getApproved", args: [id] }),
        readContract(config, { ...vino, functionName: "botellas", args: [id] }),
      ]);
      if (titular !== vendedor || autorizado.toLowerCase() !== contratos.gateway.toLowerCase()) return null;
      const lote = await readContract(config, { ...vino, functionName: "lote", args: [loteId] });
      return { id, vendedor, precio, serie, lote };
    })
  );
  return botellas.filter(Boolean);
}

export default function Tienda({ contratos }) {
  const config = useConfig();
  const chainId = contratos.chainId;
  const { address, chainId: redDeLaWallet } = useAccount();
  const [aviso, setAviso] = useState(null); // { tipo: "espera" | "error" | "ok", texto }
  const [recibo, setRecibo] = useState(null);
  const ocupado = aviso?.tipo === "espera";

  const vinpay = { address: contratos.vinpay, abi: vinpayAbi };
  const enVenta = useQuery({
    queryKey: ["enVenta", contratos.gateway],
    queryFn: () => leerEnVenta(config, contratos),
    refetchInterval: 10_000,
  });
  const cuenta = useQuery({
    queryKey: ["cuenta", contratos.gateway, address],
    enabled: Boolean(address),
    refetchInterval: 10_000,
    queryFn: async () => {
      const [saldo, conKYC] = await Promise.all([
        readContract(config, { ...vinpay, functionName: "balanceOf", args: [address] }),
        readContract(config, {
          address: contratos.vinToken,
          abi: vinTokenAbi,
          functionName: "esAprobada",
          args: [address],
        }),
      ]);
      return { saldo, conKYC };
    },
  });

  // Simular primero evita pagar gas por una transacción que va a fallar, y dice el motivo
  async function enviar(llamada, texto) {
    setAviso({ tipo: "espera", texto: `${texto}: confirmá en tu wallet…` });
    const { request } = await simulateContract(config, { ...llamada, account: address, chainId });
    const hash = await writeContract(config, request);
    setAviso({ tipo: "espera", texto: `${texto}: esperando a la blockchain…` });
    const resultado = await waitForTransactionReceipt(config, { hash, chainId });
    if (resultado.status !== "success") throw new Error("La blockchain rechazó la transacción.");
    return resultado;
  }

  async function operar(accion) {
    setRecibo(null);
    setAviso({ tipo: "espera", texto: "Preparando la operación…" });
    try {
      if (redDeLaWallet !== chainId) await switchChain(config, { chainId });
      setAviso({ tipo: "ok", texto: await accion() });
    } catch (error) {
      setAviso({ tipo: "error", texto: explicar(error) });
    }
    enVenta.refetch();
    cuenta.refetch();
  }

  const reclamar = () =>
    operar(async () => {
      await enviar({ ...vinpay, functionName: "reclamar" }, "Pedido de VINPAY");
      return "Recibiste 100 VINPAY de prueba.";
    });

  const comprar = (botella) =>
    operar(async () => {
      const permiso = await readContract(config, {
        ...vinpay,
        functionName: "allowance",
        args: [address, contratos.gateway],
      });
      if (permiso < botella.precio) {
        // se autoriza el precio justo, no un monto ilimitado
        await enviar(
          { ...vinpay, functionName: "approve", args: [contratos.gateway, botella.precio] },
          "Paso 1 de 2, autorizar el pago"
        );
      }
      const resultado = await enviar(
        {
          address: contratos.gateway,
          abi: gatewayAbi,
          functionName: "payForPurchase",
          args: [botella.id, botella.precio], // el precio que se ve en pantalla es el máximo aceptado
        },
        "Paso 2 de 2, comprar"
      );
      const [pago] = parseEventLogs({ abi: gatewayAbi, eventName: "PagoLiquidado", logs: resultado.logs });
      const uri = await readContract(config, {
        address: contratos.recibos,
        abi: recibosAbi,
        functionName: "tokenURI",
        args: [pago.args.reciboId],
      });
      setRecibo({ ...(await (await fetch(uri)).json()), hash: resultado.transactionHash });
      return `La botella ${botella.serie} de ${botella.lote.datos.cantidad} es tuya.`;
    });

  function textoDelBoton(botella) {
    if (!address) return "Conectá tu wallet";
    if (botella.vendedor === address) return "La vendés vos";
    if (!cuenta.data) return "Cargando…";
    if (!cuenta.data.conKYC) return "Falta tu KYC";
    if (cuenta.data.saldo < botella.precio) return "Saldo insuficiente";
    return null;
  }

  return (
    <>
      <section className="cuenta">
        <ConnectButton showBalance={false} />
        {address && cuenta.data && (
          <>
            <span>
              Saldo: <strong>{enVinpay(cuenta.data.saldo)}</strong>
            </span>
            <button className="secundario" onClick={reclamar} disabled={ocupado}>
              Pedir 100 VINPAY de prueba
            </button>
            {!cuenta.data.conKYC && <span>Esta wallet no tiene el KYC aprobado: podés mirar, pero no comprar.</span>}
          </>
        )}
      </section>

      <div role="status" aria-live="polite">
        {aviso && <p className={`aviso ${aviso.tipo}`}>{aviso.texto}</p>}
      </div>

      {recibo && (
        <section className="recibo">
          <img src={recibo.image} alt="" width="140" height="140" />
          <div>
            <h2>{recibo.name}</h2>
            <p>{recibo.description}</p>
            <dl>
              {recibo.attributes.map(({ trait_type, value, display_type }) => (
                <div key={trait_type}>
                  <dt>{trait_type}</dt>
                  <dd>{display_type === "date" ? enFecha(value) : value}</dd>
                </div>
              ))}
              <div>
                <dt>Transacción</dt>
                <dd>{recibo.hash}</dd>
              </div>
            </dl>
          </div>
        </section>
      )}

      <h2>Botellas en venta</h2>
      {enVenta.isPending && <p>Leyendo la blockchain…</p>}
      {enVenta.isError && <p className="aviso error">No se pudo leer la blockchain.</p>}
      {enVenta.data?.length === 0 && <p>No hay botellas en venta.</p>}
      <ul className="botellas">
        {enVenta.data?.map((botella) => {
          const { lote, serie, precio, vendedor } = botella;
          const impedimento = textoDelBoton(botella);
          return (
            <li key={botella.id}>
              <h3>{lote.datos.vino}</h3>
              <p>
                {lote.datos.varietal} · Cosecha {lote.datos.cosecha}
              </p>
              <p>
                <strong>
                  Botella {serie} de {lote.datos.cantidad}
                </strong>
                <br />
                Quedan {lote.botellasVivas} sin retirar en el lote
              </p>
              <p>{vendedor === lote.bodega ? "Vende la bodega" : "Reventa de un coleccionista"}</p>
              <p className="precio">{enVinpay(precio)}</p>
              <button onClick={() => comprar(botella)} disabled={ocupado || impedimento !== null}>
                {impedimento ?? "Comprar"}
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
