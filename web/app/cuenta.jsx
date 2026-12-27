"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAccount, useConfig } from "wagmi";
import { readContract, signMessage } from "wagmi/actions";
import { vinTokenAbi } from "./abis";
import { entrar, registrar, retirar, salir } from "./acciones";

const campos = {
  nombre: ["Nombre y apellido", { autoComplete: "name" }],
  documento: ["DNI", { inputMode: "numeric" }],
  nacimiento: ["Fecha de nacimiento", { type: "date", autoComplete: "bday" }],
  email: ["Correo", { type: "email", autoComplete: "email" }],
};

function Formulario({ accion, boton, pedir, claveNueva }) {
  const router = useRouter();
  const [error, setError] = useState(null);
  const [ocupado, setOcupado] = useState(false);

  async function enviar(evento) {
    evento.preventDefault();
    setOcupado(true);
    setError(null);
    const resultado = await accion(Object.fromEntries(new FormData(evento.currentTarget)));
    setOcupado(false);
    if (resultado.error) setError(resultado.error);
    else router.refresh();
  }

  return (
    <form className="formulario" onSubmit={enviar}>
      {pedir.map((nombre) => (
        <label key={nombre}>
          {campos[nombre][0]}
          <input name={nombre} required {...campos[nombre][1]} />
        </label>
      ))}
      <label>
        Contraseña{claveNueva && " (10 caracteres o más)"}
        <input
          name="clave"
          type="password"
          required
          minLength={claveNueva ? 10 : undefined}
          autoComplete={claveNueva ? "new-password" : "current-password"}
        />
      </label>
      {error && (
        <p className="aviso error" role="alert">
          {error}
        </p>
      )}
      <button disabled={ocupado}>{ocupado ? "Un momento…" : boton}</button>
    </form>
  );
}

export function SinCuenta() {
  return (
    <section className="cuenta">
      <details>
        <summary>¿No tenés wallet? Creá una cuenta y pagá en pesos</summary>
        <p>
          La plataforma te guarda la botella en una wallet a tu nombre, y después la podés pasar a la tuya.{" "}
          <strong>Es una demo: usá datos inventados.</strong>
        </p>
        <Formulario
          accion={registrar}
          boton="Crear cuenta"
          pedir={["nombre", "documento", "nacimiento", "email"]}
          claveNueva
        />
      </details>
      <details>
        <summary>Ya tengo cuenta</summary>
        <Formulario accion={entrar} boton="Entrar" pedir={["email"]} />
      </details>
    </section>
  );
}

export function MiCuenta({ cuenta, contratos }) {
  const config = useConfig();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { address } = useAccount();
  const [aviso, setAviso] = useState(null);
  const vino = { address: contratos.vinToken, abi: vinTokenAbi };

  // shortcut: revisa todas las botellas una por una, pasar a la base de datos cuando haya cientos
  const botellas = useQuery({
    queryKey: ["enCustodia", contratos.gateway, cuenta.wallet],
    refetchInterval: 10_000,
    queryFn: async () => {
      const total = Number(await readContract(config, { ...vino, functionName: "totalEmitidas" }));
      const ids = Array.from({ length: total }, (_, i) => BigInt(i + 1));
      const titulares = await Promise.all(
        // una botella ya retirada de la cava no tiene titular, y el contrato responde con un error
        ids.map((id) => readContract(config, { ...vino, functionName: "ownerOf", args: [id] }).catch(() => null))
      );
      return ids.filter((_, i) => titulares[i] === cuenta.wallet);
    },
  });

  async function pasar(tokenId) {
    setAviso({ tipo: "espera", texto: "Firmá el mensaje en tu wallet. No cuesta nada." });
    try {
      // tiene que ser igual al mensaje de api/cuentas.js
      const message = `Vin Token: quiero recibir la botella #${tokenId}\nen mi wallet ${address}\ndesde mi cuenta ${cuenta.wallet}`;
      const firma = await signMessage(config, { account: address, message });
      setAviso({ tipo: "espera", texto: "Pasando la botella a tu wallet…" });
      const { error } = await retirar(String(tokenId), address, firma);
      setAviso(
        error
          ? { tipo: "error", texto: error }
          : { tipo: "ok", texto: `La botella #${tokenId} ya está en tu wallet ${address}.` }
      );
      queryClient.invalidateQueries();
    } catch {
      setAviso({ tipo: "error", texto: "No se firmó el mensaje, así que la botella sigue en tu cuenta." });
    }
  }

  return (
    <section>
      <h2>Mi cuenta</h2>
      <p>
        {cuenta.email} ·{" "}
        <button
          className="secundario"
          onClick={async () => {
            await salir();
            router.refresh();
          }}
        >
          Salir
        </button>
      </p>
      <p className="direccion">Wallet que te guarda la plataforma: {cuenta.wallet}</p>
      <div role="status" aria-live="polite">
        {aviso && <p className={`aviso ${aviso.tipo}`}>{aviso.texto}</p>}
      </div>
      {botellas.isError && <p className="aviso error">No se pudieron leer tus botellas.</p>}
      {botellas.data?.length === 0 && <p>Todavía no tenés botellas guardadas acá.</p>}
      <ul>
        {botellas.data?.map((id) => (
          <li key={id}>
            Botella #{String(id)}{" "}
            <button onClick={() => pasar(id)} disabled={!address || aviso?.tipo === "espera"}>
              {address ? "Pasar a mi wallet" : "Conectá tu wallet para llevártela"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
