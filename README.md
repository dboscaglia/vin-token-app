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

## Tests de los contratos

```bash
cd contracts
forge test
```
