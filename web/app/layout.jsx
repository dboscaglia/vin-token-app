import { Rosario, Unna } from "next/font/google";
import "./estilos.css";

// las dos son de Omnibus-Type, una fundidora tipográfica argentina
const titulos = Unna({ subsets: ["latin"], weight: "400", variable: "--titulos" });
const texto = Rosario({ subsets: ["latin"], variable: "--texto" });

export const metadata = {
  title: "Vin Token: vinos guardados en cava, un token por botella",
  description: "Comprá una botella numerada de vino argentino, dejala en la cava y vendela, regalala o retirala cuando quieras.",
};

export default function Layout({ children }) {
  return (
    <html lang="es" className={`${titulos.variable} ${texto.variable}`}>
      <body>{children}</body>
    </html>
  );
}
