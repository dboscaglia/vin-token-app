# Vin Token

Vinos premium argentinos, una botella por token. Trabajo final de la Diplomatura en Blockchain de la UNLu.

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

## La página en Vercel

El proyecto de Vercel usa la carpeta `web` y no necesita variables. Sin `API_URL`, la tienda lee todo de Base Sepolia
con las direcciones de `web/app/base-sepolia.js`: se puede mirar sin wallet y comprar con VINPAY. Los pagos en pesos
necesitan la API, así que por ahora funcionan solo en local. Si los contratos se publican de nuevo, hay que actualizar
ese archivo.

## Tests de los contratos

```bash
cd contracts
forge test
```
