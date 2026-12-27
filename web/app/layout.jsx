export const metadata = { title: "Vin Token" };

export default function Layout({ children }) {
  return (
    <html lang="es">
      <body style={{ fontFamily: "sans-serif", margin: "3rem" }}>{children}</body>
    </html>
  );
}
