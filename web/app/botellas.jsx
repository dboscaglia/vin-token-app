import { useQuery } from "@tanstack/react-query";
import { isAddress, keccak256, toHex } from "viem";
import { useConfig } from "wagmi";
import { readContract } from "wagmi/actions";
import { gatewayAbi, vinTokenAbi } from "./abis";
import { enFecha, enVinpay } from "./formato";
import { Botella } from "./vinos";

const MES = 30 * 24 * 60 * 60;
// el orden de ReceiptNFT.Concepto
const REGALO = 3;
const CANJE = 4;

export function mesesAdeudados(custodiaHasta) {
  return Math.max(0, Math.ceil((Date.now() / 1000 - Number(custodiaHasta)) / MES));
}

export function Custodia({ hasta }) {
  return (
    <p className={mesesAdeudados(hasta) > 0 ? "debe" : undefined}>
      {mesesAdeudados(hasta) > 0 ? "Debe la custodia desde el " : "Custodia paga hasta el "}
      {enFecha(hasta)}
    </p>
  );
}

function Accion({ titulo, boton, ocupado, onEnviar, children }) {
  return (
    <details>
      <summary>{titulo}</summary>
      <form
        className="formulario"
        onSubmit={(evento) => {
          evento.preventDefault();
          onEnviar(evento.currentTarget.elements);
        }}
      >
        {children}
        <button disabled={ocupado}>{boton}</button>
      </form>
    </details>
  );
}

/** Botellas de la wallet conectada, con lo que su dueño puede hacer con cada una */
export function MisBotellas({ botellas, contratos, ocupado, operar, enviar, autorizarPago, cobrarCon }) {
  const config = useConfig();
  const gateway = { address: contratos.gateway, abi: gatewayAbi };
  const vino = { address: contratos.vinToken, abi: vinTokenAbi };
  const leer = (functionName, ...args) => readContract(config, { ...gateway, functionName, args });
  const cargos = useQuery({
    queryKey: ["cargos", contratos.gateway],
    queryFn: async () => {
      const [regalo, canje] = await Promise.all([leer("cargos", REGALO), leer("cargos", CANJE)]);
      return { regalo, canje };
    },
  });

  // El gateway solo puede mover la botella que el dueño le autorizó
  async function autorizarBotella({ id, autorizada }) {
    if (!autorizada)
      await enviar({ ...vino, functionName: "approve", args: [contratos.gateway, id] }, "Autorizar la botella");
  }

  const vender = (botella, precio) =>
    operar(async () => {
      await autorizarBotella(botella);
      await enviar({ ...gateway, functionName: "publicar", args: [botella.id, precio] }, "Poner en venta");
      return `La botella ${botella.serie} está en venta a ${enVinpay(precio)}.`;
    });

  const sacarDeVenta = (botella) =>
    operar(async () => {
      await enviar({ ...gateway, functionName: "despublicar", args: [botella.id] }, "Sacar de la venta");
      return `La botella ${botella.serie} ya no está en venta.`;
    });

  const regalar = (botella, hacia) =>
    operar(async () => {
      if (!isAddress(hacia)) throw new Error("Esa dirección no es válida. Copiala de nuevo, completa.");
      await autorizarPago(await leer("cargos", REGALO));
      await autorizarBotella(botella);
      await cobrarCon({ ...gateway, functionName: "regalar", args: [botella.id, hacia] }, "Regalar");
      return `Regalaste la botella ${botella.serie} a ${hacia}.`;
    });

  const pagarCustodia = (botella, meses) =>
    operar(async () => {
      const precio = await leer("precioCustodia", botella.cava);
      await autorizarPago(precio * BigInt(meses));
      await cobrarCon({ ...gateway, functionName: "pagarCustodia", args: [botella.id, meses] }, "Pagar la custodia");
      return `Pagaste ${meses} ${meses === 1 ? "mes" : "meses"} de custodia de la botella ${botella.serie}.`;
    });

  const pedirCanje = (botella) =>
    operar(async () => {
      await autorizarPago(await leer("cargos", CANJE));
      await autorizarBotella(botella);
      await enviar({ ...gateway, functionName: "solicitarCanje", args: [botella.id] }, "Pedir el canje");
      return "Pedido enviado. Ahora la cava tiene que aprobarlo.";
    });

  const completarCanje = (botella) =>
    operar(async () => {
      await cobrarCon({ ...gateway, functionName: "completarCanje", args: [botella.id] }, "Confirmar el retiro");
      return `Retiraste la botella ${botella.serie}. Su token se quemó y ya no se puede volver a vender.`;
    });

  const cancelarCanje = (botella) =>
    operar(async () => {
      const motivo = keccak256(toHex("cancelado por el titular"));
      await enviar({ ...gateway, functionName: "cancelarCanje", args: [botella.id, motivo] }, "Cancelar el canje");
      return "Cancelaste el canje. Recuperaste la botella y el cargo.";
    });

  return (
    <section>
      <h2>Mis botellas</h2>
      {botellas.length === 0 && <p>Todavía no tenés botellas en esta wallet.</p>}
      <ul className="botellas">
        {botellas.map((botella) => {
          const { id, serie, lote, precio, custodiaHasta, solicitante, titular, canjeAprobado } = botella;
          const adeudados = mesesAdeudados(custodiaHasta);
          return (
            <li key={id}>
              <Botella lote={lote} serie={serie} />
              <div>
                <h3>{lote.datos.vino}</h3>
                <p>
                  <strong>
                    Botella {serie} de {lote.datos.cantidad}
                  </strong>
                </p>
                <Custodia hasta={custodiaHasta} />
                {titular === contratos.gateway ? (
                  <div className="botones">
                    <p>{canjeAprobado ? "La cava aprobó el canje." : "Canje pedido: falta que la cava lo apruebe."}</p>
                    {canjeAprobado ? (
                      <button onClick={() => completarCanje(botella)} disabled={ocupado}>
                        Confirmar que la retiré
                      </button>
                    ) : (
                      <button className="secundario" onClick={() => cancelarCanje(botella)} disabled={ocupado}>
                        Cancelar el canje
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    {precio > 0n ? (
                      <div className="botones">
                        <p>En venta a {enVinpay(precio)}</p>
                        <button className="secundario" onClick={() => sacarDeVenta(botella)} disabled={ocupado}>
                          Sacar de la venta
                        </button>
                      </div>
                    ) : (
                      <Accion
                        titulo="Vender"
                        boton="Poner en venta"
                        ocupado={ocupado}
                        onEnviar={({ precio }) => vender(botella, BigInt(precio.valueAsNumber) * 10n ** 18n)}
                      >
                        <label>
                          Precio en VINPAY
                          <input name="precio" type="number" min="1" max="1000000" step="1" required />
                        </label>
                      </Accion>
                    )}
                    <Accion
                      titulo="Regalar"
                      boton="Regalar"
                      ocupado={ocupado}
                      onEnviar={({ hacia }) => regalar(botella, hacia.value.trim())}
                    >
                      <label>
                        Wallet de quien la recibe
                        <input name="hacia" placeholder="0x…" autoComplete="off" spellCheck="false" required />
                      </label>
                      <p>
                        Tiene que tener el KYC aprobado. {cargos.data && `El cargo es de ${enVinpay(cargos.data.regalo)}. `}
                        No se puede deshacer.
                      </p>
                    </Accion>
                    <Accion
                      titulo="Pagar la custodia"
                      boton="Pagar"
                      ocupado={ocupado}
                      onEnviar={({ meses }) => pagarCustodia(botella, meses.valueAsNumber)}
                    >
                      <label>
                        Meses
                        <input
                          name="meses"
                          type="number"
                          min="1"
                          max="24"
                          step="1"
                          defaultValue={Math.max(1, adeudados)}
                          required
                        />
                      </label>
                      <p>Primero se cubre lo que se debe. La cava recibe el 90 % y la plataforma el 10 %.</p>
                    </Accion>
                    <Accion
                      titulo="Pedir la botella física"
                      boton={adeudados > 0 ? "Primero pagá la custodia" : "Pedir el canje"}
                      ocupado={ocupado || adeudados > 0}
                      onEnviar={() => pedirCanje(botella)}
                    >
                      <p>
                        La botella y el cargo{cargos.data && ` de ${enVinpay(cargos.data.canje)}`} quedan en depósito hasta
                        que la cava responda. Al retirarla, su token se quema.
                      </p>
                    </Accion>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Solo lo ve la wallet de una cava. El contrato vuelve a comprobar que lo sea */
export function PanelCava({ botellas, contratos, ocupado, operar, enviar }) {
  const aprobar = (botella) =>
    operar(async () => {
      // shortcut: hash de los datos del pedido, cambiar por el hash del acta firmada cuando exista
      const hash = keccak256(toHex(`canje de la botella ${botella.id} para ${botella.solicitante}`));
      await enviar(
        { address: contratos.vinToken, abi: vinTokenAbi, functionName: "aprobarCanje", args: [botella.id, hash] },
        "Aprobar el canje"
      );
      return `Aprobaste el canje de la botella ${botella.serie}.`;
    });

  const rechazar = (botella) =>
    operar(async () => {
      const motivo = keccak256(toHex("rechazado por la cava"));
      await enviar(
        { address: contratos.gateway, abi: gatewayAbi, functionName: "cancelarCanje", args: [botella.id, motivo] },
        "Rechazar el canje"
      );
      return `Rechazaste el canje de la botella ${botella.serie}. Su dueño recuperó la botella y el cargo.`;
    });

  return (
    <section>
      <h2>Panel de la cava</h2>
      {botellas.length === 0 && <p>No hay pedidos de canje.</p>}
      <ul>
        {botellas.map((botella) => (
          <li key={botella.id} className="direccion">
            Botella {botella.serie} de {botella.lote.datos.cantidad}, para {botella.solicitante}{" "}
            {botella.canjeAprobado ? (
              "· aprobada, falta que la retire"
            ) : (
              <button onClick={() => aprobar(botella)} disabled={ocupado}>
                Aprobar
              </button>
            )}{" "}
            <button className="secundario" onClick={() => rechazar(botella)} disabled={ocupado}>
              Rechazar
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
