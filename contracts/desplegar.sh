#!/bin/sh
# Publica los contratos en la blockchain local, salvo que ya estén publicados
set -eu
COMPARTIDO=/deployments/31337.json
ADMIN=0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 # cuenta 0 de Anvil

if [ "$(cast chain-id --rpc-url "$RPC_URL")" != 31337 ]; then
  echo "Este script es solo para la red local." >&2
  exit 1
fi

direccion() { sed -n "s/.*\"$1\": *\"\(0x[0-9a-fA-F]*\)\".*/\1/p" "$COMPARTIDO"; }
# --unlocked: Anvil firma por sus cuentas de prueba, así que no hace falta ninguna clave
publicar() { forge script "$@" --rpc-url "$RPC_URL" --broadcast --unlocked --sender "$ADMIN"; }
enviar() { cast send --rpc-url "$RPC_URL" --unlocked --from "$ADMIN" "$@" >/dev/null; }

if [ -f "$COMPARTIDO" ] && [ "$(cast code "$(direccion gateway)" --rpc-url "$RPC_URL")" != "0x" ]; then
  echo "Los contratos ya están publicados."
else
  rm -f "$COMPARTIDO"
  publicar script/Deploy.s.sol
  forge script script/Deploy.s.sol --sig "verificar()" --rpc-url "$RPC_URL"
  publicar script/Demo.s.sol
  # Recién ahora se comparten las direcciones: si algo falla antes, el próximo intento empieza de nuevo
  cp deployments/31337.json "$COMPARTIDO"
  echo "Contratos publicados y datos de ejemplo cargados."
fi

if [ "$(cast call "$(direccion vinToken)" "totalLotes()(uint64)" --rpc-url "$RPC_URL")" = 1 ]; then
  cp "$COMPARTIDO" deployments/31337.json
  publicar script/Demo.s.sol --sig "masVinos()"
  echo "Tres vinos más de ejemplo cargados."
fi

GATEWAY=$(direccion gateway)
ROL=$(cast call "$GATEWAY" "RELAYER_ROLE()(bytes32)" --rpc-url "$RPC_URL")
if [ "$(cast call "$GATEWAY" "hasRole(bytes32,address)(bool)" "$ROL" "$RELAYER" --rpc-url "$RPC_URL")" = false ]; then
  enviar "$(direccion vinpay)" "approve(address,uint256)" "$GATEWAY" 50000ether
  enviar "$GATEWAY" "depositarLiquidez(uint256)" 50000ether
  # el rol va último: es la marca de que el fondo ya está cargado
  enviar "$GATEWAY" "grantRole(bytes32,address)" "$ROL" "$RELAYER"
  echo "Pagos en pesos habilitados, con un fondo de 50.000 VINPAY."
fi

VINO=$(direccion vinToken)
ROL=$(cast call "$VINO" "KYC_ROLE()(bytes32)" --rpc-url "$RPC_URL")
if [ "$(cast call "$VINO" "hasRole(bytes32,address)(bool)" "$ROL" "$CUSTODIO" --rpc-url "$RPC_URL")" = false ]; then
  enviar "$(direccion vinpay)" "transfer(address,uint256)" "$CUSTODIO" 1000ether # para el cargo de los retiros
  enviar "$VINO" "grantRole(bytes32,address)" "$ROL" "$CUSTODIO"
  echo "Compras sin wallet habilitadas."
fi

if [ -n "${WALLET_DEMO:-}" ]; then
  if [ "$(cast call "$VINO" "esAprobada(address)(bool)" "$WALLET_DEMO" --rpc-url "$RPC_URL")" = true ]; then
    echo "La wallet $WALLET_DEMO ya estaba habilitada."
  else
    enviar "$WALLET_DEMO" --value 10ether
    enviar "$(direccion vinpay)" "transfer(address,uint256)" "$WALLET_DEMO" 1000ether
    # el KYC va último: es la marca de que ya recibió todo
    enviar "$VINO" "aprobarWallet(address)" "$WALLET_DEMO"
    echo "Wallet $WALLET_DEMO habilitada con KYC, 1.000 VINPAY y 10 ETH de prueba."
  fi
fi
