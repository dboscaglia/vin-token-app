"use client";

import { useState } from "react";
import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BaseError, parseEventLogs, UserRejectedRequestError } from "viem";
import { useAccount, useConfig } from "wagmi";
import {
  readContract,
  simulateContract,
  switchChain,
  waitForTransactionReceipt,
  writeContract,
} from "wagmi/actions";
import { gatewayAbi, vinpayAbi, vinTokenAbi } from "./abis";
import { crearOrden } from "./acciones";
import { leerBotellas, rechazo } from "./blockchain";
import { Custodia, MisBotellas, PanelCava } from "./botellas";
import { MiCuenta, SinCuenta } from "./cuenta";
import { enFecha, enPesos, enVinpay } from "./formato";
import Orden from "./orden";
import Recibo, { leerRecibo, MisRecibos } from "./recibo";

// la misma cuenta que hace la API al crear la orden: para arriba, en centavos
const totalEnPesos = (precio, cotizacion) =>
  enPesos((precio * BigInt(Math.round(cotizacion * 100)) + 10n ** 18n - 1n) / 10n ** 18n);

const mensajes = {
  NoPublicada: () => "Esta botella ya no está en venta.",
  PrecioSuperaMaximo: ([precio, maximo]) =>
    `El precio subió a ${enVinpay(precio)} y habías aceptado hasta ${enVinpay(maximo)}. No se te cobró nada.`,
  DestinatarioSinKYC: () => "La wallet que recibe la botella no tiene la verificación de identidad (KYC) aprobada.",
  WalletSinKYC: () => "La wallet dueña de la botella tiene la verificación de identidad (KYC) suspendida.",
  NoEsElTitular: () => "Esta botella ya no es tuya.",
  NoEsLaCava: () => "Eso solo lo puede hacer la cava que guarda la botella.",
  CustodiaImpaga: ([, hasta]) => `La custodia está paga hasta el ${enFecha(hasta)}. Ponela al día para retirar la botella.`,
  CanjeYaAprobado: () => "La cava ya aprobó el canje, así que solo ella puede cancelarlo.",
  CanjeNoAprobado: () => "La cava todavía no aprobó el canje.",
  LoteConIncidencia: () => "La cava informó un problema en este lote y los retiros están frenados.",
  EnforcedPause: () => "Las operaciones están en pausa.",
  ERC721InsufficientApproval: () => "El vendedor retiró el permiso para vender esta botella.",
  ERC20InsufficientBalance: () => "No te alcanza el saldo de VINPAY.",
  DebeEsperar: ([desde]) =>
    `Ya reclamaste. Podés volver a pedir el ${enFecha(desde)}.`,
};

function explicar(error) {
  if (error instanceof BaseError) {
    if (error.walk((e) => e instanceof UserRejectedRequestError)) return "Cancelaste la operación en tu wallet.";
    const motivo = rechazo(error);
    if (motivo && mensajes[motivo.errorName]) return mensajes[motivo.errorName](motivo.args);
  }
  console.error(error);
  return error.shortMessage ?? error.message;
}

export default function Tienda({ contratos, ordenId, miCuenta }) {
  const config = useConfig();
  const queryClient = useQueryClient();
  const chainId = contratos.chainId;
  const { address, chainId: redDeLaWallet } = useAccount();
  const [aviso, setAviso] = useState(null); // { tipo: "espera" | "error" | "ok", texto }
  const [recibo, setRecibo] = useState(null);
  const ocupado = aviso?.tipo === "espera";
  const conPesos = Boolean(contratos.cotizacion); // la cotización viene de la API, que es la que cobra en pesos

  const vinpay = { address: contratos.vinpay, abi: vinpayAbi };
  const botellas = useQuery({
    queryKey: ["botellas", contratos.gateway],
    queryFn: () => leerBotellas(config, contratos),
    refetchInterval: 10_000,
  });
  const enVenta = botellas.data?.filter(({ precio }) => precio > 0n);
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

  // Las compras en pesos van a la wallet conectada; sin una habilitada, a la que guarda la plataforma
  const usaMiCuenta = Boolean(miCuenta) && !cuenta.data?.conKYC;

  // Simular primero evita pagar gas por una transacción que va a fallar, y dice el motivo
  async function enviar(llamada, texto) {
    setAviso({ tipo: "espera", texto: `${texto}: confirmá en tu wallet…` });
    const { request } = await simulateContract(config, { ...llamada, account: address, chainId });
    const hash = await writeContract(config, request);
    setAviso({ tipo: "espera", texto: `${texto}: esperando a la blockchain…` });
    // en una red pública responde más de un nodo: con otro bloque, el próximo paso ya ve este
    const confirmations = chainId === 31337 ? 1 : 2;
    const resultado = await waitForTransactionReceipt(config, { hash, chainId, confirmations });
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
    queryClient.invalidateQueries();
  }

  async function autorizarPago(monto, texto = "Autorizar el pago") {
    const permiso = await readContract(config, {
      ...vinpay,
      functionName: "allowance",
      args: [address, contratos.gateway],
    });
    // se autoriza el monto justo, no uno ilimitado
    if (permiso < monto) await enviar({ ...vinpay, functionName: "approve", args: [contratos.gateway, monto] }, texto);
  }

  /** Envía una operación que cobra y muestra su recibo */
  async function cobrarCon(llamada, texto) {
    const resultado = await enviar(llamada, texto);
    const [pago] = parseEventLogs({ abi: gatewayAbi, eventName: "PagoLiquidado", logs: resultado.logs });
    setRecibo(await leerRecibo(config, contratos, pago.args.reciboId, resultado.transactionHash));
  }

  const reclamar = () =>
    operar(async () => {
      await enviar({ ...vinpay, functionName: "reclamar" }, "Pedido de VINPAY");
      return "Recibiste 100 VINPAY de prueba.";
    });

  const comprar = (botella) =>
    operar(async () => {
      await autorizarPago(botella.precio, "Paso 1 de 2, autorizar el pago");
      await cobrarCon(
        {
          address: contratos.gateway,
          abi: gatewayAbi,
          functionName: "payForPurchase",
          args: [botella.id, botella.precio], // el precio que se ve en pantalla es el máximo aceptado
        },
        "Paso 2 de 2, comprar"
      );
      return `La botella ${botella.serie} de ${botella.lote.datos.cantidad} es tuya.`;
    });

  async function pagarEnPesos(botella) {
    setRecibo(null);
    setAviso({ tipo: "espera", texto: "Creando la orden…" });
    const { checkout, error } = await crearOrden(botella.id, usaMiCuenta ? undefined : address);
    if (error) {
      setAviso({ tipo: "error", texto: error });
      botellas.refetch();
    } else {
      window.location.href = checkout;
    }
  }

  function textoDelBoton(botella) {
    if (!address) return conPesos ? "Conectá tu wallet o creá una cuenta" : "Conectá tu wallet para comprar";
    if (botella.titular === address) return "La vendés vos";
    if (!cuenta.data) return "Cargando…";
    if (!cuenta.data.conKYC) return "Falta tu KYC";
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

      {miCuenta ? (
        <MiCuenta cuenta={miCuenta} botellas={botellas.data?.filter(({ titular }) => titular === miCuenta.wallet)} />
      ) : (
        conPesos && !address && <SinCuenta />
      )}

      <div role="status" aria-live="polite">
        {aviso && <p className={`aviso ${aviso.tipo}`}>{aviso.texto}</p>}
      </div>

      {recibo && <Recibo recibo={recibo} />}
      {ordenId && <Orden id={ordenId} contratos={contratos} />}

      {address && botellas.data && (
        <>
          <MisBotellas
            botellas={botellas.data.filter((b) => b.titular === address || b.solicitante === address)}
            {...{ contratos, ocupado, operar, enviar, autorizarPago, cobrarCon }}
          />
          <MisRecibos contratos={contratos} address={address} />
          {botellas.data.some(({ cava }) => cava === address) && (
            <PanelCava
              botellas={botellas.data.filter((b) => b.cava === address && b.titular === contratos.gateway)}
              {...{ contratos, ocupado, operar, enviar }}
            />
          )}
        </>
      )}

      <h2>Botellas en venta</h2>
      {miCuenta && (
        <p>
          Lo que pagues en pesos va a{" "}
          <strong>{usaMiCuenta ? "tu cuenta de Vin Token" : "la wallet que tenés conectada"}</strong>.
        </p>
      )}
      {botellas.isPending && <p>Leyendo la blockchain…</p>}
      {botellas.isError && <p className="aviso error">No se pudo leer la blockchain.</p>}
      {enVenta?.length === 0 && <p>No hay botellas en venta.</p>}
      <ul className="botellas">
        {enVenta?.map((botella) => {
          const { lote, serie, precio, titular, custodiaHasta } = botella;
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
              <p>{titular === lote.bodega ? "Vende la bodega" : "Reventa de un coleccionista"}</p>
              <Custodia hasta={custodiaHasta} />
              <p className="precio">{enVinpay(precio)}</p>
              {conPesos && <p>{totalEnPesos(precio, contratos.cotizacion)}</p>}
              <div className="botones">
                {!impedimento && (
                  <button onClick={() => comprar(botella)} disabled={ocupado || cuenta.data.saldo < precio}>
                    {cuenta.data.saldo < precio ? "No te alcanzan los VINPAY" : "Comprar con VINPAY"}
                  </button>
                )}
                {conPesos && (!impedimento || usaMiCuenta) && (
                  <button className="secundario" onClick={() => pagarEnPesos(botella)} disabled={ocupado}>
                    Pagar en pesos
                  </button>
                )}
                {impedimento && !usaMiCuenta && <button disabled>{impedimento}</button>}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
