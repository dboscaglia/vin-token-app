import { createHmac, timingSafeEqual } from "node:crypto";

// Con credenciales en .env se usa Mercado Pago; sin ellas, el simulador. El código es el mismo
const { MP_ACCESS_TOKEN, MP_WEBHOOK_SECRET, MP_NOTIFICATION_URL, MP_SIMULADO_URL, MP_SIMULADO_SECRETO, WEB_URL } =
  process.env;
const real = Boolean(MP_ACCESS_TOKEN);
if (real && !MP_WEBHOOK_SECRET) throw new Error("Falta MP_WEBHOOK_SECRET: sin él no se puede validar quién avisa");
const base = real ? "https://api.mercadopago.com" : MP_SIMULADO_URL;
const secreto = real ? MP_WEBHOOK_SECRET : MP_SIMULADO_SECRETO;
const avisarA = real ? MP_NOTIFICATION_URL : "http://api:4000/webhooks/mercadopago";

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
  const volver = `${WEB_URL}/?orden=${id}`;
  const preferencia = await llamar("/checkout/preferences", {
    idempotencia: id,
    cuerpo: {
      items: [{ id, title: titulo, quantity: 1, currency_id: "ARS", unit_price: centavos / 100 }],
      external_reference: id,
      binary_mode: true, // aprobado o rechazado, sin pagos pendientes
      expires: true,
      expiration_date_to: vence.toISOString().replace("Z", "+00:00"),
      ...(avisarA && { notification_url: avisarA }),
      // Mercado Pago solo acepta volver a direcciones https; el simulador, a cualquiera
      ...((!real || WEB_URL.startsWith("https://")) && {
        back_urls: { success: volver, failure: volver, pending: volver },
        auto_return: "approved",
      }),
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
