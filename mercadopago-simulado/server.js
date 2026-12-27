// Imita la parte de Mercado Pago que usa la API: crear un checkout, consultar un pago y reembolsarlo.
// shortcut: guarda todo en memoria y se pierde al reiniciar, alcanza para probar en local
import { createHmac, randomUUID } from "node:crypto";
import express from "express";

const { SECRETO, URL_PUBLICA } = process.env;
const preferencias = new Map();
const pagos = new Map();
let ultimoPago = Date.now(); // para no repetir números después de reiniciar

const app = express();
app.use(express.json());

app.post("/checkout/preferences", (req, res) => {
  const id = randomUUID();
  preferencias.set(id, req.body);
  res.status(201).json({ id, init_point: `${URL_PUBLICA}/checkout?pref_id=${id}` });
});

app.get("/v1/payments/:id", (req, res) => {
  const pago = pagos.get(req.params.id);
  if (!pago) return res.status(404).json({ message: "Payment not found" });
  res.json(pago);
});

app.post("/v1/payments/:id/refunds", (req, res) => {
  const pago = pagos.get(req.params.id);
  if (!pago) return res.status(404).json({ message: "Payment not found" });
  if (!req.get("x-idempotency-key")) return res.status(400).json({ message: "Falta X-Idempotency-Key" });
  pago.status = "refunded";
  console.log(`Pago ${pago.id} reembolsado`);
  res.status(201).json({ payment_id: pago.id, amount: pago.transaction_amount, status: "approved" });
});

async function avisar(url, pagoId, intento = 1) {
  const ts = Date.now();
  const requestId = randomUUID();
  const v1 = createHmac("sha256", SECRETO).update(`id:${pagoId};request-id:${requestId};ts:${ts};`).digest("hex");
  try {
    const res = await fetch(`${url}?data.id=${pagoId}&type=payment`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-signature": `ts=${ts},v1=${v1}`, "x-request-id": requestId },
      body: JSON.stringify({ type: "payment", action: "payment.created", data: { id: String(pagoId) } }),
    });
    console.log(`Aviso del pago ${pagoId}: la API respondió ${res.status}`);
    if (res.ok) return;
  } catch (error) {
    console.log(`Aviso del pago ${pagoId}: ${error.message}`);
  }
  if (intento < 20) setTimeout(() => avisar(url, pagoId, intento + 1), 5000);
}

const escapar = (texto) => String(texto).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function pagina(res, preferencia, id, mensaje = "") {
  const [item] = preferencia.items;
  const total = item.unit_price.toLocaleString("es-AR", { style: "currency", currency: "ARS" });
  res.send(`<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>Pago simulado</title><style>
body{font-family:system-ui,sans-serif;max-width:26rem;margin:3rem auto;padding:0 1rem;line-height:1.5;color:#222}
.aviso{background:#fff3cd;padding:.75rem 1rem;border-radius:.5rem}
.error{background:#fbe6e4;color:#8a1212;padding:.75rem 1rem;border-radius:.5rem}
.total{font-size:1.75rem;font-weight:700}
button{display:block;width:100%;margin:.75rem 0;padding:.8rem;font:inherit;border-radius:.5rem;border:1px solid #1f5fa8;background:#1f5fa8;color:#fff;cursor:pointer}
button.no{background:#fff;color:#1f5fa8}</style></head><body>
<p class="aviso"><strong>Simulación académica.</strong> Esto no es Mercado Pago y no se cobra dinero real.</p>
<h1>${escapar(item.title)}</h1><p class="total">${escapar(total)}</p>
${mensaje && `<p class="error" role="alert">${escapar(mensaje)}</p>`}
<form method="post" action="/checkout?pref_id=${id}">
<button name="resultado" value="approved">Pagar con tarjeta aprobada</button>
<button class="no" name="resultado" value="rejected">Pagar con tarjeta rechazada</button></form>
<p><a href="${escapar(preferencia.back_urls.failure)}">Volver a Vin Token sin pagar</a></p></body></html>`);
}

app.use("/checkout", (req, res, next) => {
  req.preferencia = preferencias.get(req.query.pref_id);
  if (!req.preferencia) return res.status(404).send("No existe ese checkout. Volvé a Vin Token y empezá de nuevo.");
  if (new Date(req.preferencia.expiration_date_to) < new Date())
    return res.status(410).send("Este checkout venció. Volvé a Vin Token y empezá de nuevo.");
  next();
});

app.get("/checkout", (req, res) => pagina(res, req.preferencia, req.query.pref_id));

app.post("/checkout", express.urlencoded({ extended: false }), (req, res) => {
  const { preferencia } = req;
  const status = req.body.resultado === "approved" ? "approved" : "rejected";
  const id = ++ultimoPago;
  pagos.set(String(id), {
    id,
    status,
    currency_id: preferencia.items[0].currency_id,
    transaction_amount: preferencia.items[0].unit_price,
    external_reference: preferencia.external_reference,
  });
  avisar(preferencia.notification_url, id);
  if (status === "approved") return res.redirect(303, preferencia.back_urls.success);
  pagina(res, preferencia, req.query.pref_id, "La tarjeta fue rechazada. Podés probar con otra.");
});

app.listen(5000, () => console.log("Mercado Pago simulado en el puerto 5000"));
