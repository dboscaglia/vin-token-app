// Arma un JSON por botella en metadata/lotes/<lote>/<serie>.json. Uso: node metadata/generar.js <CID de imagenes>
// Todo lo que va acá queda público para siempre: solo datos del vino, nunca de personas.
const fs = require("node:fs");
const path = require("node:path");

const cid = process.argv[2];
if (!/^baf[a-z2-7]+$/.test(cid ?? "")) throw new Error("falta el CID de la carpeta de imágenes (empieza con baf)");

// En el mismo orden en que se cargaron en la blockchain. El hash y el ingreso salen de Base Sepolia.
const lotes = [
  {
    vino: "Gran Reserva de la Bodega Demo", imagen: "gran-reserva", varietal: "Malbec", cosecha: 2018, cantidad: 12,
    region: "Luján de Cuyo, Mendoza", ingreso: "2026-12-27",
    hash: "0x6034cb9c7c421853cc9b8f50c1fffccc115717cecfc0b6b0cda1b2f5b30f7246",
  },
  {
    vino: "Cabernet de la Cordillera", imagen: "cabernet-cordillera", varietal: "Cabernet Sauvignon", cosecha: 2019,
    cantidad: 6, region: "Valle de Uco, Mendoza", ingreso: "2026-12-28",
    hash: "0xae62b148066707242beb54c0537b09d46fb58efce4b9606393990b7373cd74f3",
  },
  {
    vino: "Torrontés de Cafayate", imagen: "torrontes-cafayate", varietal: "Torrontés", cosecha: 2023, cantidad: 6,
    region: "Cafayate, Salta", ingreso: "2026-12-28",
    hash: "0x78d203dcec58f57240c14f469a95007899486be146e2e707adb740e205cd80aa",
  },
  {
    vino: "Syrah de la Pampa", imagen: "syrah-pampa", varietal: "Syrah", cosecha: 2021, cantidad: 6,
    region: "25 de Mayo, La Pampa", ingreso: "2026-12-28",
    hash: "0x683d37803d029757d34f4338522bd35b0f144916d71082d2de544ad26bb6bfac",
  },
];

lotes.forEach((l, i) => {
  const carpeta = path.join(__dirname, "lotes", String(i + 1));
  fs.mkdirSync(carpeta, { recursive: true });
  for (let serie = 1; serie <= l.cantidad; serie++) {
    const categoria = serie === 1 ? "Apertura" : serie === l.cantidad ? "Cierre" : "Estándar";
    const datos = {
      Bodega: "Bodega Demo",
      Varietal: l.varietal,
      Cosecha: String(l.cosecha),
      Región: l.region,
      Tamaño: "750 ml",
      Lote: String(i + 1),
      Serie: `${serie} de ${l.cantidad}`,
      Categoría: categoria,
      "Botellas vivas del lote": String(l.cantidad),
      Cava: "Cava Demo, Mendoza",
      "Fecha de ingreso": l.ingreso,
      "Estado de custodia": "En custodia",
      "Temperatura de guarda": "10 a 16 °C",
      "Humedad de guarda": "60 a 80 %",
      "Máximo fuera de cava": categoria === "Estándar" ? "6 horas" : "3 horas",
      "Hash del certificado": l.hash,
      Versión: "1",
    };
    const json = {
      name: `${l.vino}, botella ${serie} de ${l.cantidad}`,
      description:
        "Titularidad de una botella en custodia certificada, canjeable por la botella física. No es una inversión ni " +
        "promete rendimiento. Vino de ejemplo para un trabajo académico: la botella no existe.",
      image: `ipfs://${cid}/${l.imagen}.png`,
      attributes: Object.entries(datos).map(([trait_type, value]) => ({ trait_type, value })),
    };
    fs.writeFileSync(path.join(carpeta, `${serie}.json`), JSON.stringify(json, null, 2) + "\n");
  }
});
