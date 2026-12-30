# Costos de gas: Base Sepolia y Ethereum mainnet

Medido el 28 de diciembre de 2026, sin el optimizador de Solidity, que es como están publicados los contratos.

## Cómo se calcula

`costo = gas usado × precio del gas × precio del ETH`

- **Gas usado:** es el mismo en las dos redes, porque las dos ejecutan la EVM. Sale de transacciones reales de Base
  Sepolia, guardadas en `contracts/broadcast`. Regalar y canjear todavía no se usaron ahí, así que salen del máximo de
  `forge test --gas-report`.
- **Precio del gas:** es lo que cambia. Base Sepolia cobró 0,006 gwei en todas nuestras transacciones, el mismo precio
  que tenía Base mainnet ese día.
- **Precio del ETH:** 1.573,87 USD, leído del oráculo de Chainlink en Ethereum. El ETH de Base Sepolia no vale nada: los
  dólares de esa columna son lo que costaría en Base mainnet.

## Comparación

| Operación | Gas | Base | Ethereum ese día (0,107 gwei) | Ethereum en el pico de la semana (0,73 gwei) | Ethereum con 20 gwei |
|---|---:|---:|---:|---:|---:|
| Publicar los cuatro contratos | 15.295.700 | 0,14 USD | 2,58 USD | 17,55 USD | 481,47 USD |
| Registrar un lote | 191.791 | 0,002 USD | 0,03 USD | 0,22 USD | 6,04 USD |
| Tokenizar 12 botellas | 679.559 | 0,006 USD | 0,11 USD | 0,78 USD | 21,39 USD |
| Poner una botella en venta | 132.978 | 0,001 USD | 0,02 USD | 0,15 USD | 4,19 USD |
| **Comprar una botella** | **418.422** | **0,004 USD** | **0,07 USD** | **0,48 USD** | **13,17 USD** |
| Pagar la custodia | 354.715 | 0,003 USD | 0,06 USD | 0,41 USD | 11,17 USD |
| Regalar una botella | 362.802 | 0,003 USD | 0,06 USD | 0,42 USD | 11,42 USD |
| Pedir y completar un canje | 484.005 | 0,005 USD | 0,08 USD | 0,56 USD | 15,24 USD |

- Vender y comprar son dos transacciones cada una: primero se aprueba y después se opera. En la custodia, el regalo y el
  canje no se cuenta la aprobación de VINPAY, que suma unos 47.000 de gas.
- El pico sale de 28 bloques repartidos en los siete días anteriores. Pudo haber momentos más caros entre esas muestras.
- La columna de 20 gwei es una hipótesis para ver qué pasa si la red se congestiona. No es un precio de ese día.
- Base cobra además por guardar los datos en Ethereum. En nuestras transacciones fue menos del 0,02 % del costo.

## Qué significan los números

1. **Base fue unas 18 veces más barata.** Una L2 ejecuta las transacciones fuera de Ethereum y publica allí los datos
   de muchas juntas, así que ese costo se reparte.
2. **Ese día Ethereum también era barato.** Comprar costaba 7 centavos. El problema es que cambia mucho: en una semana el
   precio se multiplicó por 15 entre la muestra más baja y la más alta.
3. **El negocio no soporta esa variación.** Por una botella de 90 VINPAY la plataforma cobra 1,80 de comisión. Con 20 gwei
   el gas de la compra sería siete veces esa comisión. En Base es el 0,2 %.
4. **Importa más cuando paga la plataforma.** En las compras en pesos el gas lo paga el relayer, no el comprador. En una
   red cara habría que trasladarlo al precio.
5. **El recibo es la parte más cara de cada pago.** Emitirlo usa unos 277.000 de gas, porque guarda todos los datos
   on-chain. Es el precio de que el comprobante no dependa de ningún servidor.

## Una mejora para la próxima versión

Se midió el optimizador de Solidity con 200 repeticiones, sin tocar el código. Publicar los contratos bajaría cerca de un
40 %, y comprar o regalar entre un 2 % y un 3 %. No se aplicó porque obliga a publicar todo de nuevo, y en Base el
ahorro es de centavos. Para ir a mainnet convendría activarlo.

## Repetir la medición

```bash
cd contracts
forge test --gas-report
cast gas-price --rpc-url https://sepolia.base.org
cast gas-price --rpc-url https://ethereum-rpc.publicnode.com
```
