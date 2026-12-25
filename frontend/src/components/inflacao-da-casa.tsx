"use client";

import { useState } from "react";
import { useFamilyData } from "@/lib/use-family-data";
import type { InflacaoDaCasa, ItemDaInflacao } from "@/lib/types";
import { formatBRL, formatPercent } from "@/lib/format";
import { Badge, Card, Spinner } from "@/components/ui";

const PERIODOS = [3, 6, 12] as const;
type Periodo = (typeof PERIODOS)[number];

// Quantos itens cada lista mostra. O suficiente para ver o que puxou a cesta sem virar um relatorio
const ITENS_POR_LISTA = 3;

const mesDoAno = new Intl.DateTimeFormat("pt-BR", { month: "short", year: "numeric" });

function mesDaCompra(iso: string) {
  const [ano, mes] = iso.slice(0, 10).split("-").map(Number);
  // Montada no fuso do aparelho, porque a data sem horario lida como UTC cairia no dia anterior
  return mesDoAno.format(new Date(ano, mes - 1, 15));
}

function variacao(percentual: number) {
  return `${percentual > 0 ? "+" : ""}${formatPercent(percentual)}`;
}

/**
 * Dados do card e o periodo escolhido. Fica na tela, e nao no card, para ela poder recarregar a
 * inflacao junto com as compras depois de importar uma nota.
 */
export function useInflacaoDaCasa() {
  const [meses, setMeses] = useState<Periodo>(6);
  const dados = useFamilyData(`/inflation?meses=${meses}`, (raw) => raw as InflacaoDaCasa);
  return { ...dados, meses, setMeses };
}

/**
 * Quanto a cesta que a familia compra ficou mais cara, comparando os precos das notas ligadas ao
 * estoque de agora com os de alguns meses atras, sempre com as quantidades compradas agora.
 */
export function InflacaoDaCasaCard({ inflacao }: { inflacao: ReturnType<typeof useInflacaoDaCasa> }) {
  const { data, error, loading, meses, setMeses } = inflacao;

  return (
    <Card>
      <div className="flex gap-2 rounded-xl bg-surface-2 p-1 text-sm">
        {PERIODOS.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setMeses(p)}
            className={`flex-1 rounded-lg py-2 font-medium transition ${meses === p ? "bg-surface text-ink shadow-sm" : "text-muted"}`}
          >
            {p} meses
          </button>
        ))}
      </div>

      {loading ? (
        <Spinner />
      ) : !data ? (
        <p className="mt-4 text-sm text-muted">{error ?? "Não foi possível calcular a inflação agora."}</p>
      ) : !data.suficiente || !data.total ? (
        <SemDadosSuficientes inflacao={data} />
      ) : (
        <Resultado inflacao={data} total={data.total} />
      )}
    </Card>
  );
}

function SemDadosSuficientes({ inflacao }: { inflacao: InflacaoDaCasa }) {
  return (
    <div className="mt-4">
      <p className="font-medium text-ink">Ainda não dá para comparar</p>
      <p className="mt-1 text-sm text-muted">
        A conta precisa de pelo menos {inflacao.minimo} produtos ligados ao estoque pela nota fiscal, comprados no último
        mês e também há cerca de {inflacao.meses} meses. Por enquanto{" "}
        {inflacao.produtos === 0 ? "não há nenhum" : inflacao.produtos === 1 ? "há 1" : `há ${inflacao.produtos}`}.
      </p>
    </div>
  );
}

function Resultado({ inflacao, total }: { inflacao: InflacaoDaCasa; total: NonNullable<InflacaoDaCasa["total"]> }) {
  // Abaixo de meio decimo de ponto a porcentagem apareceria como 0,0%, entao conta como o mesmo preco
  const igual = Math.abs(total.percentual) < 0.0005;
  const titulo = igual
    ? `Sua cesta custa o mesmo que há ${inflacao.meses} meses`
    : `Sua cesta ficou ${formatPercent(Math.abs(total.percentual))} mais ${total.percentual > 0 ? "cara" : "barata"} em ${inflacao.meses} meses`;

  // A lista chega do que mais subiu em reais para o que mais caiu
  const subiram = inflacao.itens.filter((item) => item.diferenca > 0).slice(0, ITENS_POR_LISTA);
  const cairam = inflacao.itens
    .filter((item) => item.diferenca < 0)
    .reverse()
    .slice(0, ITENS_POR_LISTA);

  return (
    <div className="mt-4">
      <p className="text-lg font-semibold text-ink">{titulo}</p>
      <p className="mt-1 text-sm text-muted">
        de {formatBRL(total.antes)} para {formatBRL(total.agora)} com as mesmas quantidades, comparando{" "}
        {inflacao.produtos} produtos
      </p>

      {subiram.length > 0 ? <ListaDeItens titulo="Mais subiram" itens={subiram} /> : null}
      {cairam.length > 0 ? <ListaDeItens titulo="Mais caíram" itens={cairam} /> : null}
    </div>
  );
}

function ListaDeItens({ titulo, itens }: { titulo: string; itens: ItemDaInflacao[] }) {
  return (
    <div className="mt-4 border-t border-line pt-3">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{titulo}</p>
      <ul className="flex flex-col gap-3">
        {itens.map((item) => (
          <li key={item.stockItemId} className="text-sm">
            <div className="flex items-center justify-between gap-3">
              <p className="min-w-0 truncate font-medium text-ink">{item.nome}</p>
              <Badge tone={item.percentual > 0 ? "warn" : "ok"}>{variacao(item.percentual)}</Badge>
            </div>
            <p className="text-xs text-muted">
              Antes {formatBRL(item.precoAntes)}/{item.unidade} em {mesDaCompra(item.dataAntes)}
              {item.lojaAntes ? ` · ${item.lojaAntes}` : ""}
            </p>
            <p className="text-xs text-muted">
              Agora {formatBRL(item.precoAgora)}/{item.unidade} em {mesDaCompra(item.dataAgora)}
              {item.lojaAgora ? ` · ${item.lojaAgora}` : ""}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
