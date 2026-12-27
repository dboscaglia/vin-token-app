import { randomUUID } from "node:crypto";

export const TABLA = `
  create table if not exists ordenes (
    id uuid primary key,
    token_id numeric(78, 0) not null,
    comprador text not null,
    precio numeric(78, 0) not null,        -- VINPAY con 18 decimales; es el máximo que acepta pagar el contrato
    cotizacion numeric(14, 2) not null,    -- pesos por dólar, fijada al crear la orden
    centavos bigint not null,              -- total en pesos, en centavos para no redondear
    estado text not null default 'PENDING'
      check (estado in ('PENDING', 'PAID', 'SETTLED', 'FAILED', 'REFUNDED')),
    mp_payment_id text unique,
    tx_hash text,
    recibo_id numeric(78, 0),
    detalle text,
    creada timestamptz not null default now(),
    pagada timestamptz,
    reintentar_en timestamptz not null default now()
  )`;

const VENCE_EN = 30 * 60_000;

export const motivos = {
  NoPublicada: "La botella ya no está en venta.",
  PrecioSuperaMaximo: "El vendedor subió el precio.",
  DestinatarioSinKYC: "La wallet que compra no tiene el KYC aprobado.",
  WalletSinKYC: "La wallet que vende tiene el KYC suspendido.",
  ERC721InsufficientApproval: "El vendedor retiró el permiso para vender esta botella.",
  // estos dos los puede resolver la plataforma, así que se reintenta un rato antes de devolver la plata
  FondoInsuficiente: "El fondo de la plataforma no alcanza para esta compra.",
  EnforcedPause: "Las operaciones están en pausa.",
};
const pasajeros = ["FondoInsuficiente", "EnforcedPause"];

export class OrdenRechazada extends Error {}

/** Redondea para arriba, para que la plataforma no pierda centavos */
export function enCentavos(precio, cotizacion) {
  const porDolar = BigInt(Math.round(cotizacion * 100));
  return (precio * porDolar + 10n ** 18n - 1n) / 10n ** 18n;
}

export function crearServicio({ pool, mp, chain, cotizacion, esperaPasajera = "10 minutes" }) {
  async function crear({ tokenId, comprador }) {
    const id = randomUUID();
    const precio = await chain.leerPrecio(tokenId);
    if (precio === 0n) throw new OrdenRechazada(motivos.NoPublicada);
    try {
      await chain.simularCompra({ id, comprador, tokenId, precio });
    } catch (error) {
      const motivo = motivos[chain.motivoDelContrato(error)];
      throw motivo ? new OrdenRechazada(motivo) : error;
    }
    const centavos = enCentavos(precio, cotizacion);
    const checkout = await mp.crearCheckout({
      id,
      titulo: `Vin Token: botella #${tokenId}`,
      centavos: Number(centavos),
      vence: new Date(Date.now() + VENCE_EN),
    });
    await pool.query(
      "insert into ordenes (id, token_id, comprador, precio, cotizacion, centavos) values ($1, $2, $3, $4, $5, $6)",
      [id, tokenId, comprador, precio, cotizacion, centavos]
    );
    return { id, checkout };
  }

  async function leer(id) {
    const { rows } = await pool.query("select * from ordenes where id = $1", [id]);
    return rows[0];
  }

  /** El aviso solo trae un número de pago: los datos se le preguntan siempre a Mercado Pago */
  async function recibirPago(pagoId) {
    const pago = await mp.leerPago(pagoId);
    const orden = /^[0-9a-f-]{36}$/.test(pago.external_reference ?? "") && (await leer(pago.external_reference));
    if (!orden) return;

    if (pago.status === "rejected") {
      await pool.query("update ordenes set detalle = $2 where id = $1 and estado = 'PENDING'", [
        orden.id,
        "Mercado Pago rechazó el pago. Podés intentar con otra tarjeta.",
      ]);
      return;
    }
    if (pago.status !== "approved") return;

    const montoCorrecto =
      pago.currency_id === "ARS" && Math.round(pago.transaction_amount * 100) === Number(orden.centavos);
    // el "where" deja pasar una sola vez, aunque lleguen dos avisos juntos
    const { rowCount } = await pool.query(
      `update ordenes set estado = $2, mp_payment_id = $3, detalle = $4, pagada = now()
       where id = $1 and estado = 'PENDING'`,
      [orden.id, montoCorrecto ? "PAID" : "FAILED", String(pago.id), montoCorrecto ? null : "El monto pagado no coincide."]
    );
    if (rowCount === 1) return;
    // la orden ya tenía otro pago: este segundo se devuelve
    if ((await leer(orden.id)).mp_payment_id !== String(pago.id)) await mp.reembolsar(pago.id);
  }

  const guardar = (id, { estado, detalle = null, reciboId = null }) =>
    pool.query(
      `update ordenes set estado = $2, detalle = $3, recibo_id = $4, reintentar_en = now() where id = $1`,
      [id, estado, detalle, reciboId]
    );

  async function liquidar(orden) {
    const compra = {
      id: orden.id,
      comprador: orden.comprador,
      tokenId: BigInt(orden.token_id),
      precio: BigInt(orden.precio),
    };
    // primero se espera la transacción que haya quedado a medias, para no comprar ni reembolsar de más
    if (orden.tx_hash) await chain.esperar(orden.tx_hash);
    let reciboId = await chain.reciboDeOrden(orden.id);
    if (reciboId === 0n) {
      let hash;
      try {
        hash = await chain.enviarCompra(compra);
      } catch (error) {
        const nombre = chain.motivoDelContrato(error);
        const esperar = pasajeros.includes(nombre) && !orden.vencida;
        if (!motivos[nombre] || esperar) throw error;
        return guardar(orden.id, { estado: "FAILED", detalle: motivos[nombre] });
      }
      await pool.query("update ordenes set tx_hash = $2 where id = $1", [orden.id, hash]);
      await chain.esperar(hash);
      reciboId = await chain.reciboDeOrden(orden.id);
      if (reciboId === 0n) throw new Error(`la transacción ${hash} no liquidó la orden`);
    }
    return guardar(orden.id, { estado: "SETTLED", reciboId });
  }

  /** Avanza todas las órdenes pagadas. Se puede cortar en cualquier punto y volver a empezar */
  async function reconciliar() {
    for (;;) {
      // reserva una orden por un minuto, para que dos copias de la API no tomen la misma
      const { rows } = await pool.query(
        `update ordenes set reintentar_en = now() + interval '1 minute'
         where id = (select id from ordenes where estado in ('PAID', 'FAILED') and reintentar_en <= now()
                     order by reintentar_en limit 1 for update skip locked)
         returning *, pagada < now() - $1::interval as vencida`,
        [esperaPasajera]
      );
      const orden = rows[0];
      if (!orden) return;
      try {
        if (orden.estado === "PAID") {
          await liquidar(orden);
        } else {
          await mp.reembolsar(orden.mp_payment_id);
          await guardar(orden.id, { estado: "REFUNDED", detalle: orden.detalle });
        }
      } catch (error) {
        console.error(`orden ${orden.id}:`, error.shortMessage ?? error.message);
        await pool.query("update ordenes set reintentar_en = now() + interval '5 seconds' where id = $1", [orden.id]);
      }
    }
  }

  return { crear, leer, recibirPago, reconciliar };
}
