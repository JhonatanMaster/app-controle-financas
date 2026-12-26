"use client";

import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { formatQty } from "@/lib/format";
import type { PurchaseItem } from "@/lib/types";
import { Alert, Button, Input, InputMoeda } from "@/components/ui";

/** Mensagem das correcoes quando a requisicao nem chegou ao servidor */
export const ERRO_SEM_REDE_NA_CORRECAO = "Sem conexão. Corrigir a compra precisa de internet.";

// Mesmo teto da API
const QUANTIDADE_MAXIMA = 100000;

/** Total da linha nos centavos, como a API e o banco calculam */
function totalDaLinha(quantidade: number, preco: number) {
  return Math.round(Number((quantidade * preco * 100).toPrecision(12))) / 100;
}

function lerQuantidade(texto: string): number | null {
  const n = Number(texto.trim().replace(",", "."));
  return Number.isFinite(n) && n > 0 && n <= QUANTIDADE_MAXIMA ? n : null;
}

/**
 * Quanto o estoque muda se o item passar a ter a quantidade informada. So o item que somou de fato
 * mexe no estoque, e a conta e a mesma do banco, pela anotacao do que ele ja somou.
 *
 * @returns Nulo quando a correcao nao muda o estoque.
 */
export function mudancaNoEstoque(item: PurchaseItem, quantidade: number): number | null {
  if (!item.stock_item_id || item.stock_ignored || item.stock_added === null || item.stock_added === undefined) return null;
  const nova = Math.round(quantidade * (item.stock_factor ?? 1) * 1000) / 1000;
  const diferenca = Math.round((nova - Number(item.stock_added)) * 1000) / 1000;
  return diferenca === 0 ? null : diferenca;
}

function previaDoEstoque(item: PurchaseItem, quantidade: number | null) {
  if (quantidade === null) return null;
  const diferenca = mudancaNoEstoque(item, quantidade);
  if (diferenca === null) return null;
  const nome = item.stock_items?.name ?? item.item_name;
  const unidade = item.stock_items?.unit ?? "un";
  return diferenca > 0
    ? `O estoque de ${nome} vai subir ${formatQty(diferenca)} ${unidade}.`
    : `O estoque de ${nome} vai descer ${formatQty(-diferenca)} ${unidade}, sem ficar negativo.`;
}

/**
 * Correcao de um item de compra finalizada, so para o titular. Vai direto para a API e nunca para a
 * fila offline, porque esbarra na permissao do titular e mexe no estoque, e a pessoa precisa saber
 * na hora se deu certo.
 */
export function CorrigirItemDialog({
  familyId,
  purchaseId,
  item,
  daNota,
  onClose,
  onDone,
}: {
  familyId: string;
  purchaseId: string;
  item: PurchaseItem;
  /** Item de compra com nota lida pelo QR Code, cujo nome e a chave do vinculo aprendido */
  daNota: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const temTotal = item.total_price !== undefined && item.total_price !== null;
  const [nome, setNome] = useState(item.item_name);
  const [quantidadeTexto, setQuantidadeTexto] = useState(String(item.quantity).replace(".", ","));
  const [preco, setPreco] = useState<number | null>(item.unit_price);
  // Abre com o total gravado, que veio arredondado do caixa e nem sempre bate com quantidade vezes
  // preco. Volta a nulo, e o campo mostra o calculado, so quando a quantidade ou o preco mudam
  const [totalDigitado, setTotalDigitado] = useState<number | null>(item.total_price ?? null);
  const [confirmandoRemocao, setConfirmandoRemocao] = useState(false);
  const [enviando, setEnviando] = useState<"salvar" | "remover" | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const quantidade = lerQuantidade(quantidadeTexto);
  const totalCalculado = quantidade !== null && preco !== null ? totalDaLinha(quantidade, preco) : (item.total_price ?? null);
  const total = totalDigitado ?? totalCalculado;
  const previa = previaDoEstoque(item, quantidade);
  const somouNoEstoque = mudancaNoEstoque(item, 0) !== null;

  useEffect(() => {
    const fechar = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", fechar);
    return () => window.removeEventListener("keydown", fechar);
  }, [onClose]);

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (quantidade === null) {
      setErro("Quantidade inválida");
      return;
    }
    if (!daNota && !nome.trim()) {
      setErro("Informe o nome do item");
      return;
    }
    // Salvar sem mudar nada nao registra uma correcao que ninguem pediu
    const semMudanca =
      (daNota || nome.trim() === item.item_name) &&
      quantidade === Number(item.quantity) &&
      preco === item.unit_price &&
      (!temTotal || total === item.total_price);
    if (semMudanca) {
      onClose();
      return;
    }
    setErro(null);
    setEnviando("salvar");
    try {
      await api(`/families/${familyId}/purchases/${purchaseId}/finalized-items/${item.id}`, {
        method: "PATCH",
        body: {
          ...(daNota ? {} : { itemName: nome.trim() }),
          quantity: quantidade,
          ...(preco !== null ? { unitPrice: preco } : {}),
          ...(temTotal && total !== null ? { totalPrice: total } : {}),
        },
      });
      onDone();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : ERRO_SEM_REDE_NA_CORRECAO);
      setEnviando(null);
    }
  }

  async function remover() {
    setErro(null);
    setEnviando("remover");
    try {
      await api(`/families/${familyId}/purchases/${purchaseId}/finalized-items/${item.id}`, { method: "DELETE" });
      onDone();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : ERRO_SEM_REDE_NA_CORRECAO);
      setEnviando(null);
    }
  }

  return (
    <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/40 p-4 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Corrigir item"
        className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl bg-surface p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-lg font-semibold text-ink">Corrigir item</h2>
        <p className="mt-1 text-sm text-muted">A correção fica registrada no histórico da compra.</p>
        {erro ? <div className="mt-3"><Alert>{erro}</Alert></div> : null}

        {confirmandoRemocao ? (
          <div className="mt-4 flex flex-col gap-3 rounded-xl border border-signal/30 bg-signal/10 p-3">
            <p className="text-sm text-ink">
              Remover {item.item_name} desta compra?{somouNoEstoque ? " O que ele somou no estoque será retirado." : ""}
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setConfirmandoRemocao(false)} disabled={enviando === "remover"}>
                Manter
              </Button>
              <Button size="sm" variant="danger" onClick={remover} loading={enviando === "remover"}>
                Remover item
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={salvar} className="mt-4 flex flex-col gap-3">
            <Input
              label="Nome"
              name="itemName"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              disabled={daNota}
              maxLength={200}
              hint={daNota ? "O nome vem da nota e não muda" : undefined}
            />
            <Input
              label="Quantidade"
              name="quantity"
              inputMode="decimal"
              required
              value={quantidadeTexto}
              onChange={(e) => {
                setQuantidadeTexto(e.target.value);
                setTotalDigitado(null);
              }}
            />
            <InputMoeda
              label="Preço unitário"
              name="unitPrice"
              value={preco}
              onValueChange={(valor) => {
                setPreco(valor);
                setTotalDigitado(null);
              }}
            />
            {temTotal ? (
              <InputMoeda
                label="Total da linha"
                name="totalPrice"
                value={total}
                onValueChange={setTotalDigitado}
                hint="Calculado pela quantidade e pelo preço. Ajuste se o cupom mostrar outro valor."
              />
            ) : null}
            {previa ? <Alert tone="info">{previa}</Alert> : null}

            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                className="mr-auto text-signal hover:bg-signal/10"
                onClick={() => setConfirmandoRemocao(true)}
                disabled={enviando !== null}
              >
                Remover item
              </Button>
              <Button type="button" variant="ghost" onClick={onClose} disabled={enviando !== null}>
                Cancelar
              </Button>
              <Button type="submit" loading={enviando === "salvar"}>
                Salvar
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
