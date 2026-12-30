# Informe de auditoría de los contratos

Fecha: 28 de diciembre de 2026. Contratos: `VINPAY`, `VinToken`, `ReceiptNFT` y `PaymentGateway`, en la misma versión
publicada en Base Sepolia.

Es una revisión propia con herramientas automáticas y pruebas. No reemplaza la auditoría de un tercero, que haría falta
antes de manejar dinero real.

## Resultado

| Herramienta | Alta | Media | Baja | Informativa |
|---|---:|---:|---:|---:|
| Slither 0.11.6 | 0 | 4 | 4 | 5 |
| Aderyn 0.6.8 | 2 | no usa | 12 | no usa |

Slither cuenta casos y Aderyn cuenta tipos de aviso, que pueden repetirse en varias líneas.

No encontramos ninguna falla que permita robar o bloquear fondos. **No se corrigió nada en el código a partir de estos
avisos**, porque los contratos ya están publicados y no se pueden modificar: cambiar una línea obliga a publicar todo
de nuevo. Cada aviso quedó en una de estas tres categorías:

- **Falso positivo:** la herramienta avisa, pero el problema no existe en este código.
- **Aceptado:** lo que dice es cierto, es a propósito y se explica por qué.
- **Mejora pendiente:** es cierto, hoy no trae riesgo, y conviene cambiarlo si se publica otra versión.

## Slither

| Severidad | Aviso | Dónde | Clasificación | Por qué |
|---|---|---|---|---|
| Media | `reentrancy-no-eth` | `payForPurchaseFor` | Mejora pendiente | Marca la orden como liquidada después de entregar la botella. No se puede aprovechar: la función tiene `nonReentrant`, solo la llama el relayer y los contratos a los que llama son propios. Más prolijo sería marcarla antes. |
| Media | `unused-return` | `_loteDe` y `_cavaDe` (2 casos) | Falso positivo | `botellas` devuelve tres datos y cada función usa el que necesita. |
| Media | `unused-return` | `pagarCustodia` | Falso positivo | `ownerOf` se llama para que la operación falle si la botella ya se retiró. El dueño no importa. |
| Baja | `reentrancy-benign` | `completarCanje` | Mejora pendiente | Suma el cargo a la tesorería después de emitir el recibo. Lo protege `nonReentrant` y el recibo es un contrato propio. |
| Baja | `timestamp` | `reclamar` y `solicitarCanje` (2 casos) | Aceptado | Son plazos de un día y de meses. Correr la hora unos segundos no cambia nada. |
| Baja | `timestamp` | `pagarTokenizacion` | Falso positivo | No compara horas: mira si el lote ya tiene fecha de pago. |
| Informativa | `costly-loop` | `VinToken._update` | Aceptado | El ciclo emite como máximo 100 botellas, que es el tope por lote. |
| Informativa | `naming-convention` | `VINPAY`, `VINO`, `RECIBOS` (3 casos) | Aceptado | Las mayúsculas indican que son `immutable`. |
| Informativa | `unindexed-event-address` | `TesoreriaCambiada` | Mejora pendiente | Con `indexed` sería más fácil buscar el evento. No afecta la seguridad. |

## Aderyn

| Severidad | Aviso | Clasificación | Por qué |
|---|---|---|---|
| **Alta** | H-1: cambia el estado después de una llamada externa (4 casos) | Falso positivo | Las cuatro llamadas son consultas a `VinToken` (`lote`, `ownerOf`, `canjeAprobado`, `hasRole`). Son de solo lectura, así que no pueden volver a entrar ni modificar nada. |
| **Alta** | H-2: conversión de número insegura, `uint64(loteId)` | Falso positivo | El número de lote sale de `totalLotes`, que ya es `uint64`, y antes se comprueba que el lote exista. |
| Baja | L-1: riesgo de centralización (24 casos) | **Aceptado, es el riesgo principal** | Ver la sección siguiente. |
| Baja | L-2 y L-7: escribe y puede fallar dentro de un ciclo | Aceptado | Tope de 100 botellas. Si una falla tiene que fallar todo el lote: no queremos lotes emitidos a medias. |
| Baja | L-3 y L-4: números escritos en el código | Aceptado | Son los cargos iniciales, sus topes y el divisor de los porcentajes. Es una cuestión de estilo. |
| Baja | L-5: `nonReentrant` no es el primer modificador (11 casos) | Aceptado | Los que van antes (`onlyRole` y `whenNotPaused`) solo leen datos propios y no llaman a nadie. |
| Baja | L-6: opcode `PUSH0` | Falso positivo | Base lo admite: los contratos ya funcionan ahí. |
| Baja | L-8: dirección sin comprobar | Falso positivo | Señala una suma, no una asignación. `_fijarTesoreria` rechaza la dirección cero. |
| Baja | L-9: comentario `TODO` pendiente | Falso positivo | Es la palabra "todo" en español, en "bloquea el canje de todo el lote". |
| Baja | L-10: resultado sin comprobar (8 casos) | Falso positivo | Esas funciones fallan solas si algo está mal, o devuelven un dato que no hace falta. |
| Baja | L-11: `_mint` en lugar de `_safeMint` | Aceptado | `_safeMint` llama a quien recibe y eso permitiría reentrar o frenar un pago. La botella solo va a una wallet con KYC. |
| Baja | L-12: versión de Solidity abierta (`^0.8.24`) | Mejora pendiente | Conviene fijar una versión exacta para que siempre se compile igual. |

## El riesgo que sí importa: la centralización

La cuenta administradora puede pausar los contratos, cambiar cargos, retirar el fondo de liquidez y asignar roles. Si
alguien roba esa clave, puede hacer daño.

**Límites que ya existen**
- La comisión de venta no puede superar el 10 % y cada cargo tiene un tope.
- El administrador no tiene una función para llevarse los saldos pendientes de otros usuarios: `retirarLiquidez` solo
  alcanza al fondo que se depositó.
- Mover una botella exige el permiso de su titular.
- La verificación, la custodia y la tokenización las hacen roles distintos.

**Lo que falta para mainnet**
- El administrador puede darse a sí mismo cualquier rol, así que esa separación depende de su clave. Tendría que ser una
  multifirma, con una demora antes de que los cambios se apliquen.
- La pausa también frena los retiros de saldos. Es útil ante un ataque, pero obliga a confiar en quien la controla.

## Pruebas y cobertura

98 pruebas en 7 suites, todas aprobadas: 89 unitarias, 7 con datos al azar (fuzz) y 2 de invariantes. Las invariantes
hacen miles de operaciones al azar y revisan que las cuentas cierren y que las botellas vivas sean las emitidas menos las
quemadas. `test_NingunaFuncionAceptaReentrada` intenta reentrar en once funciones con una moneda maliciosa.

| Contrato | Líneas | Sentencias | Ramas | Funciones |
|---|---:|---:|---:|---:|
| PaymentGateway | 100 % (168/168) | 100 % (186/186) | 100 % (33/33) | 100 % (34/34) |
| VinToken | 100 % (105/105) | 100 % (113/113) | 100 % (19/19) | 100 % (24/24) |
| ReceiptNFT | 100 % (48/48) | 100 % (55/55) | 100 % (9/9) | 100 % (10/10) |
| VINPAY | 100 % (9/9) | 100 % (8/8) | 100 % (1/1) | 100 % (2/2) |

Una cobertura del 100 % significa que las pruebas ejecutan todo el código. No demuestra que no haya errores.

## Repetir el análisis

```bash
cd contracts
forge test
forge coverage --report summary --no-match-coverage "test|script"
slither . --filter-paths "lib/|test/|script/"
aderyn . -s src
```

Las versiones recientes de Aderyn no traen el programa ya compilado para Linux. Este análisis usó la 0.6.8, compilada desde
el [código fuente oficial](https://github.com/Cyfrin/aderyn/releases/tag/aderyn-v0.6.8).

El gas y los costos están en [costos-de-gas.md](costos-de-gas.md).
