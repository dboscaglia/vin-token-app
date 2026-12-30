# Vin Token

[![Pruebas](https://github.com/dboscaglia/vin-token-app/actions/workflows/ci.yml/badge.svg)](https://github.com/dboscaglia/vin-token-app/actions/workflows/ci.yml)

Vinos premium argentinos, una botella por token. Trabajo final de la Diplomatura en Blockchain de la UNLu.

- **Tienda publicada:** https://vin-token-tienda.vercel.app
- **Contratos verificados:** [direcciones en Base Sepolia](#base-sepolia)
- **Informes:** [auditoría y pruebas](docs/auditoria.md), [costos de gas](docs/costos-de-gas.md) y
  [qué falta para mainnet](docs/mainnet.md)
- **Kubernetes:** [en un clúster local](docs/kubernetes.md) y [en Google Cloud](docs/google-cloud.md), preparado y sin ejecutar

Todo es de prueba: no se vende vino ni se mueve dinero real.

## El caso

Quien compra un vino de colección no puede comprobar fácilmente si es auténtico ni cómo se guardó. Vin Token permite
comprar, guardar, regalar, revender y retirar botellas con su historia registrada en la blockchain.

- **La bodega** demuestra el origen de sus botellas y las vende.
- **La cava certificada** las guarda y cobra por eso.
- **El comprador** comprueba el historial antes de pagar y puede retirar la botella cuando quiera.

Cada token representa la titularidad de una botella numerada, en custodia y canjeable por la botella física. No es una
inversión ni promete rendimiento. Al retirarla, el token se destruye.

**La extensión propia** es el activo real detrás del pago: la botella numerada, su custodia con reparto entre la
plataforma y la cava, el canje físico y la compra en pesos.

## Modelo de negocio

La plataforma cobra por cada servicio. Los topes están fijos en el contrato y ni el administrador puede pasarlos.

| Servicio | Precio | Tope | Quién cobra |
|---|---:|---:|---|
| Tokenizar | 2 USD por botella | 10 USD | Plataforma |
| Vender | 2 % del precio | 10 % | Plataforma |
| Custodia | 10 USD por botella y por mes | 50 USD | 10 % la plataforma y 90 % la cava |
| Regalar | 1 USD | 5 USD | Plataforma |
| Retirar la botella | 5 USD | 25 USD | Plataforma |

`VINPAY` es el token con el que se paga: 1 VINPAY equivale a 1 USD de prueba. Es solo un medio de pago, no representa vino
ni ganancia. Se creó un millón de una sola vez y no se puede emitir más.

## Arquitectura

```mermaid
flowchart TB
    comprador([Comprador])
    actores([Bodega, verificador y cava])

    subgraph fuera [Fuera de la cadena]
        web[Tienda<br/>Next.js, wagmi, viem y RainbowKit]
        api[API<br/>Node.js]
        db[(PostgreSQL<br/>cuentas y órdenes)]
        mp[Mercado Pago<br/>modo de prueba]
    end

    subgraph cadena [Base Sepolia]
        gateway[PaymentGateway<br/>cobra, reparte y entrega]
        vinpay[VINPAY<br/>ERC-20 de pago]
        vino[VinToken<br/>ERC-721, una botella por token]
        recibo[ReceiptNFT<br/>ERC-721 intransferible]
    end

    comprador --> web
    web -->|paga con su wallet| gateway
    web -->|paga en pesos| api
    api --> db
    api <-->|checkout y aviso de pago| mp
    api -->|el relayer liquida la compra| gateway
    gateway -->|mueve el dinero| vinpay
    gateway -->|mueve la botella| vino
    gateway -->|emite un recibo por pago| recibo
    actores -->|registran, verifican y custodian| vino
```

El camino en pesos funciona solo en local, contra la blockchain de prueba de Docker.

| Dato | Dónde está | Por qué |
|---|---|---|
| Dueño, lote, serie y cava | `VinToken` | Cualquiera lo puede comprobar |
| Pagos, comisiones y recibos | `PaymentGateway` y `ReceiptNFT` | Queda un historial que no se borra |
| Certificados y actas | El documento afuera y su hash en la cadena | Prueba que no cambió, sin publicarlo |
| Datos personales y órdenes en pesos | PostgreSQL | Lo que va a la cadena no se puede borrar |

**Metadata.** Los datos del recibo se generan en el propio contrato (`tokenURI`), en lugar de IPFS, para que el comprobante no
dependa de un archivo externo. La metadata de las botellas está en IPFS: por ejemplo, la de
[la botella 7](https://gateway.pinata.cloud/ipfs/bafybeieuwklw3xqy55rztniklk5snz5yrfgsr5vezsdsnvf6jlvgqgp5le/1/7.json).

## Levantarlo en local

Hace falta Docker. Los contratos usan librerías guardadas como submódulos:

```bash
git clone --recurse-submodules https://github.com/dboscaglia/vin-token-app.git
cd vin-token-app
cp .env.example .env
docker compose up -d --build
```

La página queda en http://localhost:3000. La blockchain local (chain ID 31337) queda en http://127.0.0.1:8546.
Los contratos y los datos de ejemplo se publican solos. Si la blockchain se reinicia, empieza de cero y se
publican de nuevo.

Las cuentas de prueba salen de Anvil y sus claves son públicas: nunca se usan en una red real.

## Pagos en pesos

Sin credenciales, los pagos en pesos usan un Mercado Pago simulado. Para usar el real en modo de prueba, se completan
`MP_ACCESS_TOKEN` y `MP_WEBHOOK_SECRET` en `.env`, y se prende el túnel por el que Mercado Pago avisa los pagos:

```bash
docker compose run --rm --no-deps api node probar-mercadopago.js   # comprueba las credenciales
docker compose up -d tunel                                         # prende el túnel
docker compose stop tunel                                          # lo apaga
```

Mientras está prendido, desde internet solo se llega al aviso de pago y a la vuelta a la tienda.

La orden pasa por estos estados: `PENDING` → `PAID` → `SETTLED`. Si la compra falla en la blockchain, termina en
`FAILED` → `REFUNDED`.

```bash
docker compose exec api npm test
```

## Comprar sin wallet

Quien no tiene wallet crea una cuenta, y la plataforma le guarda la botella en una wallet propia de esa cuenta. Las
claves de esas wallets salen de `CUSTODIA_FRASE` y no se guardan en la base. Para llevarse la botella, el comprador
conecta su wallet y firma un mensaje; la plataforma paga el gas y el cargo. La verificación de identidad es simulada.

## Base Sepolia

Los contratos están publicados en Base Sepolia (chain ID 84532) y verificados con Sourcify:

| Contrato | Dirección |
|---|---|
| `VINPAY` | [`0x760899b2Bd0697439B54C67ca9a211f6CDd28f8C`](https://base-sepolia.blockscout.com/address/0x760899b2Bd0697439B54C67ca9a211f6CDd28f8C) |
| `VinToken` | [`0x1DE37eA985aFCE0fcA1781d2d076Fc5A440b31Ee`](https://base-sepolia.blockscout.com/address/0x1DE37eA985aFCE0fcA1781d2d076Fc5A440b31Ee) |
| `ReceiptNFT` | [`0x968a5aF8C02eeD1F1d14c7986A022aEE6EDd0324`](https://base-sepolia.blockscout.com/address/0x968a5aF8C02eeD1F1d14c7986A022aEE6EDd0324) |
| `PaymentGateway` | [`0x14a0c92D88446b3b4d458D806b94899fde3a4766`](https://base-sepolia.blockscout.com/address/0x14a0c92D88446b3b4d458D806b94899fde3a4766) |

Para publicarlos se usa una cuenta guardada cifrada con `cast wallet`, sin claves en el repositorio:

```bash
cd contracts
forge script script/Deploy.s.sol --rpc-url https://sepolia.base.org --account <cuenta> --sender <dirección> \
  --broadcast --slow --verify --verifier sourcify
forge script script/Deploy.s.sol --sig "verificar()" --rpc-url https://sepolia.base.org   # comprueba las conexiones
```

## Metadata en IPFS

`metadata/imagenes` tiene la foto de cada vino y `metadata/lotes` un JSON por botella (`<lote>/<serie>.json`). La dirección
de IPFS (CID) se calcula a partir del contenido, así que se conoce antes de subirlo:

```bash
docker run --rm -v "$PWD/metadata:/m:ro" --entrypoint sh ipfs/kubo:release -c \
  "ipfs init >/dev/null; ipfs add -rnQ --cid-version=1 /m/imagenes; ipfs add -rnQ --cid-version=1 /m/lotes"
```

Las dos carpetas están publicadas con Pinata. Para publicar una versión nueva:

1. Subir a IPFS como públicas las carpetas `imagenes` y `lotes`, por ejemplo con Pinata, y comprobar que los CID coincidan.
2. Si cambió una imagen, volver a generar los JSON con `node metadata/generar.js <CID de imagenes>`. Si cambió un JSON,
   actualizar `METADATA` en `contracts/script/Demo.s.sol`.
3. Apuntar los lotes a la carpeta, con la cuenta administradora:

```bash
cd contracts
forge script script/Demo.s.sol --sig "actualizarMetadata()" --rpc-url https://sepolia.base.org \
  --account <cuenta> --sender <dirección> --broadcast --slow
```

## La página en Vercel

El proyecto de Vercel usa la carpeta `web` y no necesita variables. Sin `API_URL`, la tienda lee todo de Base Sepolia
con las direcciones de `web/app/base-sepolia.js`. Se puede mirar sin wallet. Para comprar hacen falta VINPAY, ETH de
prueba para el gas y una wallet con la verificación de identidad aprobada por el administrador. Los pagos en pesos
necesitan la API, así que por ahora funcionan solo en local. Si los contratos se publican de nuevo, hay que actualizar
ese archivo.

## Pruebas y auditoría

```bash
cd contracts
forge test                                                                # 98 pruebas
forge coverage --report summary --no-match-coverage "test|script"         # cobertura
forge test --gas-report                                                   # gas de cada función
```

Las pruebas recorren el 100 % del código de los cuatro contratos e incluyen fuzzing e invariantes. El
[informe de auditoría](docs/auditoria.md) clasifica cada aviso de Slither y Aderyn.

Con cada push, [GitHub Actions](.github/workflows/ci.yml) corre las pruebas de los contratos y de la API, levanta la
aplicación desde cero y valida Terraform y Helm.

## Qué falta

- Llevar la aplicación a Google Cloud. Ya corre en Kubernetes en local; falta publicar la API para que los pagos en pesos funcionen en internet.
- Sumar a la tienda el precio sugerido, el traspaso entre cavas y el registro de incidencias. Los dos últimos ya están en
  los contratos.

Lo necesario para una versión con dinero real está en [qué falta para mainnet](docs/mainnet.md).
