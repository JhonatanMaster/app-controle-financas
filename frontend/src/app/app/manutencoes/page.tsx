"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useRef, useState } from "react";
import { anosDoCalendario, lerPosicao, partesDaData, rotaDoCalendario, type Posicao } from "@/lib/calendario";
import { formatDate } from "@/lib/format";
import { anosNaFila } from "@/lib/manutencao-offline";
import { LISTA_VEICULOS } from "@/lib/offline-cache";
import { toIsoDate } from "@/lib/periods";
import { avisarAlteracao, useEstadoSincronizacao, useOperacoesPorCaminho } from "@/lib/sync";
import type { Vehicle, VehiclesResponse } from "@/lib/types";
import { useFamilyData } from "@/lib/use-family-data";
import { veiculosParaLancar } from "@/lib/veiculos";
import { VisaoDoAno } from "@/components/calendario/visao-do-ano";
import { VisaoDoMes } from "@/components/calendario/visao-do-mes";
import { CartaoVeiculos } from "@/components/manutencao/cartao-veiculos";
import { CartaoCompartilhamento } from "@/components/manutencao/compartilhamento";
import { ManutencaoDialogo } from "@/components/manutencao/manutencao-dialogo";
import { VeiculoDialogo } from "@/components/manutencao/veiculo-dialogo";
import { Alert, Button, Card, PageTitle, Spinner } from "@/components/ui";

type Aberto =
  // seguirPara guarda a data quando o cadastro do veiculo foi aberto no caminho de registrar uma manutencao
  | { tipo: "veiculo"; veiculo?: Vehicle; seguirPara?: { data?: string } }
  | { tipo: "manutencao"; data?: string; veiculoId?: string };

export default function ManutencoesPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Manutencoes />
    </Suspense>
  );
}

function Manutencoes() {
  const params = useSearchParams();
  const { data: dados, loading, error, familyId, reload, atualizarLocal } = useFamilyData(LISTA_VEICULOS, (raw) => raw as VehiclesResponse);
  const operacoes = useOperacoesPorCaminho(familyId ? `/families/${familyId}/maintenances` : undefined);
  const { offline } = useEstadoSincronizacao();
  const [aberto, setAberto] = useState<Aberto | null>(null);
  const [aviso, setAviso] = useState("");
  // Mes aberto a partir da visao do ano, com o ponto da tela em que ele estava
  const [mesTocado, setMesTocado] = useState<{ ano: number; mes: number; origem: string } | null>(null);
  const conteudoRef = useRef<HTMLDivElement>(null);

  const hoje = toIsoDate(new Date());
  const posicao = lerPosicao(params, hoje);

  // Direto no historico do navegador, sem pedir a pagina de novo ao servidor, entao funciona sem sinal
  function irPara(nova: Posicao, modo: "empilhar" | "trocar") {
    const rota = rotaDoCalendario(nova);
    if (modo === "empilhar") window.history.pushState(null, "", rota);
    else window.history.replaceState(null, "", rota);
  }

  function abrirMes(ano: number, mes: number, botao: HTMLElement) {
    const tocado = botao.getBoundingClientRect();
    const area = conteudoRef.current?.getBoundingClientRect();
    const x = tocado.left + tocado.width / 2 - (area?.left ?? 0);
    // A visao do mes comeca no topo da tela, qualquer que fosse a rolagem da pagina
    const y = Math.max(0, tocado.top + tocado.height / 2 - 120);
    setAviso("");
    setMesTocado({ ano, mes, origem: `${Math.round(x)}px ${Math.round(y)}px` });
    irPara({ ano, mes, dia: null }, "empilhar");
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function voltarAoAno() {
    // Quem veio do proprio ano volta no historico, para o botao do aparelho nao passar por ele duas vezes
    if (mesTocado?.ano === posicao.ano) window.history.back();
    else irPara({ ano: posicao.ano, mes: null, dia: null }, "trocar");
  }

  function novaManutencao(data?: string) {
    if (!dados) return;
    setAviso("");
    setAberto(
      veiculosParaLancar(dados).length > 0 ? { tipo: "manutencao", data } : { tipo: "veiculo", seguirPara: { data } },
    );
  }

  function aoSalvarVeiculo(salvo?: Omit<Vehicle, "author_name" | "has_maintenances">) {
    if (aberto?.tipo === "veiculo" && aberto.seguirPara && salvo) {
      // Entra na lista antes da nova busca, porque o formulario ja abre com ele escolhido
      atualizarLocal((atual) => ({
        ...atual,
        vehicles: [...atual.vehicles, { ...salvo, author_name: atual.userName, has_maintenances: false }],
      }));
      setAberto({ tipo: "manutencao", data: aberto.seguirPara.data, veiculoId: salvo.id });
    } else {
      setAberto(null);
    }
    reload();
  }

  function aoSalvarManutencao(data: string, destino: "enviada" | "na_fila") {
    setAberto(null);
    setAviso(
      destino === "enviada"
        ? `Manutenção registrada em ${formatDate(data)}.`
        : `Manutenção de ${formatDate(data)} guardada no aparelho. Ela será enviada quando houver sinal.`,
    );
    if (posicao.mes === null) {
      const { ano, mes } = partesDaData(data);
      setMesTocado(ano === posicao.ano ? { ano, mes, origem: "50% 0" } : null);
      window.scrollTo({ top: 0, behavior: "instant" });
    }
    irPara(partesDaData(data), posicao.mes === null ? "empilhar" : "trocar");
    if (destino === "enviada") avisarAlteracao();
  }

  const anos = anosDoCalendario(partesDaData(hoje).ano, [
    dados?.oldestMaintenanceYear ?? null,
    ...(dados?.vehicles ?? []).map((v) => v.purchase_year),
    ...anosNaFila(operacoes),
  ]);

  return (
    <div ref={conteudoRef}>
      <PageTitle title="Manutenções" subtitle="Serviços e gastos de cada veículo." />

      <p role="status" className={aviso ? "mb-4 rounded-xl bg-brand-soft px-3.5 py-2.5 text-sm text-brand-ink" : "sr-only"}>
        {aviso}
      </p>
      {error ? <div className="mb-4"><Alert>{error}</Alert></div> : null}
      {loading ? <Spinner /> : null}

      {!dados || !familyId ? null : posicao.mes !== null ? (
        <VisaoDoMes
          posicao={{ ...posicao, mes: posicao.mes }}
          primeiroAno={anos[0]}
          hoje={hoje}
          familyId={familyId}
          userId={dados.userId}
          compartilhado={dados.shared}
          operacoes={operacoes}
          origem={mesTocado?.origem ?? null}
          onPosicao={(nova) => {
            setAviso("");
            irPara(nova, "trocar");
          }}
          onVoltarAoAno={voltarAoAno}
          onAdicionar={novaManutencao}
          onExcluida={() => setAviso("Manutenção excluída.")}
        />
      ) : (
        <div className="flex flex-col gap-4">
          <CartaoCompartilhamento familyId={familyId} dados={dados} offline={offline} onAlterado={avisarAlteracao} />
          <CartaoVeiculos
            dados={dados}
            onNovo={() => setAberto({ tipo: "veiculo" })}
            onEditar={(veiculo) => setAberto({ tipo: "veiculo", veiculo })}
          />
          <Card>
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-ink">Teve manutenção?</h2>
                <p className="text-xs text-muted">Registre os serviços, a data e o valor, com ou sem nota.</p>
              </div>
              <Button size="sm" className="shrink-0" onClick={() => novaManutencao()}>
                + Manutenção
              </Button>
            </div>
          </Card>
          <VisaoDoAno
            // Um registro mais antigo acrescenta anos no comeco, e a rolagem precisa ser refeita
            key={anos[0]}
            anos={anos}
            anoInicial={posicao.ano}
            mesEmFoco={mesTocado?.ano === posicao.ano ? mesTocado.mes : null}
            hoje={hoje}
            operacoes={operacoes}
            semRegistros={dados.oldestMaintenanceYear === null && anosNaFila(operacoes).length === 0}
            onAno={(ano) => irPara({ ano, mes: null, dia: null }, "trocar")}
            onMes={abrirMes}
          />
        </div>
      )}

      {aberto?.tipo === "veiculo" && familyId ? (
        <VeiculoDialogo familyId={familyId} veiculo={aberto.veiculo} onClose={() => setAberto(null)} onSalvo={aoSalvarVeiculo} />
      ) : null}
      {aberto?.tipo === "manutencao" && familyId && dados ? (
        <ManutencaoDialogo
          familyId={familyId}
          dados={dados}
          dataInicial={aberto.data}
          veiculoInicial={aberto.veiculoId}
          onClose={() => setAberto(null)}
          onSalva={aoSalvarManutencao}
        />
      ) : null}
    </div>
  );
}
