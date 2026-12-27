import { cookies } from "next/headers";
import { baseSepoliaContratos } from "./base-sepolia";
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

const nombres = { vinpay: "VINPAY", vinToken: "VinToken", recibos: "ReceiptNFT", gateway: "PaymentGateway" };

// Sin API_URL (en Vercel), la tienda lee todo de Base Sepolia y no ofrece pagos en pesos
function SoloBlockchain() {
  return (
    <main>
      <h1>🍷 Vin Token</h1>
      <p>Vinos premium argentinos, una botella por token.</p>
      <p className="aviso">
        Demo académica en Base Sepolia, una red de prueba: ni el vino ni el dinero son reales. Las botellas se pueden ver
        sin wallet. Para comprar hace falta una wallet con la verificación de identidad (KYC) aprobada y algo de ETH de
        prueba para el gas.
      </p>
      <Proveedores
        red={{
          chainId: baseSepoliaContratos.chainId,
          rpc: process.env.CHAIN_RPC_PUBLICA ?? "https://sepolia.base.org",
          projectId: process.env.WALLETCONNECT_PROJECT_ID ?? "",
        }}
      >
        <Tienda contratos={baseSepoliaContratos} ordenId={null} miCuenta={null} />
      </Proveedores>
      <footer>
        <h2>Contratos verificados</h2>
        <ul>
          {Object.entries(nombres).map(([clave, nombre]) => (
            <li key={clave}>
              <a href={`https://base-sepolia.blockscout.com/address/${baseSepoliaContratos[clave]}`}>{nombre}</a>
            </li>
          ))}
        </ul>
      </footer>
    </main>
  );
}

export default async function Home({ searchParams }) {
  if (!process.env.API_URL) return <SoloBlockchain />;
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
