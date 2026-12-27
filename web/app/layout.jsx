import "./estilos.css";

export const metadata = { title: "Vin Token" };

export default function Layout({ children }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
