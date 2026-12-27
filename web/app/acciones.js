"use server";

import { cookies, headers } from "next/headers";

// Corren en el servidor de la página, que es el único que habla con la API
async function pedir(ruta, method = "GET", cuerpo) {
  const token = (await cookies()).get("sesion")?.value;
  try {
    const res = await fetch(`${process.env.API_URL}${ruta}`, {
      method,
      cache: "no-store",
      headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
      body: cuerpo && JSON.stringify(cuerpo),
    });
    return await res.json();
  } catch {
    return { error: "No se pudo conectar con el servidor. Probá de nuevo." };
  }
}

// El token va en una cookie que el código de la página no puede leer
async function guardarSesion({ token, error }) {
  if (error) return { error };
  (await cookies()).set("sesion", token, {
    httpOnly: true,
    sameSite: "lax",
    secure: (await headers()).get("x-forwarded-proto") === "https",
    maxAge: 7 * 24 * 60 * 60,
  });
  return {};
}

export async function registrar(datos) {
  return guardarSesion(await pedir("/cuentas", "POST", datos));
}

export async function entrar(datos) {
  return guardarSesion(await pedir("/sesiones", "POST", datos));
}

export async function salir() {
  await pedir("/sesiones", "DELETE");
  (await cookies()).delete("sesion");
}

export async function retirar(tokenId, wallet, firma) {
  return pedir("/retiros", "POST", { tokenId, wallet, firma });
}

/** Sin comprador, la botella va a la wallet de la cuenta con la que se entró */
export async function crearOrden(tokenId, comprador) {
  return pedir("/ordenes", "POST", { tokenId: String(tokenId), comprador });
}

export async function leerOrden(id) {
  return pedir(`/ordenes/${encodeURIComponent(id)}`);
}
