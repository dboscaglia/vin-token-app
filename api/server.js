import express from "express";
import pg from "pg";

const app = express();
const pool = new pg.Pool({ connectionTimeoutMillis: 2000 }); // lee PGHOST, PGUSER, etc.
pool.on("error", (err) => console.error("Error de base:", err.message));

async function pedir(url, opciones) {
  const res = await fetch(url, { ...opciones, signal: AbortSignal.timeout(2000) });
  if (!res.ok) throw new Error(`${url} respondió ${res.status}`);
  return res;
}

const chequeos = {
  db: () => pool.query("select 1"),
  storage: () => pedir(`${process.env.STORAGE_URL}/healthz`),
  chain: async () => {
    const res = await pedir(process.env.CHAIN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
    });
    const { result } = await res.json();
    if (!result) throw new Error("la blockchain no devolvió su chainId");
  },
};

app.get("/health", async (req, res) => {
  const estado = { api: "ok" };
  await Promise.all(
    Object.entries(chequeos).map(async ([nombre, chequear]) => {
      try {
        await chequear();
        estado[nombre] = "ok";
      } catch (err) {
        console.error(`${nombre}:`, err.message);
        estado[nombre] = "error";
      }
    })
  );
  const todoBien = Object.values(estado).every((valor) => valor === "ok");
  res.status(todoBien ? 200 : 503).json(estado);
});

app.listen(4000, () => console.log("API en el puerto 4000"));
