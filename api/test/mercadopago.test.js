// Con credenciales inventadas y sin salir a internet: solo mira qué se le pediría a Mercado Pago
import assert from "node:assert/strict";
import { test } from "node:test";

Object.assign(process.env, {
  MP_ACCESS_TOKEN: "credencial-inventada",
  MP_WEBHOOK_SECRET: "secreto-inventado",
  MP_URL_PUBLICA: "",
  TUNEL_URL: "http://tunel:2000",
});
const { crearCheckout } = await import("../mercadopago.js");
const pedido = { id: "abc", titulo: "Botella", centavos: 22500000, vence: new Date(0) };

test("con credenciales, Mercado Pago avisa y vuelve por el túnel", async (t) => {
  let enviado;
  t.mock.method(globalThis, "fetch", async (url, opciones) => {
    if (url === "http://tunel:2000/quicktunnel") return Response.json({ hostname: "algo.trycloudflare.com" });
    enviado = { url, ...JSON.parse(opciones.body) };
    return Response.json({ init_point: "https://checkout" });
  });
  assert.equal(await crearCheckout(pedido), "https://checkout");
  assert.equal(enviado.url, "https://api.mercadopago.com/checkout/preferences");
  assert.match(enviado.notification_url, /^https:\/\/algo\.trycloudflare\.com\/webhooks\/mercadopago/);
  assert.equal(enviado.back_urls.success, "https://algo.trycloudflare.com/volver?orden=abc");
  assert.equal(enviado.items[0].unit_price, 225000);
});

test("sin túnel no se crea el checkout, porque el pago nunca se confirmaría", async (t) => {
  for (const respuesta of [() => Promise.reject(new Error("no hay túnel")), async () => Response.json({ hostname: "" })]) {
    const falso = t.mock.method(globalThis, "fetch", respuesta);
    await assert.rejects(crearCheckout(pedido), /túnel/);
    falso.mock.restore();
  }
});
