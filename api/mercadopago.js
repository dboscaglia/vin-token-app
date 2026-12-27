import { createHmac, timingSafeEqual } from "node:crypto";

// Con credenciales en .env se usa Mercado Pago; sin ellas, el simulador. El código es el mismo
const { MP_ACCESS_TOKEN, MP_WEBHOOK_SECRET, MP_URL_PUBLICA, TUNEL_URL, MP_SIMULADO_URL, MP_SIMULADO_SECRETO, WEB_URL } =
  process.env;
// hacen falta las dos: sin el secreto no se puede saber si el aviso de un pago es de Mercado Pago
const real = Boolean(MP_ACCESS_TOKEN && MP_WEBHOOK_SECRET);
if (!real && !MP_SIMULADO_URL) throw new Error("Faltan MP_ACCESS_TOKEN y MP_WEBHOOK_SECRET");
console.log(real ? "Pagos en pesos con Mercado Pago" : "Pagos en pesos con el Mercado Pago simulado");
const base = real ? "https://api.mercadopago.com" : MP_SIMULADO_URL;
const secreto = real ? MP_WEBHOOK_SECRET : MP_SIMULADO_SECRETO;

/** Mercado Pago solo acepta direcciones https públicas, así que avisa y vuelve por el túnel */
async function direcciones(id) {
  if (!real) return { aviso: "http://api:4000/webhooks/mercadopago", vuelta: `${WEB_URL}/?orden=${id}` };
  const publica = MP_URL_PUBLICA || (await direccionDelTunel());
  // source_news evita los avisos del formato viejo, que no vienen firmados
  return {
    aviso: `${publica}/webhooks/mercadopago?source_news=webhooks`,
    vuelta: `${publica}/volver?orden=${id}`,
  };
}

// La dirección del túnel cambia cada vez que se prende, por eso se le pregunta a él
async function direccionDelTunel() {
  try {
    const res = await fetch(`${TUNEL_URL}/quicktunnel`, { signal: AbortSignal.timeout(3_000) });
    const { hostname } = await res.json();
    if (hostname) return `https://${hostname}`;
  } catch {}
  throw new Error("El túnel está apagado, y sin él Mercado Pago no puede avisar que se pagó");
}

async function llamar(ruta, { cuerpo, idempotencia } = {}) {
  const res = await fetch(`${base}${ruta}`, {
    method: cuerpo ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${MP_ACCESS_TOKEN}`,
      "Content-Type": "application/json",
      ...(idempotencia && { "X-Idempotency-Key": idempotencia }),
    },
    body: cuerpo && JSON.stringify(cuerpo),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Mercado Pago respondió ${res.status} en ${ruta}`);
  return res.json();
}

/** Crea el checkout y devuelve la dirección donde paga el comprador */
export async function crearCheckout({ id, titulo, centavos, vence }) {
  const { aviso, vuelta } = await direcciones(id);
  const preferencia = await llamar("/checkout/preferences", {
    idempotencia: id,
    cuerpo: {
      items: [{ id, title: titulo, quantity: 1, currency_id: "ARS", unit_price: centavos / 100 }],
      external_reference: id,
      binary_mode: true, // aprobado o rechazado, sin pagos pendientes
      expires: true,
      expiration_date_to: vence.toISOString().replace("Z", "+00:00"),
      notification_url: aviso,
      back_urls: { success: vuelta, failure: vuelta, pending: vuelta },
      auto_return: "approved",
    },
  });
  return preferencia.init_point;
}

export const leerPago = (pagoId) => llamar(`/v1/payments/${encodeURIComponent(pagoId)}`);

/** Reembolso total. Con la misma clave, repetirlo no devuelve la plata dos veces */
export const reembolsar = (pagoId) =>
  llamar(`/v1/payments/${encodeURIComponent(pagoId)}/refunds`, { idempotencia: `reembolso-${pagoId}`, cuerpo: {} });

/** Mercado Pago firma cada aviso con un secreto que solo conocen las dos partes */
export function firmaValida({ firma = "", requestId = "", pagoId }, clave = secreto) {
  const { ts, v1 } = Object.fromEntries(firma.split(",").map((parte) => parte.trim().split("=")));
  if (!ts || !v1 || !requestId || !pagoId) return false;
  const esperada = createHmac("sha256", clave).update(`id:${pagoId};request-id:${requestId};ts:${ts};`).digest("hex");
  // comparar en tiempo constante evita que se pueda adivinar la firma letra por letra
  return esperada.length === v1.length && timingSafeEqual(Buffer.from(esperada), Buffer.from(v1));
}
