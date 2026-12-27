import Proveedores from "./proveedores";
import Tienda from "./tienda";

export const dynamic = "force-dynamic";

async function pedir(ruta) {
  try {
    const res = await fetch(`${process.env.API_URL}${ruta}`, { cache: "no-store" });
    return { ok: res.ok, datos: await res.json() };
  } catch {
    return { ok: false, datos: null };
  }
}

export default async function Home({ searchParams }) {
  const { orden } = await searchParams;
  const [salud, contratos] = await Promise.all([pedir("/health"), pedir("/contratos")]);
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
          <Tienda contratos={contratos.datos} ordenId={typeof orden === "string" ? orden : null} />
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
