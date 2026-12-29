"use client";

import { useEffect, useState } from "react";
import { ConnectButton, useConnectModal } from "@rainbow-me/rainbowkit";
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
import Ayuda from "./ayuda";
import { leerBotellas, rechazo } from "./blockchain";
import { MisBotellas, PanelCava } from "./botellas";
import { MiCuenta, SinCuenta } from "./cuenta";
import { Ficha, Vinos } from "./estante";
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
  const [ficha, setFicha] = useState(null); // id de la botella abierta
  const { openConnectModal } = useConnectModal();
  const ocupado = aviso?.tipo === "espera";
  const conPesos = Boolean(contratos.cotizacion); // la cotización viene de la API, que es la que cobra en pesos

  const vinpay = { address: contratos.vinpay, abi: vinpayAbi };
  const botellas = useQuery({
    queryKey: ["botellas", contratos.gateway],
    queryFn: () => leerBotellas(config, contratos),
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

  useEffect(() => {
    if (recibo) document.getElementById("recibo").scrollIntoView();
  }, [recibo]);

  async function operar(accion) {
    setFicha(null); // la ficha taparía los avisos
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
    setFicha(null);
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

  function comprarCon(botella) {
    const puede = cuenta.data?.conKYC && botella.titular !== address;
    const alcanza = cuenta.data?.saldo >= botella.precio;
    return (
      <div className="botones">
        {puede && (
          <button onClick={() => comprar(botella)} disabled={ocupado || !alcanza}>
            {alcanza ? "Comprar con VINPAY" : "No te alcanzan los VINPAY"}
          </button>
        )}
        {conPesos && (puede || (usaMiCuenta && botella.titular !== address)) && (
          <button className="secundario" onClick={() => pagarEnPesos(botella)} disabled={ocupado}>
            Pagar en pesos
          </button>
        )}
        {address && !puede && !usaMiCuenta && (
          <button disabled>
            {botella.titular === address ? "La vendés vos" : cuenta.data ? "Falta tu KYC" : "Cargando…"}
          </button>
        )}
        {!address && !miCuenta && (
          <>
            <button
              onClick={() => {
                setFicha(null);
                openConnectModal?.();
              }}
            >
              Conectar wallet para comprar
            </button>
            {conPesos && (
              <a href="#cuenta" onClick={() => setFicha(null)}>
                Pagar en pesos sin wallet
              </a>
            )}
          </>
        )}
      </div>
    );
  }

  const elegida = botellas.data?.find(({ id }) => id === ficha);

  return (
    <>
      <header className="barra">
        <a href="/" className="marca">
          Vin Token
        </a>
        <nav aria-label="Principal">
          {(address || miCuenta) && <a href="#mi-cava">Mi cava</a>}
          <a href="#botellas">Vinos</a>
          <a href="#como-funciona">Cómo funciona</a>
          <a href="#preguntas">Preguntas</a>
        </nav>
        <ConnectButton showBalance={false} chainStatus="none" accountStatus="address" />
      </header>

      <main>
        {ordenId && <Orden id={ordenId} contratos={contratos} />}

        <section className="portada">
          <img src="/portada.webp" alt="Cuatro botellas de vino sobre un estante de madera, en una cava" />
          <div>
            <h1>Tu vino en la cava, tu nombre en la blockchain</h1>
            <p>
              Elegís una botella numerada y la cava la cuida. Es tuya para guardarla, venderla, regalarla o abrirla
              cuando quieras.
            </p>
            <a href="#botellas" className="boton">
              Ver los vinos
            </a>
            <p className="demo">Demo académica: ni el vino ni el dinero son reales.</p>
          </div>
        </section>

        {recibo && (
          <div id="recibo">
            <Recibo recibo={recibo} />
          </div>
        )}

        {(address || miCuenta) && (
          <div id="mi-cava" className="mi-cava">
            {address && cuenta.data && (
              <section className="cuenta">
                <span>
                  Saldo: <strong>{enVinpay(cuenta.data.saldo)}</strong>
                </span>
                <button className="secundario" onClick={reclamar} disabled={ocupado}>
                  Pedir 100 VINPAY de prueba
                </button>
                {!cuenta.data.conKYC && (
                  <span>Esta wallet no tiene el KYC aprobado: podés mirar, pero no comprar.</span>
                )}
              </section>
            )}
            {miCuenta && (
              <MiCuenta
                cuenta={miCuenta}
                botellas={botellas.data?.filter(({ titular }) => titular === miCuenta.wallet)}
              />
            )}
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
          </div>
        )}

        <section id="botellas">
          <h2>La cava</h2>
          {miCuenta && (
            <p>
              Lo que pagues en pesos va a{" "}
              <strong>{usaMiCuenta ? "tu cuenta de Vin Token" : "la wallet que tenés conectada"}</strong>.
            </p>
          )}
          {botellas.isPending && <p className="cargando">Leyendo la blockchain…</p>}
          {botellas.isError && (
            <p className="aviso error">No se pudo leer la blockchain. Probamos de nuevo en unos segundos.</p>
          )}
          {botellas.data && <Vinos botellas={botellas.data} gateway={contratos.gateway} onElegir={setFicha} />}
        </section>

        {conPesos && !address && !miCuenta && (
          <div id="cuenta">
            <SinCuenta />
          </div>
        )}

        <Ayuda conPesos={conPesos} />
      </main>

      <div role="status" aria-live="polite" className="avisos">
        {aviso && (
          <p className={`aviso ${aviso.tipo}`}>
            {aviso.texto}
            {!ocupado && (
              <button className="cerrar" onClick={() => setAviso(null)} aria-label="Cerrar el aviso">
                ✕
              </button>
            )}
          </p>
        )}
      </div>

      {elegida && (
        <Ficha
          key={elegida.id}
          botella={elegida}
          contratos={contratos}
          enPesos={conPesos && totalEnPesos(elegida.precio, contratos.cotizacion)}
          onCerrar={() => setFicha(null)}
        >
          {comprarCon(elegida)}
        </Ficha>
      )}
    </>
  );
}
