"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { ApiError } from "@/lib/api";
import { buscaDaPosicao, lerPosicao, partesDaData, rotaDoCalendario } from "@/lib/calendario";
import { formatBRL, formatDate } from "@/lib/format";
import { LISTA_VEICULOS } from "@/lib/offline-cache";
import { toIsoDate } from "@/lib/periods";
import { avisarAlteracao, executarOuEnfileirar, useEstadoSincronizacao, useOperacoesPorCaminho } from "@/lib/sync";
import type { MaintenanceDetail, VehiclesResponse } from "@/lib/types";
import { useFamilyData } from "@/lib/use-family-data";
import { nomeDoVeiculo } from "@/lib/veiculos";
import { Confirmacao } from "@/components/manutencao/confirmacao";
import { ManutencaoDialogo } from "@/components/manutencao/manutencao-dialogo";
import { AnexarNotaDialogo, NotaDaManutencaoCard } from "@/components/manutencao/nota-do-detalhe";
import { Alert, Badge, Button, Card, PageTitle, Spinner } from "@/components/ui";

export default function ManutencaoPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <DetalheDaManutencao />
    </Suspense>
  );
}

function DetalheDaManutencao() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const params = useSearchParams();
  const { data, loading, error, familyId } = useFamilyData(
    `/maintenances/${id}`,
    (raw) => raw as { userId: string; maintenance: MaintenanceDetail },
  );
  const veiculos = useFamilyData(LISTA_VEICULOS, (raw) => raw as VehiclesResponse).data;
  const { offline } = useEstadoSincronizacao();
  const caminho = familyId ? `/families/${familyId}/maintenances/${id}` : undefined;
  const exclusaoNaFila = useOperacoesPorCaminho(caminho).some((op) => op.method === "DELETE");

  const [aberto, setAberto] = useState<"editar" | "nota" | "excluir" | null>(null);
  const [excluindo, setExcluindo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState("");

  if (loading) return <Spinner />;

  const manutencao = data?.maintenance;
  // Quem abriu pelo calendario volta para onde estava. Por outro caminho, vale o dia da manutencao
  const origem = params.has("mes") ? lerPosicao(params, toIsoDate(new Date())) : manutencao ? partesDaData(manutencao.maintenance_date) : null;
  const voltar = (
    // Troca a entrada do historico, para o voltar do aparelho nao ficar indo e vindo entre as duas telas
    <Link
      href={origem ? rotaDoCalendario(origem) : "/app/manutencoes"}
      replace
      className="inline-flex h-9 items-center rounded-xl px-3 text-sm font-medium text-ink hover:bg-surface-2"
    >
      Voltar
    </Link>
  );

  if (!data || !manutencao || !familyId) {
    return (
      <div className="flex flex-col items-start gap-3">
        <Alert>{offline ? "Sem internet. Abra esta manutenção quando houver sinal." : (error ?? "Manutenção não encontrada")}</Alert>
        {voltar}
      </div>
    );
  }

  const podeAlterar = manutencao.created_by === data.userId && !exclusaoNaFila;
  const { vehicle: veiculo, fiscal_note: nota } = manutencao;

  function aoSalvar(dataNova: string) {
    setAberto(null);
    setAviso("Alterações salvas.");
    // Com a data trocada, voltar ao dia antigo mostraria uma lista sem esta manutencao
    if (dataNova !== manutencao?.maintenance_date) {
      window.history.replaceState(null, "", buscaDaPosicao(partesDaData(dataNova)));
    }
    avisarAlteracao();
  }

  function aoMudarNota(texto: string) {
    setAberto(null);
    setAviso(texto);
    avisarAlteracao();
  }

  async function excluir() {
    if (!familyId || !caminho || !origem || !manutencao) return;
    setErro(null);
    setExcluindo(true);
    try {
      await executarOuEnfileirar({ purchaseId: null, familyId, method: "DELETE", path: caminho, body: undefined, previa: manutencao });
      router.replace(rotaDoCalendario(origem));
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível excluir agora. Tente de novo.");
      setExcluindo(false);
    }
  }

  return (
    <>
      <PageTitle title={`Manutenção de ${formatDate(manutencao.maintenance_date)}`} subtitle={nomeDoVeiculo(veiculo)} action={voltar} />

      <p role="status" className={aviso ? "mb-4 rounded-xl bg-brand-soft px-3.5 py-2.5 text-sm text-brand-ink" : "sr-only"}>
        {aviso}
      </p>
      {exclusaoNaFila ? <div className="mb-4"><Alert tone="info">Exclusão aguardando envio.</Alert></div> : null}

      <div className="flex flex-col gap-4">
        <Card>
          <p className="text-sm text-muted">Valor</p>
          <p className="text-2xl font-semibold tabular-nums text-ink">{formatBRL(manutencao.value)}</p>

          <h2 className="mt-4 text-sm text-muted">O que foi feito</h2>
          <ul className="mt-1 list-disc pl-5 text-ink marker:text-muted">
            {manutencao.services.map((servico) => (
              <li key={servico} className="break-words">
                {servico}
              </li>
            ))}
          </ul>

          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-muted">Veículo</dt>
              <dd className="break-words text-ink">
                {nomeDoVeiculo(veiculo)} {veiculo.model_year}, {veiculo.color} {veiculo.active ? null : <Badge>arquivado</Badge>}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Data</dt>
              <dd className="text-ink">{formatDate(manutencao.maintenance_date)}</dd>
            </div>
            {veiculos?.shared || manutencao.created_by !== data.userId ? (
              <div>
                <dt className="text-muted">Registrada por</dt>
                <dd className="break-words text-ink">
                  {manutencao.created_by === data.userId ? "Você" : (manutencao.author_name ?? "Sem nome")}
                </dd>
              </div>
            ) : null}
          </dl>

          {erro ? <div role="alert" className="mt-3"><Alert>{erro}</Alert></div> : null}
          {podeAlterar ? (
            <div className="mt-4 border-t border-line pt-3">
              {aberto === "excluir" ? (
                <Confirmacao acao="Excluir manutenção" carregando={excluindo} onConfirmar={excluir} onCancelar={() => setAberto(null)}>
                  Excluir esta manutenção{nota ? ", com a nota fiscal dela" : ""}? Não dá para desfazer.
                </Confirmacao>
              ) : (
                <>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="secondary" disabled={offline || !veiculos} onClick={() => setAberto("editar")}>
                      Editar
                    </Button>
                    {nota ? null : (
                      <Button size="sm" variant="secondary" disabled={offline} onClick={() => setAberto("nota")}>
                        Anexar nota
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="ml-auto text-signal hover:bg-signal/10"
                      onClick={() => setAberto("excluir")}
                    >
                      Excluir
                    </Button>
                  </div>
                  {offline ? <p className="mt-2 text-xs text-muted">Sem internet. Editar e mexer na nota precisa de sinal.</p> : null}
                </>
              )}
            </div>
          ) : null}
        </Card>

        {nota ? (
          <NotaDaManutencaoCard
            familyId={familyId}
            maintenanceId={manutencao.id}
            nota={nota}
            podeAlterar={podeAlterar}
            offline={offline}
            onAlterada={() => aoMudarNota("Nota retirada. O valor continua o mesmo.")}
          />
        ) : null}
      </div>

      {aberto === "editar" && veiculos ? (
        <ManutencaoDialogo familyId={familyId} dados={veiculos} manutencao={manutencao} onClose={() => setAberto(null)} onSalva={aoSalvar} />
      ) : null}
      {aberto === "nota" ? (
        <AnexarNotaDialogo
          familyId={familyId}
          maintenanceId={manutencao.id}
          valor={manutencao.value}
          onClose={() => setAberto(null)}
          onAnexada={() => aoMudarNota("Nota anexada.")}
        />
      ) : null}
    </>
  );
}
