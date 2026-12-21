import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { LoginView } from "@/components/modulos/login-view";
import { obtenerActor } from "@/server/auth/actor";
import { hayUsuarios } from "@/server/auth/servicio";
import { nombreEmpresa, obtenerEstado } from "@/server/estado";

export const metadata: Metadata = { title: "Ingresar" };
export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ volver?: string; motivo?: string }> }) {
  if (!(await hayUsuarios())) redirect("/registro");
  if (await obtenerActor()) redirect("/inicio");
  const { volver, motivo } = await searchParams;
  const empresa = await nombreEmpresa();
  // Precarga los datos para después de ingresar, sin hacer esperar (ni romper) la pantalla.
  after(() => obtenerEstado().catch((e) => console.warn("[login] precarga del estado", e)));
  return <LoginView empresa={empresa} volver={volver} motivo={motivo} />;
}
