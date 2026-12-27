"use client";

import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useConfig } from "wagmi";
import { leerOrden } from "./acciones";
import { enPesos } from "./formato";
import Recibo, { leerRecibo } from "./recibo";

const estados = {
  PENDING: ["espera", "Esperando la confirmación de Mercado Pago…"],
  PAID: ["espera", "Pago recibido. Estamos comprando tu botella en la blockchain…"],
  SETTLED: ["ok", "¡Listo! La botella ya está a tu nombre."],
  FAILED: ["error", "No se pudo completar la compra. Estamos devolviendo tu dinero…"],
  REFUNDED: ["error", "No se pudo completar la compra y te devolvimos el dinero."],
};

export default function Orden({ id, contratos }) {
  const config = useConfig();
  const queryClient = useQueryClient();
  const { data: orden } = useQuery({
    queryKey: ["orden", id],
    queryFn: () => leerOrden(id),
    refetchInterval: ({ state }) =>
      state.data?.error || ["SETTLED", "REFUNDED"].includes(state.data?.estado) ? false : 2000,
  });
  const liquidada = orden?.estado === "SETTLED";
  const recibo = useQuery({
    queryKey: ["recibo", contratos.gateway, orden?.reciboId],
    enabled: liquidada,
    queryFn: () => leerRecibo(config, contratos, BigInt(orden.reciboId), orden.txHash),
  });

  useEffect(() => {
    if (liquidada) {
      queryClient.invalidateQueries({ queryKey: ["enVenta"] });
      queryClient.invalidateQueries({ queryKey: ["enCustodia"] });
    }
  }, [liquidada, queryClient]);

  if (!orden) return <p className="aviso">Buscando tu orden…</p>;
  if (orden.error) return <p className="aviso error">{orden.error}</p>;
  const [tipo, texto] = estados[orden.estado];
  return (
    <section>
      <h2>Tu compra en pesos</h2>
      <div role="status" aria-live="polite">
        <p className={`aviso ${tipo}`}>
          {texto} {orden.detalle}
        </p>
      </div>
      <p>
        Botella #{orden.tokenId} · Total {enPesos(orden.centavos)} · Cotización fijada: 1 USD ={" "}
        {enPesos(orden.cotizacion * 100)}
      </p>
      {recibo.data && <Recibo recibo={recibo.data} />}
      <p>
        <a href="/">Volver a la tienda</a>
      </p>
    </section>
  );
}
