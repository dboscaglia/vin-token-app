"use client";

import "@rainbow-me/rainbowkit/styles.css";
import { useState } from "react";
import { connectorsForWallets, lightTheme, RainbowKitProvider } from "@rainbow-me/rainbowkit";
import { injectedWallet, metaMaskWallet, walletConnectWallet } from "@rainbow-me/rainbowkit/wallets";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { defineChain } from "viem";
import { baseSepolia } from "viem/chains";
import { createConfig, http, WagmiProvider } from "wagmi";

function crearConfig({ chainId, rpc, projectId }) {
  const chain =
    chainId === baseSepolia.id
      ? baseSepolia
      : defineChain({
          id: chainId,
          name: "Vin Token local",
          nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
          rpcUrls: { default: { http: [rpc] } },
        });
  // Sin projectId de WalletConnect funciona igual con la wallet instalada en el navegador
  const wallets = projectId ? [injectedWallet, metaMaskWallet, walletConnectWallet] : [injectedWallet];
  return createConfig({
    chains: [chain],
    connectors: connectorsForWallets([{ groupName: "Wallets", wallets }], { appName: "Vin Token", projectId }),
    transports: { [chain.id]: http(rpc, { batch: true }) },
    ssr: true,
  });
}

export default function Proveedores({ red, children }) {
  const [config] = useState(() => crearConfig(red));
  const [queryClient] = useState(() => new QueryClient());
  return (
    <WagmiProvider config={config}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider locale="es-419" theme={lightTheme({ accentColor: "#7d1728", fontStack: "system" })}>
          {children}
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
