"use client";

import { useEffect, useId, useLayoutEffect, useRef } from "react";
import { Button } from "@/components/ui";

/**
 * Dialogo sobre o elemento nativo dialog, que ja prende o foco, fecha com Esc e deixa o resto da
 * tela inerte. No celular e uma folha presa embaixo, e a partir de sm fica centralizado.
 *
 * Aberto enquanto estiver montado, entao quem usa controla a abertura renderizando ou nao.
 */
export function Dialogo({
  titulo,
  descricao,
  rodape,
  onClose,
  children,
}: {
  titulo: string;
  descricao?: string;
  /** Acoes que ficam sempre a vista embaixo, fora da rolagem */
  rodape?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const tituloId = useId();
  const descricaoId = useId();
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // De layout porque a limpeza precisa rodar com o dialog ainda na pagina. E o close dele que devolve
  // o foco a quem abriu
  useLayoutEffect(() => {
    const dialogo = ref.current;
    if (!dialogo) return;
    dialogo.showModal();
    return () => dialogo.close();
  }, []);

  useEffect(() => {
    const dialogo = ref.current;
    if (!dialogo) return;
    // O cancelar do seletor de arquivo sobe ate aqui com o mesmo nome de evento do Esc, e desistir de
    // escolher uma foto nao pode fechar o dialogo
    const aoCancelar = (e: Event) => {
      if (e.target !== dialogo) return;
      e.preventDefault();
      onCloseRef.current();
    };
    // No segundo Esc seguido o Chrome fecha sem perguntar, e o estado de quem abriu precisa acompanhar
    // Quem abriu pode recusar, por exemplo para perguntar se descarta o que foi digitado, e ai ele reabre
    const aoFechar = () => {
      if (dialogo.open) return;
      onCloseRef.current();
      requestAnimationFrame(() => {
        if (dialogo.isConnected && !dialogo.open) dialogo.showModal();
      });
    };
    dialogo.addEventListener("cancel", aoCancelar);
    dialogo.addEventListener("close", aoFechar);
    return () => {
      dialogo.removeEventListener("cancel", aoCancelar);
      dialogo.removeEventListener("close", aoFechar);
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={tituloId}
      aria-describedby={descricao ? descricaoId : undefined}
      // O fundo escuro faz parte do proprio dialog, entao o toque fora do painel chega com ele de alvo
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="mx-auto mt-auto mb-0 max-h-[94dvh] w-full max-w-lg flex-col rounded-t-2xl bg-surface text-ink shadow-xl backdrop:bg-black/50 open:flex sm:my-auto sm:rounded-2xl"
    >
      <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-3">
        <div className="min-w-0 self-center">
          <h2 id={tituloId} className="text-lg font-semibold text-ink">
            {titulo}
          </h2>
          {descricao ? (
            <p id={descricaoId} className="mt-0.5 text-sm text-muted">
              {descricao}
            </p>
          ) : null}
        </div>
        <Button type="button" variant="ghost" className="-mr-2 w-11 shrink-0" onClick={onClose} aria-label="Fechar">
          ✕
        </Button>
      </div>

      <div
        className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-4 ${
          rodape ? "pb-4" : "pb-[calc(1rem_+_env(safe-area-inset-bottom))]"
        }`}
      >
        {children}
      </div>

      {rodape ? (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 pt-3 pb-[calc(0.75rem_+_env(safe-area-inset-bottom))]">
          {rodape}
        </div>
      ) : null}
    </dialog>
  );
}
