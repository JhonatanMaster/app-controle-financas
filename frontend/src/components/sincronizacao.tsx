"use client";

import Link from "next/link";
import { useEffect } from "react";
import { descreverOperacao } from "@/lib/fila";
import { useSession } from "@/lib/session";
import { apagarSemDono, assumirSemDono, dispensarAvisos, sincronizar, useEstadoSincronizacao } from "@/lib/sync";

const INTERVALO_TENTATIVA_MS = 30_000;

/**
 * Registra o service worker e reenvia a fila quando a rede volta. Nao renderiza nada.
 * O service worker so vai para producao, porque em desenvolvimento ele serviria arquivos antigos.
 */
export function Sincronizacao() {
  const usuario = useSession().me?.id;

  // Tambem ao entrar na conta, para sair o que a pessoa deixou na fila antes de a sessao expirar
  useEffect(() => {
    if (usuario) sincronizar();
  }, [usuario]);

  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }

    const aoVoltarRede = () => sincronizar();
    window.addEventListener("online", aoVoltarRede);

    // Sem evento confiavel de rede, uma tentativa periodica cobre o caso de sinal intermitente
    const timer = window.setInterval(sincronizar, INTERVALO_TENTATIVA_MS);

    return () => {
      window.removeEventListener("online", aoVoltarRede);
      window.clearInterval(timer);
    };
  }, []);

  return null;
}

/**
 * Faixa no topo do app avisando quando o aparelho esta sem sinal, quantas alteracoes esperam envio e o
 * que o servidor recusou. A recusa fica presa ao topo, porque pode chegar com a pagina rolada.
 */
export function BannerSincronizacao() {
  const { pendentes, offline, avisos, semDono } = useEstadoSincronizacao();
  const texto = offline
    ? `Sem sinal. ${pendentes > 0 ? `${pendentes} alteração(ões) esperando envio.` : "Você pode continuar usando o app."}`
    : `${pendentes} alteração(ões) aguardando envio.`;

  return (
    <>
      {avisos.length > 0 ? (
        <div
          role="alert"
          className="sticky top-14 z-10 max-h-[45dvh] overflow-y-auto border-b border-line bg-surface px-4 py-3 text-sm text-ink shadow-sm md:top-0"
        >
          <ul className="flex flex-col gap-3">
            {avisos.map((aviso) => (
              <li key={aviso.seq} className="border-l-4 border-signal pl-3 break-words">
                {aviso.tipo === "recusada" && aviso.operacao ? (
                  <>
                    <p className="font-semibold text-signal">Não foi registrado</p>
                    <p>{descreverOperacao(aviso.operacao)}</p>
                  </>
                ) : (
                  <p className="font-semibold">A compra foi registrada, mas a nota não.</p>
                )}
                <p className="text-muted">{aviso.mensagem}</p>
                {aviso.purchaseId ? (
                  <Link href={`/app/compras/${aviso.purchaseId}`} className="inline-flex min-h-9 items-center font-medium text-brand-ink underline">
                    Abrir a compra
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => dispensarAvisos(avisos)} className="mt-1 min-h-11 font-medium text-brand-ink underline">
            Entendi
          </button>
        </div>
      ) : null}

      {semDono.length > 0 ? (
        <div className="border-b border-line bg-surface px-4 py-3 text-sm text-ink">
          <p className="font-semibold">Há alterações guardadas neste aparelho que ainda não foram enviadas. São suas?</p>
          <ul className="mt-1 list-disc pl-5 text-muted">
            {semDono.map((op) => (
              <li key={op.seq}>{descreverOperacao(op)}</li>
            ))}
          </ul>
          <div className="mt-1 flex gap-4">
            <button type="button" onClick={() => assumirSemDono(semDono)} className="min-h-11 font-medium text-brand-ink underline">
              São minhas, enviar
            </button>
            <button
              type="button"
              onClick={() => {
                if (confirm("Apagar estas alterações do aparelho? Elas não serão enviadas.")) apagarSemDono(semDono);
              }}
              className="min-h-11 font-medium text-signal underline"
            >
              Apagar
            </button>
          </div>
        </div>
      ) : null}

      {offline || pendentes > 0 ? <div className="bg-brand-soft px-4 py-2 text-sm text-brand-ink">{texto}</div> : null}
    </>
  );
}
