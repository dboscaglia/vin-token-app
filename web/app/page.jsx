import { cookies } from "next/headers";
import Proveedores from "./proveedores";
import Tienda from "./tienda";

export const dynamic = "force-dynamic";

async function pedir(ruta, headers) {
  try {
    const res = await fetch(`${process.env.API_URL}${ruta}`, { cache: "no-store", headers });
    return { ok: res.ok, datos: await res.json() };
  } catch {
    return { ok: false, datos: null };
  }
}

export default async function Home({ searchParams }) {
  const { orden } = await searchParams;
  const sesion = (await cookies()).get("sesion")?.value;
  const [salud, contratos, cuenta] = await Promise.all([
    pedir("/health"),
    pedir("/contratos"),
    sesion ? pedir("/cuenta", { Authorization: `Bearer ${sesion}` }) : { ok: false },
  ]);
  const estado = salud.datos ?? { api: "error" };
  return (
    <main>
      <h1>🍷 Vin Token</h1>
      <p>Vinos premium argentinos, una botella por token.</p>

      {contratos.ok ? (
        <Proveedores
          red={{
            chainId: contratos.datos.chainId,
            rpc: process.env.CHAIN_RPC_PUBLICA,
            projectId: process.env.WALLETCONNECT_PROJECT_ID ?? "",
          }}
        >
          <Tienda
            contratos={contratos.datos}
            ordenId={typeof orden === "string" ? orden : null}
            miCuenta={cuenta.ok ? cuenta.datos : null}
          />
        </Proveedores>
      ) : (
        <p className="aviso error">
          Los contratos todavía no están publicados. Ejecutá <code>docker compose up -d</code>, esperá unos segundos y
          recargá la página.
        </p>
      )}

      <footer>
        <h2>Estado de los servicios</h2>
        <ul>
          <li>API: {estado.api}</li>
          <li>Base de datos: {estado.db ?? "desconocido"}</li>
          <li>Storage: {estado.storage ?? "desconocido"}</li>
          <li>Blockchain local: {estado.chain ?? "desconocido"}</li>
          <li>Contratos: {estado.contratos ?? "desconocido"}</li>
        </ul>
      </footer>
    </main>
  );
}
