"use server";

// Corren en el servidor de la página, que es el único que habla con la API
async function pedir(ruta, opciones) {
  try {
    const res = await fetch(`${process.env.API_URL}${ruta}`, { cache: "no-store", ...opciones });
    return await res.json();
  } catch {
    return { error: "No se pudo conectar con el servidor. Probá de nuevo." };
  }
}

export async function crearOrden(tokenId, comprador) {
  return pedir("/ordenes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tokenId: String(tokenId), comprador }),
  });
}

export async function leerOrden(id) {
  return pedir(`/ordenes/${encodeURIComponent(id)}`);
}
