export const dynamic = "force-dynamic";

async function leerEstado() {
  try {
    const res = await fetch(`${process.env.API_URL}/health`, { cache: "no-store" });
    return await res.json();
  } catch {
    return { api: "error", db: "desconocido", storage: "desconocido", chain: "desconocido" };
  }
}

export default async function Home() {
  const estado = await leerEstado();
  return (
    <main>
      <h1>🍷 Vin Token</h1>
      <p>Vinos premium argentinos, una botella por token.</p>
      <ul>
        <li>API: {estado.api}</li>
        <li>Base de datos: {estado.db}</li>
        <li>Storage: {estado.storage}</li>
        <li>Blockchain local: {estado.chain}</li>
      </ul>
    </main>
  );
}
