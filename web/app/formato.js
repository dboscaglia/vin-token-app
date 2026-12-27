import { formatEther } from "viem";

export const enVinpay = (monto) => `${Number(formatEther(monto)).toLocaleString("es-AR")} VINPAY`;

export const enPesos = (centavos) =>
  (Number(centavos) / 100).toLocaleString("es-AR", { style: "currency", currency: "ARS" });

export const enFecha = (segundos) =>
  new Date(Number(segundos) * 1000).toLocaleString("es-AR", { dateStyle: "short", timeStyle: "short", hourCycle: "h23" });
