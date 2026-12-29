import { useEffect, useRef, useState } from "react";
import { Custodia } from "./botellas";
import { enVinpay } from "./formato";
import { Botella, datosDe } from "./vinos";

const textos = {
  "en-venta": "En venta",
  guardada: "Con dueño",
  canje: "En retiro",
  retirada: "Retirada",
};

function estadoDe(botella, gateway) {
  if (!botella) return "retirada";
  if (botella.titular === gateway) return "canje";
  return botella.precio > 0n ? "en-venta" : "guardada";
}

function Filtro({ nombre, opciones, valor, onCambiar }) {
  return (
    <label>
      {nombre}
      <select value={valor} onChange={(evento) => onCambiar(evento.target.value)}>
        <option value="">{nombre === "Región" ? "Todas" : "Todos"}</option>
        {opciones.map(([clave, texto]) => (
          <option key={clave} value={clave}>
            {texto}
          </option>
        ))}
      </select>
    </label>
  );
}

const iguales = (valores) => [...new Set(valores)].sort().map((v) => [v, v]);

/** Un vino por lote, con todas sus botellas: las que faltan en la lista ya se retiraron */
export function Vinos({ botellas, gateway, onElegir }) {
  const [varietal, setVarietal] = useState("");
  const [region, setRegion] = useState("");
  const [tope, setTope] = useState("");
  const lotes = Object.values(Object.groupBy(botellas, ({ loteId }) => loteId)).map((delLote) => {
    const precios = delLote.map(({ precio }) => precio).filter((precio) => precio > 0n);
    const desde = precios.length ? precios.reduce((a, b) => (a < b ? a : b)) : null;
    return { delLote, lote: delLote[0].lote, desde, enVenta: precios.length, ...datosDe(delLote[0].lote) };
  });
  const visibles = lotes.filter(
    (v) =>
      (!varietal || v.lote.datos.varietal === varietal) &&
      (!region || v.region === region) &&
      (!tope || (v.desde !== null && v.desde <= BigInt(tope) * 10n ** 18n))
  );
  return (
    <>
      <div className="filtros">
        <Filtro
          nombre="Varietal"
          opciones={iguales(lotes.map(({ lote }) => lote.datos.varietal))}
          valor={varietal}
          onCambiar={setVarietal}
        />
        <Filtro nombre="Región" opciones={iguales(lotes.map((v) => v.region))} valor={region} onCambiar={setRegion} />
        <Filtro
          nombre="Precio"
          opciones={[100, 200, 300].map((n) => [String(n), `Hasta ${n} VINPAY`])}
          valor={tope}
          onCambiar={setTope}
        />
      </div>
      {visibles.length === 0 && <p role="status">Ningún vino coincide. Probá con otro precio o quitá un filtro.</p>}
      {visibles.map(({ delLote, lote, desde, enVenta, region, notas, crianza }) => {
        const { vino, varietal, cosecha, cantidad } = lote.datos;
        return (
          <article key={delLote[0].loteId} className="vino">
            <div className="pedestal">
              <Botella lote={lote} />
            </div>
            <div>
              <h3>{vino}</h3>
              <p className="origen">
                {varietal} {cosecha}, {region}
              </p>
              {notas && <p>{notas}</p>}
              <p>
                {crianza && `${crianza}. `}
                {lote.botellasVivas} de {cantidad} botellas siguen en la cava.
              </p>
              <p className="precio">{desde === null ? "Sin botellas en venta" : `Desde ${enVinpay(desde)}`}</p>
              <h4>{enVenta === 1 ? "Elegí tu botella: hay 1 en venta" : `Elegí tu botella: hay ${enVenta} en venta`}</h4>
              <ol className="numeros">
                {Array.from({ length: cantidad }, (_, i) => {
                  const botella = delLote.find(({ serie }) => serie === i + 1);
                  const estado = estadoDe(botella, gateway);
                  return (
                    <li key={i}>
                      <button className={estado} onClick={() => onElegir(botella.id)} disabled={!botella}>
                        <span className="numero">
                          <span className="oculto">Botella </span>
                          {i + 1}
                        </span>
                        <span>{estado === "en-venta" ? enVinpay(botella.precio) : textos[estado]}</span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </div>
          </article>
        );
      })}
    </>
  );
}

export function Ficha({ botella, contratos, enPesos, onCerrar, children }) {
  const dialogo = useRef(null);
  useEffect(() => dialogo.current.showModal(), []);
  const { id, serie, lote, precio, titular, cava, custodiaHasta } = botella;
  const { vino, varietal, cosecha, cantidad, hashCertificado } = lote.datos;
  const { region } = datosDe(lote);
  const duenio =
    titular === lote.bodega ? "La bodega" : titular === contratos.gateway ? "En depósito por un retiro" : titular;
  const datos = {
    Origen: region,
    Dueño: duenio,
    "Cava que la guarda": cava,
    "Huella del certificado": hashCertificado,
  };
  return (
    <dialog ref={dialogo} className="ficha" closedby="any" onClose={onCerrar} aria-labelledby="ficha-titulo">
      <div className="pedestal">
        <Botella lote={lote} serie={serie} />
      </div>
      <div className="ficha-datos">
        <button className="cerrar" onClick={() => dialogo.current.close()} aria-label="Cerrar la ficha">
          ✕
        </button>
        <h2 id="ficha-titulo">{vino}</h2>
        <p className="origen">
          {varietal} {cosecha}, botella {serie} de {cantidad}
        </p>
        <dl>
          {Object.entries(datos).map(([nombre, valor]) => (
            <div key={nombre}>
              <dt>{nombre}</dt>
              <dd>{valor}</dd>
            </div>
          ))}
        </dl>
        <Custodia hasta={custodiaHasta} />
        {contratos.chainId === 84532 && (
          <p>
            <a href={`https://base-sepolia.blockscout.com/token/${contratos.vinToken}/instance/${id}`}>
              Ver su historia en la blockchain
            </a>
          </p>
        )}
        {precio > 0n ? (
          <>
            <p className="precio">
              {enVinpay(precio)}
              {enPesos && <small>{enPesos}</small>}
            </p>
            {children}
          </>
        ) : (
          <p>{titular === contratos.gateway ? "Su dueño pidió retirarla de la cava." : "Su dueño no la puso en venta."}</p>
        )}
      </div>
    </dialog>
  );
}
