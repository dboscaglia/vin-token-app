// Datos que no están en el contrato. Se buscan por el nombre que sí guarda la blockchain.
// shortcut: están en la página, pasarlos a los JSON de IPFS cuando se publiquen
const vinos = {
  "Gran Reserva de la Bodega Demo": {
    imagen: "gran-reserva",
    region: "Luján de Cuyo, Mendoza",
    notas: "Ciruela, violetas y un fondo de tabaco. Es el vino de guarda de la casa: pide tiempo y una comida larga.",
    crianza: "18 meses en roble",
  },
  "Cabernet de la Cordillera": {
    imagen: "cabernet-cordillera",
    region: "Valle de Uco, Mendoza",
    notas: "Cassis, grafito y hierbas de montaña. Firme y fresco, con taninos finos.",
    crianza: "14 meses en roble",
  },
  "Torrontés de Cafayate": {
    imagen: "torrontes-cafayate",
    region: "Cafayate, Salta",
    notas: "Jazmín, cáscara de naranja y un final seco. Un blanco de altura para tomar joven.",
    crianza: "6 meses sobre lías",
  },
  "Syrah de la Pampa": {
    imagen: "syrah-pampa",
    region: "25 de Mayo, La Pampa",
    notas: "Mora, pimienta negra y un toque ahumado. Jugoso, de cuerpo medio y final especiado.",
    crianza: "10 meses en roble usado",
    numeroY: 1530,
  },
};
const sinDatos = { imagen: "gran-reserva", region: "Argentina" };

export const datosDe = (lote) => vinos[lote.datos.vino] ?? sinDatos;

/** La imagen de la botella con su número escrito en la etiqueta */
export function Botella({ lote, serie }) {
  const { imagen, numeroY = 1465 } = datosDe(lote);
  return (
    <svg className="botella" viewBox="0 0 540 1800" aria-hidden="true">
      <image href={`/${imagen}.webp`} width="540" height="1800" />
      {serie && (
        <text x="270" y={numeroY} textAnchor="middle" className={imagen}>
          N.º {serie}
        </text>
      )}
    </svg>
  );
}
