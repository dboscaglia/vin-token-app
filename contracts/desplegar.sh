#!/bin/sh
# Publica los contratos en la blockchain local, salvo que ya estén publicados
set -eu
COMPARTIDO=/deployments/31337.json
ADMIN=0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 # cuenta 0 de Anvil

if [ -f "$COMPARTIDO" ]; then
  GATEWAY=$(sed -n 's/.*"gateway": *"\(0x[0-9a-fA-F]*\)".*/\1/p' "$COMPARTIDO")
  if [ "$(cast code "$GATEWAY" --rpc-url "$RPC_URL")" != "0x" ]; then
    echo "Los contratos ya están publicados."
    exit 0
  fi
  rm "$COMPARTIDO"
fi

# --unlocked: Anvil firma por sus cuentas de prueba, así que no hace falta ninguna clave
publicar() { forge script "$1" --rpc-url "$RPC_URL" --broadcast --unlocked --sender "$ADMIN"; }
publicar script/Deploy.s.sol
forge script script/Deploy.s.sol --sig "verificar()" --rpc-url "$RPC_URL"
publicar script/Demo.s.sol

# Recién ahora se comparten las direcciones: si algo falla antes, el próximo intento empieza de nuevo
cp deployments/31337.json "$COMPARTIDO"
echo "Contratos publicados y datos de ejemplo cargados."
