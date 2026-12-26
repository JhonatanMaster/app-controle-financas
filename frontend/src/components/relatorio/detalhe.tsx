"use client";

import { useState } from "react";
import { formatBRL, formatDate, formatPercent } from "@/lib/format";
import { quantidadeLegivel, unidadeLegivel } from "@/lib/nota-fiscal";
import { periodOf } from "@/lib/periods";
import type { ItemDaManutencao, LinhaDeResumo, Relatorio, RelatorioDeManutencao } from "@/lib/relatorios";
import { Button, Card } from "@/components/ui";

const NOMES = { compras: "Compras", combustivel: "Combustível", manutencao: "Manutenção", gasolina: "Gasolina", alcool: "Álcool" };

const LINHAS_A_VISTA = 10;

/** Os mesmos quadros do PDF. Todo numero vem pronto da API, e aqui nada e somado de novo */
export function DetalheDoRelatorio({ relatorio }: { relatorio: Relatorio }) {
  if (relatorio.tipo === "total") {
    return (
      <>
        <Resumo titulo="Por categoria" linhas={relatorio.categorias} />
        {relatorio.meses.length > 1 ? (
          <Lista titulo="Por mês" quantidade={relatorio.meses.length}>
            {relatorio.meses.map((m) => (
              <Linha
                key={m.mes}
                titulo={periodOf(`${m.mes}-01`, "mes").label}
                apoio={(["compras", "combustivel", "manutencao"] as const).map((c) => `${NOMES[c]} ${formatBRL(m[c])}`).join(" · ")}
                valor={m.total}
              />
            ))}
          </Lista>
        ) : null}
        <Lista titulo="Lançamentos" quantidade={relatorio.lancamentos.length}>
          {relatorio.lancamentos.map((l, i) => (
            <Linha key={i} titulo={l.descricao} apoio={`${formatDate(l.data)} · ${NOMES[l.categoria]}`} valor={l.valor} />
          ))}
        </Lista>
      </>
    );
  }

  if (relatorio.tipo === "combustivel") {
    return (
      <>
        <Resumo titulo="Por tipo" linhas={relatorio.tipos} />
        <Lista titulo="Abastecimentos" quantidade={relatorio.abastecimentos.length}>
          {relatorio.abastecimentos.map((a, i) => (
            <Linha
              key={i}
              titulo={NOMES[a.tipo]}
              apoio={[formatDate(a.data), a.posto, a.autor].filter(Boolean).join(" · ")}
              valor={a.valor}
            />
          ))}
        </Lista>
      </>
    );
  }

  return <DetalheDaManutencao relatorio={relatorio} />;
}

function DetalheDaManutencao({ relatorio }: { relatorio: RelatorioDeManutencao }) {
  const itensPorManutencao = new Map<string, ItemDaManutencao[]>();
  for (const item of relatorio.itens) {
    itensPorManutencao.set(item.manutencaoId, [...(itensPorManutencao.get(item.manutencaoId) ?? []), item]);
  }

  return (
    <>
      {relatorio.veiculo ? null : (
        <Resumo titulo="Por veículo" linhas={relatorio.veiculos.map((v) => ({ ...v, nome: `${v.nome}, ${v.cor}` }))} />
      )}
      <Lista titulo="Manutenções" quantidade={relatorio.manutencoes.length}>
        {relatorio.manutencoes.map((m) => {
          const itens = itensPorManutencao.get(m.id) ?? [];
          const nota = m.nota ? (m.nota.numero === null ? "com nota" : `nota nº ${m.nota.numero}`) : null;
          return (
            <Linha
              key={m.id}
              titulo={m.servicos.join(", ")}
              apoio={[formatDate(m.data), m.veiculo, nota].filter(Boolean).join(" · ")}
              valor={m.valor}
            >
              {itens.length > 0 ? <ItensDaNota itens={itens} /> : null}
            </Linha>
          );
        })}
      </Lista>
    </>
  );
}

/** A barra so ajuda a comparar. O percentual e o valor estao sempre escritos */
function Resumo({ titulo, linhas }: { titulo: string; linhas: LinhaDeResumo[] }) {
  return (
    <Card>
      <h2 className="text-base font-semibold text-ink">{titulo}</h2>
      <ul className="mt-3 flex flex-col gap-4">
        {linhas.map((linha, i) => (
          <li key={i}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 font-medium break-words text-ink">{linha.nome}</span>
              <span className="shrink-0 font-semibold tabular-nums text-ink">{formatBRL(linha.valor)}</span>
            </div>
            <div className="mt-0.5 flex justify-between gap-3 text-xs tabular-nums text-muted">
              <span>
                {linha.quantidade} {linha.quantidade === 1 ? "registro" : "registros"}
              </span>
              <span>{formatPercent(linha.participacao / 100)}</span>
            </div>
            <div aria-hidden className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2">
              <div className="h-full rounded-full bg-brand" style={{ width: `${linha.participacao}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Lista({ titulo, quantidade, children }: { titulo: string; quantidade: number; children: React.ReactNode[] }) {
  const [todos, setTodos] = useState(false);
  return (
    <Card>
      <h2 className="text-base font-semibold text-ink">
        {titulo} <span className="font-normal text-muted">({quantidade})</span>
      </h2>
      <ul className="mt-1 divide-y divide-line">{todos ? children : children.slice(0, LINHAS_A_VISTA)}</ul>
      {quantidade > LINHAS_A_VISTA ? (
        <Button variant="ghost" className="mt-1 w-full text-brand-ink!" aria-expanded={todos} onClick={() => setTodos((v) => !v)}>
          {todos ? "Ver menos" : `Ver todos (${quantidade})`}
        </Button>
      ) : null}
    </Card>
  );
}

function Linha({ titulo, apoio, valor, children }: { titulo: string; apoio: string; valor: number; children?: React.ReactNode }) {
  return (
    <li className="py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium break-words text-ink">{titulo}</p>
          <p className="mt-0.5 text-xs break-words text-muted">{apoio}</p>
        </div>
        <span className="shrink-0 text-sm font-semibold tabular-nums text-ink">{formatBRL(valor)}</span>
      </div>
      {children}
    </li>
  );
}

function ItensDaNota({ itens }: { itens: ItemDaManutencao[] }) {
  return (
    <details className="text-sm">
      <summary className="flex min-h-11 cursor-pointer items-center gap-1.5 font-medium text-brand-ink">
        <span aria-hidden>▾</span> Itens da nota ({itens.length})
      </summary>
      <ul className="divide-y divide-line rounded-xl bg-surface-2/60 px-3">
        {itens.map((item, i) => (
          <li key={i} className="flex items-start justify-between gap-3 py-2">
            <span className="min-w-0">
              <span className="block break-words text-ink">{item.nome}</span>
              <span className="block text-xs text-muted">
                {quantidadeLegivel({ quantity: item.quantidade, unit: item.unidade })} {unidadeLegivel(item.unidade)}
                {item.valorUnitario !== null ? ` × ${formatBRL(item.valorUnitario)}` : null}
              </span>
            </span>
            {item.valorTotal !== null ? <span className="shrink-0 tabular-nums text-ink">{formatBRL(item.valorTotal)}</span> : null}
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-xs text-muted">Os itens são informativos. O total usa o valor da manutenção.</p>
    </details>
  );
}
