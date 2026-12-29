const pasos = [
  ["Elegís una botella", "Cada una tiene su número, su certificado y su precio. La pagás con VINPAY y recibís su token."],
  ["La cava la cuida", "La botella física sigue guardada en una cava certificada. La custodia se paga por mes."],
  ["La vendés o la regalás", "El vino no se mueve: cambia el dueño del token, y queda registrado."],
  ["La retirás cuando quieras", "La cava aprueba el retiro, te entrega la botella y el token se destruye."],
];

export default function Ayuda({ conPesos }) {
  return (
    <>
      <section id="como-funciona" className="pasos">
        <h2>De la cava a tu mesa</h2>
        <ol>
          {pasos.map(([titulo, texto]) => (
            <li key={titulo}>
              <h3>{titulo}</h3>
              <p>{texto}</p>
            </li>
          ))}
        </ol>
      </section>
      <section id="preguntas" className="preguntas">
        <h2>Preguntas frecuentes</h2>
        <details>
          <summary>¿Qué representa el token?</summary>
          <p>
            La titularidad de una botella identificada por lote y número de serie, en custodia certificada y canjeable
            por la botella física. No es una inversión ni promete rendimiento.
          </p>
        </details>
        <details>
          <summary>¿Necesito una wallet?</summary>
          <p>
            {conPesos
              ? "No. Podés crear una cuenta y pagar en pesos: la plataforma te guarda la botella y después la pasás a tu wallet."
              : "Para mirar, no. Para comprar hace falta una wallet con la verificación de identidad (KYC) aprobada y ETH de prueba para el gas."}
          </p>
        </details>
        <details>
          <summary>¿Por qué cada botella tiene su propio precio?</summary>
          <p>Porque cada una tiene su número y su dueño, y es el dueño quien decide a cuánto venderla.</p>
        </details>
        <details>
          <summary>¿Se puede retirar dos veces la misma botella?</summary>
          <p>No. Al entregarla, su token se destruye y ya nadie puede venderla ni volver a pedirla.</p>
        </details>
      </section>
    </>
  );
}
