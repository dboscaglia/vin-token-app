import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const cifrar = promisify(scrypt);

// Los datos personales quedan solo acá: a la blockchain va únicamente la dirección de la wallet
export const TABLAS = `
  create sequence if not exists indices_custodia;
  create table if not exists cuentas (
    indice integer primary key,           -- con este número y la frase secreta se calcula la clave de la wallet
    wallet text not null unique,
    email text not null unique,
    clave text not null,                  -- sal y hash, nunca la contraseña
    nombre text not null,
    documento text not null unique,
    nacimiento date not null,
    creada timestamptz not null default now()
  );
  create table if not exists sesiones (
    token text primary key,               -- hash del que tiene el navegador: leer la base no alcanza para entrar
    indice integer not null references cuentas,
    vence timestamptz not null
  )`;

export class PedidoInvalido extends Error {}

/** Lo que firma la wallet propia para demostrar que es de quien pide la botella */
export const mensajeDeRetiro = ({ tokenId, wallet, custodia }) =>
  `Vin Token: quiero recibir la botella #${tokenId}\nen mi wallet ${wallet}\ndesde mi cuenta ${custodia}`;

const resumen = (token) => createHash("sha256").update(token).digest("hex");

async function hashDeClave(clave, sal = randomBytes(16).toString("hex")) {
  return `${sal}:${(await cifrar(clave, sal, 64)).toString("hex")}`;
}

function esMayor(nacimiento) {
  const fecha = new Date(`${nacimiento}T00:00:00Z`);
  // la segunda condición descarta fechas que no existen, como el 31 de febrero
  if (Number.isNaN(fecha.getTime()) || fecha.toISOString().slice(0, 10) !== nacimiento) return false;
  fecha.setUTCFullYear(fecha.getUTCFullYear() + 18);
  return fecha <= new Date();
}

function validar({ email, clave, nombre, documento, nacimiento }) {
  const datos = {
    email: String(email ?? "").trim().toLowerCase(),
    clave: String(clave ?? ""),
    nombre: String(nombre ?? "").trim(),
    documento: String(documento ?? "").replace(/[.\s]/g, ""),
    nacimiento: String(nacimiento ?? ""),
  };
  if (!/^[^\s@]+@[^\s@]+$/.test(datos.email) || datos.email.length > 200)
    throw new PedidoInvalido("Revisá el correo.");
  if (datos.clave.length < 10 || datos.clave.length > 200)
    throw new PedidoInvalido("La contraseña tiene que tener entre 10 y 200 caracteres.");
  if (!datos.nombre || datos.nombre.length > 200) throw new PedidoInvalido("Falta el nombre.");
  if (!/^\d{7,9}$/.test(datos.documento)) throw new PedidoInvalido("Revisá el documento.");
  if (!esMayor(datos.nacimiento)) throw new PedidoInvalido("Hay que ser mayor de 18 años para comprar vino.");
  return datos;
}

export function crearCuentas({ pool, chain }) {
  // shortcut: cuenta los intentos en memoria, pasar a la base si hay más de una copia de la API
  const fallos = new Map();

  /** De a una operación por vez: todas usan la misma cuenta de la plataforma y sus transacciones van en orden */
  async function enTurno(accion) {
    const conexion = await pool.connect();
    try {
      await conexion.query("select pg_advisory_lock(hashtext('custodia'))");
      return await accion(conexion);
    } finally {
      conexion.release(true); // cerrar la conexión libera el turno, aunque la acción haya fallado
    }
  }

  async function abrirSesion(indice) {
    const token = randomBytes(32).toString("hex");
    await pool.query("delete from sesiones where vence < now()");
    await pool.query("insert into sesiones values ($1, $2, now() + interval '7 days')", [resumen(token), indice]);
    return { token };
  }

  // DECISIÓN: la verificación de identidad es simulada, se aprueba sola si los datos tienen buen formato.
  // En un producto real, acá responde un proveedor de KYC antes de aprobar la wallet.
  async function registrar(pedido) {
    const datos = validar(pedido);
    const clave = await hashDeClave(datos.clave);
    const indice = await enTurno(async (conexion) => {
      const repetida = await conexion.query("select 1 from cuentas where email = $1 or documento = $2", [
        datos.email,
        datos.documento,
      ]);
      if (repetida.rowCount) throw new PedidoInvalido("Ya hay una cuenta con ese correo o documento.");
      const { rows } = await conexion.query("select nextval('indices_custodia')::integer as indice");
      const { indice } = rows[0];
      const wallet = await chain.walletDeCustodia(indice);
      await chain.aprobarKYC(wallet);
      await conexion.query(
        `insert into cuentas (indice, wallet, email, clave, nombre, documento, nacimiento)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [indice, wallet, datos.email, clave, datos.nombre, datos.documento, datos.nacimiento]
      );
      return indice;
    });
    return abrirSesion(indice);
  }

  async function entrar({ email, clave }) {
    const correo = String(email ?? "").trim().toLowerCase();
    const previos = fallos.get(correo);
    const vigente = previos && Date.now() < previos.hasta;
    if (vigente && previos.cantidad >= 5)
      throw new PedidoInvalido("Demasiados intentos. Probá de nuevo en 15 minutos.");
    // se anota antes de comprobar, para que muchos intentos a la vez no esquiven el límite
    fallos.set(correo, { cantidad: vigente ? previos.cantidad + 1 : 1, hasta: Date.now() + 15 * 60_000 });

    const { rows } = await pool.query("select indice, clave from cuentas where email = $1", [correo]);
    const guardada = rows[0]?.clave ?? "sin-cuenta:";
    const probada = await hashDeClave(String(clave ?? "").slice(0, 201), guardada.split(":")[0]);
    if (probada.length !== guardada.length || !timingSafeEqual(Buffer.from(probada), Buffer.from(guardada)))
      throw new PedidoInvalido("El correo o la contraseña no coinciden.");
    fallos.delete(correo);
    return abrirSesion(rows[0].indice);
  }

  async function deSesion(token) {
    if (!token) return undefined;
    const { rows } = await pool.query(
      "select indice, wallet, email from sesiones join cuentas using (indice) where token = $1 and vence > now()",
      [resumen(token)]
    );
    return rows[0];
  }

  const salir = (token) => pool.query("delete from sesiones where token = $1", [resumen(token)]);

  /** Pasa la botella a la wallet propia. Se puede repetir si algo se corta: cada paso mira si ya está hecho */
  async function retirar(cuenta, { tokenId, wallet, firma }) {
    const mensaje = mensajeDeRetiro({ tokenId, wallet, custodia: cuenta.wallet });
    if (!(await chain.firmaDeWallet({ wallet, mensaje, firma })))
      throw new PedidoInvalido("La firma no corresponde a esa wallet.");
    return enTurno(async () => {
      const titular = await chain.titularDe(tokenId);
      if (titular === wallet) return { wallet };
      if (titular !== cuenta.wallet) throw new PedidoInvalido("Esa botella no está en tu cuenta.");
      if (!(await chain.tieneKYC(cuenta.wallet))) throw new PedidoInvalido("Tu cuenta tiene el KYC suspendido.");
      if (!(await chain.tieneKYC(wallet))) {
        if (await chain.fueRevocada(wallet)) throw new PedidoInvalido("Esa wallet tiene el KYC suspendido.");
        await chain.aprobarKYC(wallet);
      }
      await chain.enviarDesdeCustodia({ indice: cuenta.indice, custodia: cuenta.wallet, tokenId, wallet });
      return { wallet };
    });
  }

  return { registrar, entrar, deSesion, salir, retirar };
}
