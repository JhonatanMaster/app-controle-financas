"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { lerFalhaDaNota, type FalhaDaNota, type NotaLida } from "@/lib/nota-da-manutencao";
import type { MaintenanceDetail } from "@/lib/types";
import { Dialogo } from "@/components/dialogo";
import { Confirmacao } from "@/components/manutencao/confirmacao";
import { AvisoDaFalha, LeituraDaNota, ResumoDaNota } from "@/components/manutencao/nota-da-manutencao";
import { DadosDaNotaInformada, NotaFiscalDialog, ResumoDaNotaImportada, useDownloadsDaNota } from "@/components/nota-fiscal-comum";
import { Alert, Button, Card } from "@/components/ui";

type NotaDoDetalhe = NonNullable<MaintenanceDetail["fiscal_note"]>;

/** Nota no detalhe da manutencao. Quem lancou pode tirar a nota, e o valor da manutencao fica */
export function NotaDaManutencaoCard({
  familyId,
  maintenanceId,
  nota,
  podeAlterar,
  offline,
  onAlterada,
}: {
  familyId: string;
  maintenanceId: string;
  nota: NotaDoDetalhe;
  podeAlterar: boolean;
  offline: boolean;
  onAlterada: () => void;
}) {
  const [aberta, setAberta] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const downloads = useDownloadsDaNota(familyId, nota, nota.items, setErro);
  const importada = nota.status === "importada";

  async function tirar() {
    setErro(null);
    setEnviando(true);
    try {
      await api(`/families/${familyId}/maintenances/${maintenanceId}/fiscal-note`, { method: "DELETE" });
      onAlterada();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Sem conexão. Tirar a nota precisa de internet.");
      setEnviando(false);
      setConfirmando(false);
    }
  }

  const botaoTirar =
    podeAlterar && !confirmando ? (
      <Button
        size="sm"
        variant="ghost"
        className="text-signal hover:bg-signal/10"
        disabled={offline}
        onClick={() => setConfirmando(true)}
      >
        Tirar nota
      </Button>
    ) : null;

  return (
    <Card>
      {importada ? (
        <>
          <ResumoDaNotaImportada nota={nota} onAbrir={() => setAberta(true)} />
          <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
            <Button size="sm" variant="secondary" onClick={() => setAberta(true)}>
              Ver nota completa
            </Button>
            <Button size="sm" variant="ghost" onClick={downloads.baixarPdf} loading={downloads.gerandoPdf}>
              Baixar PDF
            </Button>
            {botaoTirar}
          </div>
        </>
      ) : (
        <DadosDaNotaInformada nota={nota}>{botaoTirar}</DadosDaNotaInformada>
      )}

      {confirmando ? (
        <div className="mt-3">
          <Confirmacao acao="Tirar a nota" carregando={enviando} onConfirmar={tirar} onCancelar={() => setConfirmando(false)}>
            Tirar a nota desta manutenção? O valor e os serviços continuam como estão.
          </Confirmacao>
        </div>
      ) : null}
      {erro ? <div role="alert" className="mt-3"><Alert>{erro}</Alert></div> : null}

      {aberta ? (
        <NotaFiscalDialog
          familyId={familyId}
          nota={nota}
          itens={nota.items}
          temPagina={nota.has_html}
          downloads={downloads}
          onClose={() => setAberta(false)}
        />
      ) : null}
    </Card>
  );
}

/** Anexa a nota a uma manutencao que ja existe. O valor informado pela pessoa nao muda */
export function AnexarNotaDialogo({
  familyId,
  maintenanceId,
  valor,
  onClose,
  onAnexada,
}: {
  familyId: string;
  maintenanceId: string;
  valor: number;
  onClose: () => void;
  onAnexada: () => void;
}) {
  const [nota, setNota] = useState<NotaLida | null>(null);
  const [falha, setFalha] = useState<FalhaDaNota | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function anexar(lida: NotaLida, apenasChave = lida.envio.apenasChave) {
    setFalha(null);
    setEnviando(true);
    try {
      await api(`/families/${familyId}/maintenances/${maintenanceId}/fiscal-note`, {
        method: "PUT",
        body: { ...lida.envio, apenasChave },
      });
      onAnexada();
    } catch (err) {
      setFalha(lerFalhaDaNota(err));
      setEnviando(false);
    }
  }

  return (
    <Dialogo
      titulo="Anexar nota"
      // Fechar no meio do envio esconderia se ele deu certo
      onClose={() => (enviando ? undefined : onClose())}
      rodape={
        nota ? (
          <>
            {falha ? <AvisoDaFalha falha={falha} onSair={onClose} /> : null}
            {falha?.podeSeguirSoComChave ? (
              <Button variant="secondary" onClick={() => anexar(nota, true)} disabled={enviando}>
                Anexar só com a chave
              </Button>
            ) : null}
            <Button onClick={() => anexar(nota)} loading={enviando}>
              Anexar nota
            </Button>
          </>
        ) : undefined
      }
    >
      {nota ? (
        <>
          <ResumoDaNota previa={nota.previa} valor={valor} valorFixo onTirar={() => {
              setNota(null);
              setFalha(null);
            }} />
          <p className="mt-3 text-sm text-muted">O valor da manutenção continua o que você informou.</p>
        </>
      ) : (
        <LeituraDaNota familyId={familyId} onVoltar={onClose} onLida={setNota} onSair={onClose} />
      )}
    </Dialogo>
  );
}
