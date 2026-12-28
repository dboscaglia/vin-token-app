import { useQuery } from "@tanstack/react-query";
import { useConfig } from "wagmi";
import { readContract } from "wagmi/actions";
import { recibosAbi } from "./abis";
import { siExiste } from "./blockchain";
import { enFecha } from "./formato";

export async function leerRecibo(config, contratos, reciboId, hash) {
  const uri = await readContract(config, {
    address: contratos.recibos,
    abi: recibosAbi,
    functionName: "tokenURI",
    args: [reciboId],
  });
  return { ...(await (await fetch(uri)).json()), hash };
}

export default function Recibo({ recibo }) {
  return (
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
          {recibo.hash && (
            <div>
              <dt>Transacción</dt>
              <dd>{recibo.hash}</dd>
            </div>
          )}
        </dl>
      </div>
    </section>
  );
}

// shortcut: revisa todos los recibos uno por uno, pasar a la base de datos cuando haya cientos
export function MisRecibos({ contratos, address }) {
  const config = useConfig();
  const leer = (functionName, ...args) =>
    readContract(config, { address: contratos.recibos, abi: recibosAbi, functionName, args });
  const recibos = useQuery({
    queryKey: ["recibos", contratos.recibos, address],
    refetchInterval: 10_000,
    queryFn: async () => {
      const ids = Array.from({ length: Number(await leer("totalRecibos")) }, (_, i) => BigInt(i + 1));
      const titulares = await Promise.all(ids.map((id) => siExiste(leer("ownerOf", id))));
      const mios = ids.filter((_, i) => titulares[i] === address);
      return Promise.all(mios.reverse().map((id) => leerRecibo(config, contratos, id)));
    },
  });
  const dato = (recibo, nombre) => recibo.attributes.find(({ trait_type }) => trait_type === nombre).value;
  return (
    <section>
      <h2>Mis recibos</h2>
      {recibos.isError && <p className="aviso error">No se pudieron leer tus recibos.</p>}
      {recibos.data?.length === 0 && <p>Todavía no tenés recibos en esta wallet.</p>}
      {recibos.data?.map((recibo) => (
        <details key={recibo.name}>
          <summary>
            {recibo.name} · {dato(recibo, "Concepto")} · {dato(recibo, "Monto (VINPAY)")} VINPAY ·{" "}
            {enFecha(dato(recibo, "Fecha"))}
          </summary>
          <Recibo recibo={recibo} />
        </details>
      ))}
    </section>
  );
}
