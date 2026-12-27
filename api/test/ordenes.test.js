// Usa la base real en un esquema aparte, que se borra al final. Mercado Pago y la blockchain son de mentira
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import pg from "pg";
import { firmaValida } from "../mercadopago.js";
import { crearServicio, enCentavos, OrdenRechazada, TABLA } from "../ordenes.js";

const ESQUEMA = "prueba_ordenes";
const pool = new pg.Pool({ options: `-c search_path=${ESQUEMA}` });
const COMPRADOR = "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc";
const PRECIO = 150n * 10n ** 18n;

let pagos, reembolsos, compras, falla, servicio;

const mp = {
  crearCheckout: async ({ id }) => `http://checkout/${id}`,
  leerPago: async (id) => pagos[id],
  reembolsar: async (id) => reembolsos.push(String(id)),
};
const chain = {
  leerPrecio: async () => PRECIO,
  simularCompra: async () => {
    if (falla) throw falla;
  },
  enviarCompra: async (orden) => {
    if (falla) throw falla;
    compras.push(orden.id);
    return "0xhash";
  },
  esperar: async () => "ok",
  reciboDeOrden: async (id) => BigInt(compras.indexOf(id) + 1),
  motivoDelContrato: (error) => error.contrato ?? null,
};
const rechazo = (contrato) => Object.assign(new Error(contrato), { contrato });
const pagar = (id, orden, cambios) =>
  (pagos[id] = {
    id,
    status: "approved",
    currency_id: "ARS",
    transaction_amount: 225_000,
    external_reference: orden,
    ...cambios,
  });
const nueva = async () => (await servicio.crear({ tokenId: 7n, comprador: COMPRADOR })).id;
const estado = async (id) => (await servicio.leer(id)).estado;
const yaMismo = () => pool.query("update ordenes set reintentar_en = now()");

before(async () => {
  await pool.query(`drop schema if exists ${ESQUEMA} cascade; create schema ${ESQUEMA}`);
  await pool.query(TABLA);
});
after(async () => {
  await pool.query(`drop schema ${ESQUEMA} cascade`);
  await pool.end();
});
beforeEach(async () => {
  await pool.query("delete from ordenes");
  [pagos, reembolsos, compras, falla] = [{}, [], [], null];
  servicio = crearServicio({ pool, mp, chain, cotizacion: 1500 });
});

test("compra aprobada: queda liquidada con su recibo", async () => {
  const id = await nueva();
  assert.equal(await estado(id), "PENDING");
  pagar(1, id);
  await servicio.recibirPago("1");
  assert.equal(await estado(id), "PAID");
  await servicio.reconciliar();
  const orden = await servicio.leer(id);
  assert.equal(orden.estado, "SETTLED");
  assert.equal(orden.recibo_id, "1");
  assert.equal(orden.tx_hash, "0xhash");
  assert.deepEqual(reembolsos, []);
});

test("la cotización queda fija y el total se redondea para arriba", async () => {
  const id = await nueva();
  assert.equal((await servicio.leer(id)).centavos, "22500000");
  assert.equal(enCentavos(1n, 1500), 1n);
  assert.equal(enCentavos(10n ** 18n, 1500.55), 150055n);
});

test("pago rechazado: sigue pendiente y se puede volver a intentar", async () => {
  const id = await nueva();
  pagar(1, id, { status: "rejected" });
  await servicio.recibirPago("1");
  await servicio.reconciliar();
  assert.equal(await estado(id), "PENDING");
  assert.match((await servicio.leer(id)).detalle, /rechazó/);
  pagar(2, id);
  await servicio.recibirPago("2");
  await servicio.reconciliar();
  assert.equal(await estado(id), "SETTLED");
});

test("avisos repetidos y simultáneos: una sola compra", async () => {
  const id = await nueva();
  pagar(1, id);
  await Promise.all([1, 2, 3, 4].map(() => servicio.recibirPago("1")));
  await Promise.all([servicio.reconciliar(), servicio.reconciliar()]);
  await servicio.recibirPago("1");
  await servicio.reconciliar();
  assert.deepEqual(compras, [id]);
  assert.deepEqual(reembolsos, []);
});

test("dos pagos de la misma orden: el segundo se devuelve", async () => {
  const id = await nueva();
  pagar(1, id);
  pagar(2, id);
  await servicio.recibirPago("1");
  await servicio.recibirPago("2");
  await servicio.reconciliar();
  assert.equal(await estado(id), "SETTLED");
  assert.deepEqual(reembolsos, ["2"]);
});

for (const [caso, cambios] of [
  ["otro monto", { transaction_amount: 224_999.99 }],
  ["otra moneda", { currency_id: "BRL" }],
]) {
  test(`pagan ${caso}: se devuelve y no se compra`, async () => {
    const id = await nueva();
    pagar(1, id, cambios);
    await servicio.recibirPago("1");
    await servicio.reconciliar();
    assert.equal(await estado(id), "REFUNDED");
    assert.deepEqual(reembolsos, ["1"]);
    assert.deepEqual(compras, []);
  });
}

for (const motivo of ["PrecioSuperaMaximo", "NoPublicada", "DestinatarioSinKYC"]) {
  test(`el contrato rechaza por ${motivo}: se devuelve la plata`, async () => {
    const id = await nueva();
    pagar(1, id);
    await servicio.recibirPago("1");
    falla = rechazo(motivo);
    await servicio.reconciliar();
    assert.equal(await estado(id), "REFUNDED");
    assert.deepEqual(reembolsos, ["1"]);
  });
}

test("la blockchain no responde: no se reembolsa, se reintenta", async () => {
  const id = await nueva();
  pagar(1, id);
  await servicio.recibirPago("1");
  falla = new Error("sin conexión");
  await servicio.reconciliar();
  assert.equal(await estado(id), "PAID");
  falla = null;
  await yaMismo();
  await servicio.reconciliar();
  assert.equal(await estado(id), "SETTLED");
});

test("falta fondo: espera, y si no se resuelve devuelve la plata", async () => {
  const id = await nueva();
  pagar(1, id);
  await servicio.recibirPago("1");
  falla = rechazo("FondoInsuficiente");
  await servicio.reconciliar();
  assert.equal(await estado(id), "PAID");
  await pool.query("update ordenes set pagada = now() - interval '11 minutes', reintentar_en = now()");
  await servicio.reconciliar();
  assert.equal(await estado(id), "REFUNDED");
});

test("la API se cae después de comprar: no compra de nuevo ni reembolsa", async () => {
  const id = await nueva();
  pagar(1, id);
  await servicio.recibirPago("1");
  compras.push(id); // la compra se hizo, pero la base no se enteró
  falla = rechazo("OrdenYaLiquidada");
  await servicio.reconciliar();
  assert.equal(await estado(id), "SETTLED");
  assert.deepEqual(compras, [id]);
  assert.deepEqual(reembolsos, []);
});

test("el reembolso falla: se reintenta", async () => {
  const id = await nueva();
  pagar(1, id, { transaction_amount: 1 });
  await servicio.recibirPago("1");
  const caido = crearServicio({
    pool,
    chain,
    cotizacion: 1500,
    mp: { ...mp, reembolsar: () => Promise.reject(new Error("Mercado Pago no responde")) },
  });
  await caido.reconciliar();
  assert.equal(await estado(id), "FAILED");
  await yaMismo();
  await servicio.reconciliar();
  assert.equal(await estado(id), "REFUNDED");
});

test("no se crea una orden que el contrato rechazaría", async () => {
  falla = rechazo("DestinatarioSinKYC");
  await assert.rejects(nueva(), OrdenRechazada);
});

test("un pago de otra cosa se ignora", async () => {
  pagar(1, "otra-referencia");
  await servicio.recibirPago("1");
});

test("firma del aviso", () => {
  const clave = "secreto";
  const v1 = createHmac("sha256", clave).update("id:123;request-id:abc;ts:1742505638683;").digest("hex");
  const aviso = { firma: `ts=1742505638683,v1=${v1}`, requestId: "abc", pagoId: "123" };
  assert.equal(firmaValida(aviso, clave), true);
  assert.equal(firmaValida({ ...aviso, pagoId: "124" }, clave), false);
  assert.equal(firmaValida(aviso, "otro secreto"), false);
  assert.equal(firmaValida({ ...aviso, firma: "ts=1,v1=corta" }, clave), false);
  assert.equal(firmaValida({ pagoId: "123" }, clave), false);
});
