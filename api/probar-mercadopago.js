// Comprueba que las credenciales de prueba sirvan para crear un checkout. No cobra nada
const { MP_ACCESS_TOKEN } = process.env;
if (!MP_ACCESS_TOKEN) {
  console.log("Falta MP_ACCESS_TOKEN en el archivo .env");
  process.exit(1);
}

const res = await fetch("https://api.mercadopago.com/checkout/preferences", {
  method: "POST",
  headers: { Authorization: `Bearer ${MP_ACCESS_TOKEN}`, "Content-Type": "application/json" },
  body: JSON.stringify({
    items: [{ title: "Prueba de conexión", quantity: 1, currency_id: "ARS", unit_price: 100 }],
    external_reference: "prueba-de-conexion",
  }),
  signal: AbortSignal.timeout(10_000),
});
const respuesta = await res.json().catch(() => ({}));
if (res.ok && respuesta.init_point) {
  console.log("Funciona: Mercado Pago aceptó las credenciales y creó un checkout de prueba.");
} else {
  console.log(`No funcionó. Mercado Pago respondió ${res.status}: ${respuesta.message ?? "sin detalle"}`);
  process.exitCode = 1;
}
