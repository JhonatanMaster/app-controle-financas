"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { useSession } from "@/lib/session";
import { limparDadosOffline } from "@/lib/offline-db";
import { preaquecerListasDaCompra } from "@/lib/offline-cache";
import { useEstadoSincronizacao } from "@/lib/sync";
import { BannerSincronizacao } from "./sincronizacao";
import { Spinner } from "./ui";

const NAV = [
  { href: "/app", label: "Início", icon: HomeIcon },
  { href: "/app/estoque", label: "Estoque", icon: BoxIcon },
  { href: "/app/compras", label: "Compras", icon: CartIcon },
  { href: "/app/combustivel", label: "Combustível", icon: FuelIcon },
  { href: "/app/familia", label: "Família", icon: UsersIcon },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { me, loading, family, logout } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const { pendentes, avisos } = useEstadoSincronizacao();

  useEffect(() => {
    if (!loading && !me) router.replace("/login");
  }, [loading, me, router]);

  const familyId = family?.family_id;

  // O shell monta uma vez por abertura do app, entao e o ponto em que a rede costuma estar boa,
  // em casa, antes de a pessoa ir ao mercado. Ao voltar a conexao, aproveita para atualizar
  useEffect(() => {
    if (!familyId) return;
    preaquecerListasDaCompra(familyId);
    const aoVoltarARede = () => preaquecerListasDaCompra(familyId);
    window.addEventListener("online", aoVoltarARede);
    return () => window.removeEventListener("online", aoVoltarARede);
  }, [familyId]);

  // Sair apaga o que estava na fila, entao so segue depois de confirmar que a pessoa sabe disso
  async function sair() {
    if (!me) return;
    if (pendentes + avisos.length > 0 && !confirm("Ainda há alterações que não foram enviadas ou foram recusadas. Se sair agora, elas são apagadas deste aparelho. Continuar?")) return;
    await logout();
    await limparDadosOffline(me.id).catch(() => undefined);
    router.replace("/login");
  }

  if (loading || !me) return <Spinner />;

  const isActive = (href: string) => (href === "/app" ? pathname === "/app" : pathname.startsWith(href));

  return (
    <div className="flex min-h-screen w-full">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-line bg-surface px-4 py-6 md:flex">
        <Brand />
        <nav className="mt-8 flex flex-col gap-1">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                isActive(href) ? "bg-brand-soft text-brand-ink" : "text-muted hover:bg-surface-2 hover:text-ink"
              }`}
            >
              <Icon className="h-5 w-5" />
              {label}
            </Link>
          ))}
        </nav>
        <div className="mt-auto rounded-xl bg-surface-2 p-3 text-xs">
          <p className="truncate font-medium text-ink">{family?.families?.name ?? "Sem família"}</p>
          <p className="truncate text-muted">{me.email}</p>
          <button onClick={sair} className="mt-2 text-brand-ink hover:underline">
            Sair
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-surface/90 px-4 py-3 backdrop-blur md:hidden">
          <Brand compact />
          <span className="max-w-[50%] truncate text-xs text-muted">{family?.families?.name}</span>
        </header>

        <BannerSincronizacao />

        {/* O respiro de baixo soma a altura da barra de navegacao com a faixa de gestos do aparelho,
            senao o ultimo bloco de cada tela fica embaixo da navegacao */}
        <main className="mx-auto w-full max-w-3xl flex-1 px-4 pt-5 pb-[calc(6rem_+_env(safe-area-inset-bottom))] md:px-8 md:pb-10">
          {children}
        </main>

        <nav className="fixed inset-x-0 bottom-0 z-10 flex border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={`flex flex-1 flex-col items-center gap-0.5 py-2.5 text-[11px] font-medium ${
                isActive(href) ? "text-brand-ink" : "text-muted"
              }`}
            >
              <Icon className="h-5 w-5" />
              {label}
            </Link>
          ))}
        </nav>
      </div>
    </div>
  );
}

function Brand({ compact }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand text-sm font-bold text-white">CF</span>
      {!compact ? <span className="text-lg font-semibold text-ink">Controle Finanças</span> : null}
    </div>
  );
}

type IconProps = { className?: string };

function HomeIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 11 12 3l9 8" />
      <path d="M5 10v10h14V10" />
    </svg>
  );
}
function BoxIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 8 12 3 3 8v8l9 5 9-5V8Z" />
      <path d="M3 8l9 5 9-5" />
      <path d="M12 13v8" />
    </svg>
  );
}
function CartIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="9" cy="20" r="1.5" />
      <circle cx="18" cy="20" r="1.5" />
      <path d="M2 3h3l2.5 12h11L21 7H6" />
    </svg>
  );
}
function FuelIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16" />
      <path d="M3 21h12" />
      <path d="M15 10h2a2 2 0 0 1 2 2v5a1.5 1.5 0 0 0 3 0V7.8L19 5" />
      <path d="M7 8h4" />
    </svg>
  );
}
function UsersIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
      <circle cx="17" cy="9" r="2.5" />
      <path d="M15.5 14.5a5 5 0 0 1 6 5" />
    </svg>
  );
}
