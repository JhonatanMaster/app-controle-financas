"use client";

import Link from "next/link";
import { useState } from "react";
import { ApiError } from "@/lib/api";
import { buscaDaPosicao, isoDoDia, nomeDoMes, somarValores, type Posicao } from "@/lib/calendario";
import { formatBRL, formatDate } from "@/lib/format";
import type { ManutencaoNaTela } from "@/lib/manutencao-offline";
import { nomeDoModelo } from "@/lib/nota-fiscal";
import { avisarAlteracao, executarOuEnfileirar } from "@/lib/sync";
import { nomeDoVeiculo } from "@/lib/veiculos";
import { Confirmacao } from "@/components/manutencao/confirmacao";
import { Alert, Badge, Button } from "@/components/ui";

const SERVICOS_VISIVEIS = 2;

/** Manutencoes do dia escolhido ou, sem dia, do mes inteiro */
export function ListaDeManutencoes({
  manutencoes,
  carregando,
  erro,
  posicao,
  familyId,
  userId,
  compartilhado,
  onAdicionar,
  onExcluida,
}: {
  manutencoes: ManutencaoNaTela[];
  carregando: boolean;
  erro: string | null;
  posicao: Posicao & { mes: number };
  familyId: string;
  userId: string;
  compartilhado: boolean;
  onAdicionar: (iso: string) => void;
  onExcluida: () => void;
}) {
  const { ano, mes, dia } = posicao;

  return (
    <section aria-label="Manutenções" className="min-w-0">
      <div className="flex min-h-7 items-baseline justify-between gap-3">
        <h3 aria-live="polite" className="text-base font-semibold text-ink">
          {dia === null ? nomeDoMes(mes) : `${dia} de ${nomeDoMes(mes).toLowerCase()}`}
        </h3>
        {manutencoes.length > 0 ? (
          <span className="text-sm font-semibold tabular-nums text-ink">{formatBRL(somarValores(manutencoes))}</span>
        ) : null}
      </div>

      {erro ? <div className="mt-2"><Alert>{erro}</Alert></div> : null}

      {manutencoes.length > 0 ? (
        <ul className="mt-2 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface shadow-sm">
          {manutencoes.map((manutencao) => (
            <li key={manutencao.id}>
              {manutencao.pendente ? (
                <LinhaPendente manutencao={manutencao} familyId={familyId} mostrarData={dia === null} onExcluida={onExcluida} />
              ) : (
                <Link
                  href={`/app/manutencoes/${manutencao.id}${buscaDaPosicao(posicao)}`}
                  className="block px-4 py-3 outline-offset-[-2px] hover:bg-surface-2"
                >
                  <Conteudo
                    manutencao={manutencao}
                    mostrarData={dia === null}
                    autor={compartilhado ? (manutencao.created_by === userId ? "você" : (manutencao.author_name ?? "Sem nome")) : null}
                  />
                </Link>
              )}
            </li>
          ))}
        </ul>
      ) : erro ? null : (
        <p className="mt-2 text-sm text-muted">
          {carregando
            ? "Carregando…"
            : dia === null
              ? "Nenhuma manutenção neste mês. Toque em um dia para registrar."
              : "Nenhuma manutenção neste dia."}
        </p>
      )}

      {dia !== null ? (
        <Button variant="secondary" className="mt-3 w-full" onClick={() => onAdicionar(isoDoDia(ano, mes, dia))}>
          + Adicionar neste dia
        </Button>
      ) : null}
    </section>
  );
}

function Conteudo({ manutencao, mostrarData, autor }: { manutencao: ManutencaoNaTela; mostrarData: boolean; autor: string | null }) {
  const { services: servicos, fiscal_note: nota } = manutencao;
  const escondidos = servicos.length - SERVICOS_VISIVEIS;

  return (
    <span className="flex items-start justify-between gap-3">
      <span className="min-w-0">
        {servicos.slice(0, SERVICOS_VISIVEIS).map((servico) => (
          <span key={servico} className="block truncate font-medium text-ink">
            {servico}
          </span>
        ))}
        {escondidos > 0 ? <span className="block text-sm text-muted">mais {escondidos}</span> : null}
        <span className="mt-0.5 block truncate text-xs text-muted">
          {[mostrarData ? formatDate(manutencao.maintenance_date).slice(0, 5) : null, nomeDoVeiculo(manutencao.vehicle), autor]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        <span className="font-semibold tabular-nums text-ink">{formatBRL(manutencao.value)}</span>
        {nota ? <Badge tone="brand">{nota.model ? nomeDoModelo(nota.model) : "Nota"}</Badge> : null}
        {manutencao.pendente ? <Badge tone="warn">aguardando envio</Badge> : null}
      </span>
    </span>
  );
}

/** Ainda nao existe no servidor, entao nao tem detalhe para abrir, e excluir fica aqui mesmo */
function LinhaPendente({
  manutencao,
  familyId,
  mostrarData,
  onExcluida,
}: {
  manutencao: ManutencaoNaTela;
  familyId: string;
  mostrarData: boolean;
  onExcluida: () => void;
}) {
  const [confirmando, setConfirmando] = useState(false);
  const [excluindo, setExcluindo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function excluir() {
    setErro(null);
    setExcluindo(true);
    try {
      // Vai para o fim da fila, depois do registro, entao funciona mesmo se ele ja estiver sendo enviado
      const destino = await executarOuEnfileirar({
        purchaseId: null,
        familyId,
        method: "DELETE",
        path: `/families/${familyId}/maintenances/${manutencao.id}`,
        body: undefined,
        previa: manutencao,
      });
      if (destino === "enviada") avisarAlteracao();
      onExcluida();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Não foi possível excluir agora. Tente de novo.");
      setExcluindo(false);
    }
  }

  return (
    <div className="px-4 py-3">
      <Conteudo manutencao={manutencao} mostrarData={mostrarData} autor={null} />
      {confirmando ? (
        <div className="mt-2">
          <Confirmacao acao="Excluir" carregando={excluindo} onConfirmar={excluir} onCancelar={() => setConfirmando(false)}>
            Excluir esta manutenção, que ainda não foi enviada?
          </Confirmacao>
        </div>
      ) : (
        <Button size="sm" variant="ghost" className="-ml-3 text-signal hover:bg-signal/10" onClick={() => setConfirmando(true)}>
          Excluir
        </Button>
      )}
      {erro ? <div role="alert" className="mt-2"><Alert>{erro}</Alert></div> : null}
    </div>
  );
}
