"use client";

import { useEffect, useRef, useState } from "react";
import { apiArquivo, ApiError } from "@/lib/api";
import { entregarArquivo } from "@/lib/entregar-arquivo";
import { formatBRL } from "@/lib/format";
import { baixarArquivo } from "@/lib/nota-fiscal";
import { periodRangeLabel } from "@/lib/periods";
import { consultaDoRelatorio, relatorioVazio, type Filtro, type Relatorio } from "@/lib/relatorios";
import { useEstadoSincronizacao } from "@/lib/sync";
import { useFamilyData } from "@/lib/use-family-data";
import { DetalheDoRelatorio } from "@/components/relatorio/detalhe";
import { EnviarPorEmail } from "@/components/relatorio/enviar-por-email";
import { Alert, Button, Card } from "@/components/ui";

/**
 * Relatorio de um filtro valido, com o PDF e o envio. A pagina monta outro a cada filtro, entao nem os
 * numeros, nem um PDF que ainda vinha, nem um aviso de envio passam para o filtro novo.
 */
export function ResultadoDoRelatorio({ filtro, alturaMinima }: { filtro: Filtro; alturaMinima: number }) {
  const consulta = consultaDoRelatorio(filtro);
  const { data: relatorio, error, loading, reload, familyId, origemCache } = useFamilyData(
    `/reports/${filtro.tipo}?${consulta}`,
    (raw) => raw as Relatorio,
  );
  const { offline } = useEstadoSincronizacao();
  const [enviandoEmail, setEnviandoEmail] = useState(false);
  const [baixando, setBaixando] = useState(false);
  // PDF que ja chegou e espera outro toque, porque o navegador recusou abrir a folha de compartilhar
  const [pronto, setPronto] = useState<File | null>(null);
  const [erroDoPdf, setErroDoPdf] = useState<string | null>(null);
  const [aviso, setAviso] = useState("");
  const baixandoRef = useRef<AbortController | null>(null);

  useEffect(() => () => baixandoRef.current?.abort(), []);

  async function entregar(arquivo: File) {
    setPronto((await entregarArquivo(arquivo)) === "precisa_de_toque" ? arquivo : null);
  }

  async function baixar() {
    if (!familyId || baixandoRef.current) return;
    const controle = new AbortController();
    baixandoRef.current = controle;
    setErroDoPdf(null);
    setPronto(null);
    setAviso("");
    setBaixando(true);
    try {
      const arquivo = await apiArquivo(`/families/${familyId}/reports/${filtro.tipo}/pdf?${consulta}`, "relatorio.pdf", controle.signal);
      // Quem trocou o filtro durante a espera nao quer mais este arquivo
      if (!controle.signal.aborted) await entregar(arquivo);
    } catch (err) {
      if (controle.signal.aborted) return;
      setErroDoPdf(err instanceof ApiError ? err.message : "Sem conexão. Baixar o PDF precisa de internet.");
    } finally {
      baixandoRef.current = null;
      setBaixando(false);
    }
  }

  const vazio = !!relatorio && relatorioVazio(relatorio);
  const semAcoes = !relatorio || vazio || offline;

  return (
    <section
      aria-label="Resultado do relatório"
      aria-busy={loading}
      // Na troca de filtro guarda o tamanho do resultado anterior, para a pagina nao encolher e voltar
      style={loading ? { minHeight: alturaMinima } : undefined}
      className="flex flex-col gap-4"
    >
      <Card>
        <p className="text-sm text-muted">
          {relatorio && relatorio.tipo === "manutencao" && relatorio.veiculo
            ? `${relatorio.titulo}, ${relatorio.veiculo.nome}`
            : (relatorio?.titulo ?? "Total")}
        </p>
        <p className="mt-0.5 text-3xl font-semibold break-words tabular-nums text-ink">
          {relatorio ? formatBRL(relatorio.total) : loading ? <Esqueleto className="h-9 w-40" /> : "—"}
        </p>
        <p className="mt-1 text-sm text-muted">{periodRangeLabel(filtro.de, filtro.ate)}</p>

        <div className="mt-4 grid grid-cols-2 gap-2 sm:flex">
          <Button className="px-2 sm:px-4" onClick={baixar} loading={baixando} disabled={semAcoes}>
            Baixar PDF
          </Button>
          <Button
            variant="secondary"
            className="px-2 sm:px-4"
            disabled={semAcoes}
            onClick={() => {
              setAviso("");
              setEnviandoEmail(true);
            }}
          >
            Enviar por e-mail
          </Button>
        </div>
        {offline ? <p className="mt-2 text-xs text-muted">Sem internet. O PDF e o e-mail precisam de sinal.</p> : null}

        {pronto ? (
          <div className="mt-3 rounded-xl border border-line bg-surface-2/60 p-3">
            <p role="status" className="text-sm text-ink">
              O PDF está pronto.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => entregar(pronto)}>
                Salvar ou compartilhar
              </Button>
              <Button size="sm" variant="ghost" onClick={() => baixarArquivo(pronto.name, pronto)}>
                Baixar arquivo
              </Button>
            </div>
          </div>
        ) : null}
        {erroDoPdf ? <div role="alert" className="mt-3"><Alert>{erroDoPdf}</Alert></div> : null}
        <p role="status" className={aviso ? "mt-3 rounded-xl bg-brand-soft px-3.5 py-2.5 text-sm break-words text-brand-ink" : "sr-only"}>
          {aviso}
        </p>
      </Card>

      {origemCache ? <Alert tone="info">Números guardados neste aparelho na última consulta. Eles podem ter mudado.</Alert> : null}

      {loading ? (
        <Card className="flex flex-col gap-4">
          <span className="sr-only">Carregando o relatório…</span>
          {[0, 1, 2, 3, 4].map((i) => (
            <Esqueleto key={i} className="h-8 w-full" />
          ))}
        </Card>
      ) : null}

      {!relatorio && error && !loading ? (
        <div role="alert" className="flex flex-col items-start gap-3">
          <Alert>
            {offline ? "Sem internet. Este relatório ainda não foi aberto neste aparelho." : `Não foi possível carregar o relatório. ${error}`}
          </Alert>
          <Button variant="secondary" onClick={reload}>
            Tentar de novo
          </Button>
        </div>
      ) : null}

      {relatorio && relatorio.avisos.length > 0 ? (
        <Alert tone="info">
          {relatorio.avisos.map((texto) => (
            <p key={texto}>{texto}</p>
          ))}
        </Alert>
      ) : null}
      {vazio ? (
        <p className="rounded-2xl border border-dashed border-line px-6 py-10 text-center text-sm text-muted">Nada registrado neste período.</p>
      ) : null}
      {relatorio && !vazio ? <DetalheDoRelatorio relatorio={relatorio} /> : null}

      {enviandoEmail && relatorio && familyId ? (
        <EnviarPorEmail
          familyId={familyId}
          filtro={filtro}
          relatorio={relatorio}
          onClose={() => setEnviandoEmail(false)}
          onEnviado={(email) => {
            setEnviandoEmail(false);
            setAviso(`Relatório enviado para ${email}.`);
          }}
        />
      ) : null}
    </section>
  );
}

function Esqueleto({ className }: { className: string }) {
  return <span aria-hidden className={`block rounded-lg bg-surface-2 motion-safe:animate-pulse ${className}`} />;
}
