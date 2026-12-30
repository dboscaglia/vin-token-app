# Qué le falta a Vin Token para ir a mainnet

Los contratos funcionan, pero eso no alcanza para manejar dinero y botellas reales. Lo más difícil de resolver no está en
Solidity: está en quién tiene las claves, en la regulación y en comprobar que la botella existe.

## 1. Riesgos

| Riesgo | Cómo está hoy | Qué haría falta |
|---|---|---|
| Una sola clave administra todo | La cuenta administradora puede darse cualquier rol y pausar | Una multifirma 2 de 3 con personas distintas y una demora antes de cada cambio |
| Robo de la clave del relayer | Podría gastar el fondo de liquidez en compras que nadie pagó | Un fondo chico, un tope diario y la clave en un servicio seguro. El rol ya se puede quitar |
| Wallets de compradores sin wallet propia | Todas salen de una sola frase, guardada en la configuración | Un servicio de custodia de claves. Si esa frase se pierde o se filtra, afecta a todas esas botellas |
| Errores en los contratos | 98 pruebas, Slither y Aderyn ([auditoría](auditoria.md)) | Auditoría externa y un programa de recompensas |
| Los contratos no se pueden actualizar | Corregir algo obliga a publicar de nuevo | Un plan escrito para pausar, avisar y pasar las botellas al contrato nuevo |
| Una persona pierde su wallet | No hay forma de recuperar la botella | Un procedimiento de reemplazo con identidad comprobada, controlado por la multifirma |
| La botella se rompe, se roba o no existe | El contrato confía en lo que informa la cava | Contrato de depósito, seguro, inventarios de un tercero y un sello que muestre si se abrió |

El último es el límite de fondo de cualquier activo físico en una blockchain: la cadena prueba quién es el dueño del
token, no que la botella siga en la cava.

## 2. Costos

**El gas no es el problema en Base.** Una compra cuesta menos de un centavo de dólar, frente a una comisión de 1,80 por
una botella de 90. En Ethereum, con 20 gwei, el gas sería siete veces la comisión
([comparación completa](costos-de-gas.md)).

**Los costos que pesan están fuera de la cadena:**

- **Mercado Pago cobra su propia comisión**, y el modelo todavía no la descuenta. Si supera el 2 % que cobra la
  plataforma, cada venta en pesos da pérdida. Hay que sumarla al precio o subir la comisión, que tiene un tope del 10 %.
- **El tipo de cambio.** Entre que el comprador paga pesos y se repone el fondo, la diferencia la absorbe la plataforma.
  Hoy la cotización es un valor fijo de ejemplo.
- **El fondo de liquidez** es capital inmovilizado: tiene que alcanzar para las compras en pesos que todavía no se
  repusieron.
- **Auditoría, seguros, verificación de identidad y asesoramiento legal** se pagan antes de la primera venta.

**La escala necesaria.** De la custodia, la plataforma se queda con 1 USD por botella y por mes. Con 1.000 botellas son
1.000 USD mensuales. El negocio necesita volumen o reventas frecuentes, y eso todavía no está probado.

## 3. Regulación

Esto es una lectura de las normas para un trabajo académico, no asesoramiento legal. Las normas se consultaron en
diciembre de 2026.

**¿Hay que registrarse como proveedor de activos virtuales (PSAV)?** La [Ley 27.739][27739] incluye a quien, como negocio
y para otros, cambia activos virtuales por moneda de curso legal, los transfiere o los custodia. Dos partes de Vin Token
se parecen a eso: el pago en pesos que se liquida con un token y las wallets que la plataforma guarda. La
[RG CNV 1058/2025][1058] fija el registro y un patrimonio neto mínimo que depende de la actividad: 150.000 USD para cambiar
o custodiar y 75.000 USD para transferir. Es la pregunta que más cambia el proyecto y habría que hacerla primero.

**¿La botella tokenizada es una inversión?** El token representa una botella entera, canjeable, y no promete rendimiento.
Está pensado así para no ofrecer un valor negociable. El régimen de tokenización de la CNV, en prueba hasta el
31/12/2027 según la [RG 1150/2026][1150], es para valores negociables. Si las botellas se fraccionaran o se vendieran
prometiendo que suben de precio, habría que analizarlo de nuevo. Por eso el precio sugerido tiene que ser informativo.

**Otras obligaciones**

- **Lavado de activos:** si corresponde el registro como PSAV, la empresa pasa a informar a la UIF. Exige identificar a los
  clientes de verdad. Nuestro KYC es simulado.
- **Datos personales (Ley 25.326):** los datos van en PostgreSQL y nunca en la cadena, porque ahí no se podrían borrar.
  Faltan la política de privacidad y el procedimiento para pedir la baja.
- **Derecho de arrepentimiento:** en las compras a distancia hay 10 días para arrepentirse, y la web tiene que mostrar un
  [botón][arrepentimiento]. Choca con el contrato, que paga al vendedor en el acto y no tiene devolución. Se resolvería
  reteniendo el pago durante ese plazo.
- **Alcohol:** la Ley 24.788 prohíbe venderlo a menores de 18. La cuenta sin wallet pide la fecha de nacimiento, pero nadie
  la comprueba.
- **Impuestos:** falta definir la factura de cada operación y cómo tributan la venta, la reventa y la custodia. El recibo
  NFT no reemplaza una factura.

## 4. Experiencia de usuario

- **Dos firmas por compra con wallet:** una aprueba y otra paga. VINPAY ya admite `permit`, que cambia la primera
  transacción por una firma sin gas. Usarlo exige cambiar la pasarela.
- **Hace falta ETH para el gas**, aunque se pague en VINPAY. Las cuentas inteligentes (ERC-4337) permiten que lo pague la
  plataforma.
- **Pagar en pesos sin wallet** es el camino más simple y ya funciona en local. Falta publicar la API en internet.
- **La identidad** se aprueba sola. Con un proveedor real puede tardar o rechazarse, y la tienda tiene que explicarlo.
- **VINPAY es una moneda de prueba.** Habría que reemplazarla por una stablecoin conocida y resolver cómo cobra en pesos
  la bodega.
- **Soporte:** alguien tiene que responder cuando un pago se demora o una botella llega mal.

## Por dónde empezar

1. Consultar a un abogado si la actividad requiere registrarse como PSAV. La respuesta puede cambiar el diseño.
2. Firmar con una cava y una bodega reales, con contrato y seguro.
3. Preparar una segunda versión de los contratos: pago retenido durante el plazo de arrepentimiento, recuperación de
   botellas, `permit` y las mejoras de la auditoría.
4. Contratar la auditoría externa y pasar la administración a una multifirma.
5. Salir con un solo lote, un tope de dinero por operación y compradores conocidos.

[27739]: https://servicios.infoleg.gob.ar/infolegInternet/anexos/395000-399999/397355/norma.htm
[1058]: https://www.boletinoficial.gob.ar/detalleAviso/primera/322539/20250314
[1150]: https://www.boletinoficial.gob.ar/detalleAviso/primera/343010/20260611
[arrepentimiento]: https://www.boletinoficial.gob.ar/detalleAviso/primera/330827/20250904
