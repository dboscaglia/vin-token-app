// Usa la base real en un esquema aparte, que se borra al final. La blockchain es de mentira
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import pg from "pg";
import { crearCuentas, mensajeDeRetiro, PedidoInvalido, TABLAS } from "../cuentas.js";

const ESQUEMA = "prueba_cuentas";
const pool = new pg.Pool({ options: `-c search_path=${ESQUEMA}` });
const PROPIA = "0x220158bA3fA558Ec0D3E30765B795ccabf0F76c0";
const ANA = {
  email: "ana@ejemplo.test",
  clave: "una clave larga",
  nombre: "Ana Prueba",
  documento: "30.111.222",
  nacimiento: "1990-05-10",
};
const BETO = { ...ANA, email: "beto@ejemplo.test", documento: "30111223" };

let aprobadas, revocadas, titulares, cuentas, falla;
const chain = {
  walletDeCustodia: async (indice) => `0xcustodia${indice}`,
  aprobarKYC: async (wallet) => {
    if (falla) throw falla;
    aprobadas.add(wallet);
  },
  tieneKYC: async (wallet) => aprobadas.has(wallet),
  fueRevocada: async (wallet) => revocadas.has(wallet),
  titularDe: async (tokenId) => titulares[tokenId],
  firmaDeWallet: async ({ wallet, mensaje, firma }) => firma === `${wallet}|${mensaje}`,
  enviarDesdeCustodia: async ({ tokenId, wallet }) => (titulares[tokenId] = wallet),
};
const firmar = (cuenta, tokenId, wallet = PROPIA) => ({
  tokenId,
  wallet,
  firma: `${wallet}|${mensajeDeRetiro({ tokenId, wallet, custodia: cuenta.wallet })}`,
});
const nueva = async (datos = ANA) => cuentas.deSesion((await cuentas.registrar(datos)).token);

before(async () => {
  await pool.query(`drop schema if exists ${ESQUEMA} cascade; create schema ${ESQUEMA}`);
  await pool.query(TABLAS);
});
after(async () => {
  await pool.query(`drop schema ${ESQUEMA} cascade`);
  await pool.end();
});
beforeEach(async () => {
  await pool.query("delete from sesiones; delete from cuentas");
  [aprobadas, revocadas, titulares, falla] = [new Set(), new Set(), {}, null];
  cuentas = crearCuentas({ pool, chain });
});

test("registrarse crea una wallet con KYC y abre la sesión", async () => {
  const { token } = await cuentas.registrar(ANA);
  const cuenta = await cuentas.deSesion(token);
  assert.equal(cuenta.email, ANA.email);
  assert.ok(aprobadas.has(cuenta.wallet));
  await cuentas.salir(token);
  assert.equal(await cuentas.deSesion(token), undefined);
});

test("la base no guarda la contraseña ni el token de la sesión", async () => {
  const { token } = await cuentas.registrar(ANA);
  const { rows } = await pool.query("select c::text || s::text as todo from cuentas c join sesiones s using (indice)");
  assert.ok(rows[0].todo.includes(ANA.email));
  assert.ok(!rows[0].todo.includes(ANA.clave));
  assert.ok(!rows[0].todo.includes(token));
});

test("una sesión vencida no sirve", async () => {
  const { token } = await cuentas.registrar(ANA);
  await pool.query("update sesiones set vence = now()");
  assert.equal(await cuentas.deSesion(token), undefined);
});

for (const [caso, cambios] of [
  ["menor de 18", { nacimiento: `${new Date().getUTCFullYear() - 17}-01-01` }],
  ["fecha que no existe", { nacimiento: "1990-02-31" }],
  ["contraseña corta", { clave: "corta" }],
  ["correo sin arroba", { email: "ana" }],
  ["documento con letras", { documento: "abc" }],
]) {
  test(`no acepta: ${caso}`, async () => {
    await assert.rejects(nueva({ ...ANA, ...cambios }), PedidoInvalido);
    assert.equal(aprobadas.size, 0);
  });
}

test("una sola cuenta por correo y por documento, aunque lleguen juntas", async () => {
  const intentos = await Promise.allSettled([nueva(), nueva(), nueva({ ...ANA, email: BETO.email })]);
  assert.equal(intentos.filter((i) => i.status === "fulfilled").length, 1);
  assert.equal(aprobadas.size, 1);
});

test("muchos registros juntos no se traban", async () => {
  const lote = Array.from({ length: 15 }, (_, i) => ({ ...ANA, email: `p${i}@ejemplo.test`, documento: `${40000000 + i}` }));
  const creadas = await Promise.all(lote.map(nueva));
  assert.equal(new Set(creadas.map((c) => c.wallet)).size, 15);
});

test("si la blockchain falla no queda una cuenta a medias", async () => {
  falla = new Error("sin conexión");
  await assert.rejects(nueva(), /sin conexión/);
  falla = null;
  assert.ok((await nueva()).wallet);
});

test("entrar: contraseña correcta, incorrecta y bloqueo a los 5 fallos", async () => {
  await nueva();
  assert.ok((await cuentas.entrar({ email: " ANA@ejemplo.test ", clave: ANA.clave })).token);
  await assert.rejects(cuentas.entrar({ email: "nadie@ejemplo.test", clave: ANA.clave }), /no coinciden/);
  await Promise.all(
    [1, 2, 3, 4, 5].map(() => assert.rejects(cuentas.entrar({ email: ANA.email, clave: "otra" }), /no coinciden/))
  );
  await assert.rejects(cuentas.entrar({ email: ANA.email, clave: ANA.clave }), /Demasiados/);
});

test("retirar: la botella pasa a la wallet propia, y repetirlo no molesta", async () => {
  const ana = await nueva();
  titulares[7] = ana.wallet;
  await cuentas.retirar(ana, firmar(ana, 7n));
  assert.equal(titulares[7], PROPIA);
  assert.ok(aprobadas.has(PROPIA));
  await cuentas.retirar(ana, firmar(ana, 7n));
});

test("retirar: rechaza botellas ajenas, firmas de otro pedido y wallets suspendidas", async () => {
  const ana = await nueva();
  const beto = await nueva(BETO);
  titulares[7] = ana.wallet;
  await assert.rejects(cuentas.retirar(beto, firmar(beto, 7n)), /no está en tu cuenta/);
  await assert.rejects(cuentas.retirar(ana, { ...firmar(ana, 5n), tokenId: 7n }), /firma/);
  await assert.rejects(cuentas.retirar(ana, firmar(beto, 7n)), /firma/);
  revocadas.add(PROPIA);
  await assert.rejects(cuentas.retirar(ana, firmar(ana, 7n)), /Esa wallet tiene el KYC suspendido/);
  aprobadas.delete(ana.wallet);
  await assert.rejects(cuentas.retirar(ana, firmar(ana, 7n)), /Tu cuenta tiene el KYC suspendido/);
  assert.equal(titulares[7], ana.wallet);
});
