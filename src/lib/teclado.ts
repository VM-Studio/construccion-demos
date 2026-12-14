"use client";
import { useSyncExternalStore } from "react";

/** Mac, iPhone o iPad: el atajo usa ⌘ (Comando); en Windows y Linux, Ctrl. */
function esApple(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const plataforma = nav.userAgentData?.platform || nav.platform || nav.userAgent;
  return /mac|iphone|ipad|ipod/i.test(plataforma);
}

const nada = () => () => {};

/**
 * Nombre de la tecla modificadora del sistema del usuario: "⌘" en Mac y "Ctrl" en Windows y Linux.
 * En el servidor (y en el primer render) devuelve "Ctrl", que es lo que usan la mayoría de las PCs.
 */
export function useTeclaMod(): "⌘" | "Ctrl" {
  return useSyncExternalStore(nada, () => (esApple() ? "⌘" : "Ctrl"), () => "Ctrl");
}
