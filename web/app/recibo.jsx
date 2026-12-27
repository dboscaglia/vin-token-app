import { readContract } from "wagmi/actions";
import { recibosAbi } from "./abis";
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
          <div>
            <dt>Transacción</dt>
            <dd>{recibo.hash}</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
