import express from "express";
import pg from "pg";
import { getAddress, isAddress, isHex } from "viem";
import * as chain from "./chain.js";
import { crearCuentas, PedidoInvalido, TABLAS } from "./cuentas.js";
import * as custodia from "./custodia.js";
import * as mp from "./mercadopago.js";
import { crearServicio, OrdenRechazada, TABLA } from "./ordenes.js";

const app = express();
app.use(express.json());
const pool = new pg.Pool({ connectionTimeoutMillis: 2000 }); // lee PGHOST, PGUSER, etc.
pool.on("error", (err) => console.error("Error de base:", err.message));

const cotizacion = Number(process.env.COTIZACION_ARS);
if (!(cotizacion > 0)) throw new Error("COTIZACION_ARS tiene que ser un número mayor que cero");
const ordenes = crearServicio({ pool, mp, chain, cotizacion });
const cuentas = crearCuentas({ pool, chain: custodia });

const chequeos = {
  db: () => pool.query("select 1"),
  storage: async () => {
    const res = await fetch(`${process.env.STORAGE_URL}/healthz`, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) throw new Error(`respondió ${res.status}`);
  },
  chain: () => chain.cliente.getChainId(),
  contratos: chain.leerContratos,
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

app.get("/contratos", async (req, res) => {
  try {
    res.json({ ...(await chain.leerContratos()), cotizacion });
  } catch (err) {
    console.error("contratos:", err.message);
    res.status(503).json({ error: "Los contratos no están publicados" });
  }
});

const tokenDe = (req) => req.get("authorization")?.replace(/^Bearer /, "");

async function conCuenta(req, res, next) {
  req.cuenta = await cuentas.deSesion(tokenDe(req));
  if (!req.cuenta) return res.status(401).json({ error: "Entrá a tu cuenta." });
  next();
}

app.post("/cuentas", async (req, res) => res.status(201).json(await cuentas.registrar(req.body ?? {})));
app.post("/sesiones", async (req, res) => res.status(201).json(await cuentas.entrar(req.body ?? {})));
app.delete("/sesiones", conCuenta, async (req, res) => {
  await cuentas.salir(tokenDe(req));
  res.json({});
});
app.get("/cuenta", conCuenta, (req, res) => res.json({ email: req.cuenta.email, wallet: req.cuenta.wallet }));

app.post("/retiros", conCuenta, async (req, res) => {
  const { tokenId, wallet, firma } = req.body ?? {};
  if (!/^\d{1,30}$/.test(tokenId) || !isAddress(wallet ?? "") || !isHex(firma))
    return res.status(400).json({ error: "Faltan la botella, la wallet o la firma." });
  res.json(await cuentas.retirar(req.cuenta, { tokenId: BigInt(tokenId), wallet: getAddress(wallet), firma }));
});

app.post("/ordenes", async (req, res) => {
  const { tokenId } = req.body ?? {};
  // sin una wallet propia, la botella va a la que la plataforma le guarda a esa cuenta
  const comprador = req.body?.comprador ?? (await cuentas.deSesion(tokenDe(req)))?.wallet;
  if (!/^\d{1,30}$/.test(tokenId) || !isAddress(comprador ?? ""))
    return res.status(400).json({ error: "Faltan la botella o la wallet." });
  try {
    res.status(201).json(await ordenes.crear({ tokenId: BigInt(tokenId), comprador }));
  } catch (err) {
    if (err instanceof OrdenRechazada) return res.status(409).json({ error: err.message });
    throw err;
  }
});

app.get("/ordenes/:id", async (req, res) => {
  const orden = /^[0-9a-f-]{36}$/.test(req.params.id) && (await ordenes.leer(req.params.id));
  if (!orden) return res.status(404).json({ error: "No existe esa orden." });
  const { id, token_id, precio, cotizacion, centavos, estado, tx_hash, recibo_id, detalle } = orden;
  res.json({ id, tokenId: token_id, precio, cotizacion, centavos, estado, txHash: tx_hash, reciboId: recibo_id, detalle });
});

async function recibirAviso(req, res) {
  const pagoId = req.query["data.id"];
  const valida = mp.firmaValida({ firma: req.get("x-signature"), requestId: req.get("x-request-id"), pagoId });
  if (!valida) return res.status(401).end();
  // si algo falla responde 500, y Mercado Pago vuelve a avisar más tarde
  if (req.query.type === "payment") await ordenes.recibirPago(pagoId);
  res.status(200).end();
  avanzar();
}
app.post("/webhooks/mercadopago", recibirAviso);

// Lo único que se ve desde internet cuando el túnel está prendido: el aviso de pago y la vuelta a la tienda
const puerta = express();
puerta.post("/webhooks/mercadopago", recibirAviso);
puerta.get("/volver", (req, res) => res.redirect(`${process.env.WEB_URL}/?orden=${encodeURIComponent(req.query.orden)}`));

function responderError(err, req, res, next) {
  if (err instanceof PedidoInvalido) return res.status(409).json({ error: err.message });
  console.error(`${req.method} ${req.path}:`, err.message);
  res.status(err.status ?? 500).json({ error: "No se pudo completar el pedido. Probá de nuevo." });
}
app.use(responderError);
puerta.use(responderError);

let avanzando = false;
async function avanzar() {
  if (avanzando) return;
  avanzando = true;
  try {
    await ordenes.reconciliar();
  } catch (err) {
    console.error("reconciliar:", err.message);
  } finally {
    avanzando = false;
  }
}

await pool.query(TABLA);
await pool.query(TABLAS);
setInterval(avanzar, 5000);
app.listen(4000, () => console.log("API en el puerto 4000"));
puerta.listen(4001);
