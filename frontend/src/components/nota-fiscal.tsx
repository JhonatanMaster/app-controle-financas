"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { erroDaNotaInformada, formatarChave } from "@/lib/nota-fiscal";
import { useEhTitular } from "@/lib/session";
import type { FiscalNote, PurchaseItem } from "@/lib/types";
import { CampoNotaFiscal } from "@/components/campo-nota-fiscal";
import { ConferirItensDialog } from "@/components/conferir-itens";
import {
  DadosDaNotaInformada,
  NotaFiscalDialog,
  ResumoDaNotaImportada,
  useDownloadsDaNota,
} from "@/components/nota-fiscal-comum";
import { Alert, Button, Card } from "@/components/ui";

/**
 * Nota fiscal no detalhe da compra. A lida pelo QR Code traz itens e a pagina da SEFAZ; a informada a
 * mao tem so a chave ou o numero, e pode ser corrigida.
 */
export function NotaFiscalCard({
  familyId,
  purchaseId,
  nota,
  itens,
  bloqueado = false,
  onAlterada,
  onExcluida,
}: {
  familyId: string;
  purchaseId: string;
  nota: FiscalNote | null;
  itens: PurchaseItem[];
  /** Com alteracoes da compra ainda na fila offline, excluir ou tirar a nota espera a sincronizacao */
  bloqueado?: boolean;
  onAlterada: () => void;
  onExcluida: () => void;
}) {
  if (nota?.status === "importada") {
    return (
      <NotaImportadaCard familyId={familyId} nota={nota} itens={itens} bloqueado={bloqueado} onAlterada={onAlterada} onExcluida={onExcluida} />
    );
  }
  return <NotaInformadaCard familyId={familyId} purchaseId={purchaseId} nota={nota} onAlterada={onAlterada} />;
}

/**
 * Nota lida pelo QR Code, com os itens, a pagina original da SEFAZ, o download, a conferencia dos
 * itens com o estoque e, para o titular, a exclusao e a retirada da nota da compra
 */
function NotaImportadaCard({
  familyId,
  nota,
  itens,
  bloqueado,
  onAlterada,
  onExcluida,
}: {
  familyId: string;
  nota: FiscalNote;
  itens: PurchaseItem[];
  bloqueado: boolean;
  onAlterada: () => void;
  onExcluida: () => void;
}) {
  const ehTitular = useEhTitular();
  const [aberta, setAberta] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const downloads = useDownloadsDaNota(familyId, nota, itens, setErro);
  const [confirmando, setConfirmando] = useState<"excluir" | "tirar" | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [conferindo, setConferindo] = useState(false);

  const pendentes = itens.filter((i) => !i.stock_item_id && !i.stock_ignored).length;
  const conferidos = itens.length - pendentes;
  const somouNoEstoque = itens.some((i) => i.stock_item_id && (i.stock_added ?? i.stock_factor));

  async function excluir() {
    setErro(null);
    setEnviando(true);
    try {
      await api(`/families/${familyId}/fiscal-notes/${nota.id}`, { method: "DELETE" });
      onExcluida();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Sem conexão. Excluir a nota precisa de internet.");
      setEnviando(false);
    }
  }

  // A compra fica, entao o card volta a ser o de nota informada depois de recarregar
  async function tirarDaCompra() {
    setErro(null);
    setEnviando(true);
    try {
      await api(`/families/${familyId}/fiscal-notes/${nota.id}/detach`, { method: "POST" });
      setConfirmando(null);
      onAlterada();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Sem conexão. Corrigir a compra precisa de internet.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Card className="mb-5">
      <ResumoDaNotaImportada nota={nota} onAbrir={() => setAberta(true)} />

      {erro ? <div className="mt-3"><Alert>{erro}</Alert></div> : null}

      {confirmando === "excluir" ? (
        // Confirmacao no proprio card, porque excluir leva a compra junto e nao tem como desfazer
        <div className="mt-3 flex flex-col gap-3 rounded-xl border border-signal/30 bg-signal/10 p-3">
          <p className="text-sm text-ink">
            Excluir esta nota? A compra registrada por ela também será excluída
            {itens.length > 0 ? `, com ${itens.length === 1 ? "o item" : `os ${itens.length} itens`} e o valor` : ""}.
            {somouNoEstoque ? " O que ela somou no estoque será retirado." : ""} Não dá para desfazer.
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setConfirmando(null)} disabled={enviando}>
              Manter
            </Button>
            <Button size="sm" variant="danger" onClick={excluir} loading={enviando}>
              Excluir nota e compra
            </Button>
          </div>
        </div>
      ) : confirmando === "tirar" ? (
        <div className="mt-3 flex flex-col gap-3 rounded-xl border border-signal/30 bg-signal/10 p-3">
          <p className="text-sm text-ink">
            Tirar esta nota da compra? {itens.length === 1 ? "O item que veio dela sai" : `Os ${itens.length} itens que vieram dela saem`} da compra
            {somouNoEstoque ? ", e o que eles somaram no estoque será retirado" : ""}. A compra continua com a data e o valor atuais, que você
            pode corrigir depois. A forma de pagamento e o nome da loja, que vieram da nota, serão apagados.
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setConfirmando(null)} disabled={enviando}>
              Manter
            </Button>
            <Button size="sm" variant="danger" onClick={tirarDaCompra} loading={enviando}>
              Tirar a nota
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
          <Button size="sm" variant="secondary" onClick={() => setAberta(true)}>
            Ver nota completa
          </Button>
          <Button size="sm" variant="ghost" onClick={downloads.baixarPdf} loading={downloads.gerandoPdf}>
            Baixar PDF
          </Button>
          {pendentes > 0 ? (
            <Button size="sm" variant="secondary" onClick={() => setConferindo(true)}>
              Ligar itens ao estoque ({pendentes})
            </Button>
          ) : conferidos > 0 ? (
            <Button size="sm" variant="ghost" onClick={() => setConferindo(true)}>
              Itens no estoque
            </Button>
          ) : null}
          {/* So o titular, que responde pelo estoque, desfaz o que a nota trouxe */}
          {ehTitular ? (
            <>
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto text-signal hover:bg-signal/10"
                onClick={() => setConfirmando("tirar")}
                disabled={bloqueado}
                title={bloqueado ? "Espere a sincronização terminar" : undefined}
              >
                Esta nota não é desta compra
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="text-signal hover:bg-signal/10"
                onClick={() => setConfirmando("excluir")}
                disabled={bloqueado}
                title={bloqueado ? "Espere a sincronização terminar" : undefined}
              >
                Excluir
              </Button>
            </>
          ) : (
            <span className="ml-auto self-center text-xs text-muted">Só o titular da família corrige compras finalizadas.</span>
          )}
        </div>
      )}

      {conferindo ? (
        <ConferirItensDialog
          familyId={familyId}
          noteId={nota.id}
          onClose={() => {
            // Um Desfazer na conferencia ja mudou o estoque mesmo sem confirmar nada
            setConferindo(false);
            onAlterada();
          }}
          onConcluida={() => {
            setConferindo(false);
            onAlterada();
          }}
        />
      ) : null}

      {aberta ? (
        <NotaFiscalDialog familyId={familyId} nota={nota} itens={itens} downloads={downloads} onClose={() => setAberta(false)} />
      ) : null}
    </Card>
  );
}

/**
 * Nota informada a mao, pela chave ou pelo numero. Mostra o que foi informado, abre a consulta no portal
 * da SEFAZ e permite informar, corrigir ou remover a nota depois.
 */
function NotaInformadaCard({
  familyId,
  purchaseId,
  nota,
  onAlterada,
}: {
  familyId: string;
  purchaseId: string;
  nota: FiscalNote | null;
  onAlterada: () => void;
}) {
  const [editando, setEditando] = useState(false);
  const [valor, setValor] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  function abrirEdicao() {
    setValor(nota?.access_key ? formatarChave(nota.access_key) : nota?.number ? String(nota.number) : "");
    setErro(null);
    setEditando(true);
  }

  async function salvar(notaFiscal: string | null) {
    if (notaFiscal && erroDaNotaInformada(notaFiscal)) return;
    setErro(null);
    setSalvando(true);
    try {
      await api(`/families/${familyId}/purchases/${purchaseId}/fiscal-note`, { method: "PUT", body: { notaFiscal } });
      setEditando(false);
      onAlterada();
    } catch (err) {
      // Como o valor, a nota nao entra na fila offline, porque a chave pode estar em outra compra e
      // a pessoa precisa saber na hora
      setErro(err instanceof ApiError ? err.message : "Sem conexão. Salvar a nota precisa de internet.");
    } finally {
      setSalvando(false);
    }
  }

  if (editando) {
    return (
      <Card className="mb-5">
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            salvar(valor.trim() || null);
          }}
        >
          <CampoNotaFiscal value={valor} onChange={setValor} autoFocus />
          {erro ? <Alert>{erro}</Alert> : null}
          <div className="flex flex-wrap justify-end gap-2">
            {nota ? (
              <Button type="button" variant="ghost" className="mr-auto text-signal hover:bg-signal/10" onClick={() => salvar(null)} disabled={salvando}>
                Remover nota
              </Button>
            ) : null}
            <Button type="button" variant="ghost" onClick={() => setEditando(false)} disabled={salvando}>
              Cancelar
            </Button>
            <Button type="submit" loading={salvando} disabled={!valor.trim() || !!erroDaNotaInformada(valor)}>
              Salvar
            </Button>
          </div>
        </form>
      </Card>
    );
  }

  if (!nota) {
    return (
      <div className="mb-5">
        <Button variant="secondary" size="sm" onClick={abrirEdicao}>
          + Informar nota fiscal
        </Button>
      </div>
    );
  }

  return (
    <Card className="mb-5">
      <DadosDaNotaInformada nota={nota}>
        <Button size="sm" variant="ghost" onClick={abrirEdicao}>
          Editar
        </Button>
      </DadosDaNotaInformada>
    </Card>
  );
}
