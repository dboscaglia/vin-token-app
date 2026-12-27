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

## Tests de los contratos

```bash
cd contracts
forge test
```
