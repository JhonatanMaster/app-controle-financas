"use client";

import { useEffect, useRef, useState } from "react";
import {
  agruparPorDia,
  casasDoMes,
  doMes,
  isoDoDia,
  mesVizinho,
  moverDia,
  nomeDoMes,
  partesDaData,
  rotuloDoDia,
  type Posicao,
} from "@/lib/calendario";
import type { Operacao } from "@/lib/offline-db";
import { useManutencoesDoAno } from "@/lib/use-manutencoes";
import { ListaDeManutencoes } from "@/components/calendario/lista-de-manutencoes";
import { Button } from "@/components/ui";

const DIAS_DA_SEMANA = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const SEMANAS = [0, 1, 2, 3, 4, 5];

const idDoDia = (iso: string) => `dia-${iso}`;

/** Um mes com os dias grandes o bastante para tocar, e ao lado ou embaixo a lista do que foi feito */
export function VisaoDoMes({
  posicao,
  primeiroAno,
  hoje,
  familyId,
  userId,
  compartilhado,
  operacoes,
  origem,
  onPosicao,
  onVoltarAoAno,
  onAdicionar,
  onExcluida,
}: {
  posicao: Posicao & { mes: number };
  primeiroAno: number;
  hoje: string;
  familyId: string;
  userId: string;
  compartilhado: boolean;
  operacoes: Operacao[];
  /** Ponto da tela onde estava o mes tocado, de onde esta visao se abre. Nulo ao chegar por outro caminho */
  origem: string | null;
  onPosicao: (posicao: Posicao) => void;
  onVoltarAoAno: () => void;
  onAdicionar: (iso: string) => void;
  onExcluida: () => void;
}) {
  const { ano, mes, dia } = posicao;
  const { manutencoes, carregando, erro } = useManutencoesDoAno(ano, operacoes);
  const tituloRef = useRef<HTMLHeadingElement>(null);
  // Dia que recebe o foco quando a seta passa para outro mes, que ainda vai aparecer
  const aFocarRef = useRef<string | null>(null);
  const [foco, setFoco] = useState<string | null>(null);

  const doMesAtual = doMes(manutencoes, ano, mes);
  const porDia = agruparPorDia(doMesAtual);
  const casas = casasDoMes(ano, mes);
  const prefixo = isoDoDia(ano, mes, 1).slice(0, 7);
  const selecionado = dia === null ? null : isoDoDia(ano, mes, dia);
  const comTab = foco?.startsWith(prefixo) ? foco : (selecionado ?? (hoje.startsWith(prefixo) ? hoje : isoDoDia(ano, mes, 1)));

  const anterior = mesVizinho(ano, mes, -1);
  const proximo = mesVizinho(ano, mes, 1);

  // O botao tocado na visao do ano saiu da tela, e sem isto o teclado recomecaria do topo da pagina
  useEffect(() => {
    tituloRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!aFocarRef.current) return;
    document.getElementById(idDoDia(aFocarRef.current))?.focus();
    aFocarRef.current = null;
  }, [ano, mes]);

  function aoTeclar(e: React.KeyboardEvent) {
    const destino = moverDia(comTab, e.key, { primeiro: isoDoDia(primeiroAno, 1, 1), hoje });
    if (!destino) return;
    e.preventDefault();
    setFoco(destino);
    if (destino.startsWith(prefixo)) return document.getElementById(idDoDia(destino))?.focus();
    aFocarRef.current = destino;
    const { ano: novoAno, mes: novoMes } = partesDaData(destino);
    onPosicao({ ano: novoAno, mes: novoMes, dia: null });
  }

  return (
    <div style={{ transformOrigin: origem ?? undefined }} className={origem ? "motion-safe:animate-abrir-mes" : "motion-safe:animate-surgir"}>
      <Button variant="ghost" className="-ml-4 text-brand-ink!" onClick={onVoltarAoAno} aria-label={`Voltar ao ano de ${ano}`}>
        ‹ {ano}
      </Button>

      <div className="mt-1 grid items-start gap-5 lg:grid-cols-[21rem_minmax(0,1fr)]">
        <section aria-label="Dias do mês" className="rounded-2xl border border-line bg-surface p-1 shadow-sm">
          <div className="flex items-center gap-1 pl-3">
            <h2 ref={tituloRef} tabIndex={-1} aria-live="polite" className="mr-auto text-lg font-semibold text-ink outline-none">
              {nomeDoMes(mes)} de {ano}
            </h2>
            <Button
              variant="ghost"
              className="w-11 text-xl"
              aria-label="Mês anterior"
              disabled={anterior.ano < primeiroAno}
              onClick={() => onPosicao({ ...anterior, dia: null })}
            >
              ‹
            </Button>
            <Button
              variant="ghost"
              className="w-11 text-xl"
              aria-label="Próximo mês"
              disabled={isoDoDia(proximo.ano, proximo.mes, 1) > hoje}
              onClick={() => onPosicao({ ...proximo, dia: null })}
            >
              ›
            </Button>
          </div>

          <div role="grid" aria-label={`${nomeDoMes(mes)} de ${ano}`} onKeyDown={aoTeclar}>
            <div role="row" className="grid grid-cols-7">
              {DIAS_DA_SEMANA.map((nome) => (
                <span key={nome} role="columnheader" aria-label={nome} className="py-1.5 text-center text-xs font-medium text-muted">
                  {nome.charAt(0)}
                </span>
              ))}
            </div>
            {SEMANAS.map((semana) => (
              <div key={semana} role="row" className="grid h-12 grid-cols-7">
                {casas.slice(semana * 7, semana * 7 + 7).map((numero, i) => {
                  if (numero === null) return <span key={i} role="gridcell" />;
                  const iso = isoDoDia(ano, mes, numero);
                  const escolhido = iso === selecionado;
                  return (
                    <div key={i} role="gridcell" aria-selected={escolhido}>
                      <button
                        id={idDoDia(iso)}
                        type="button"
                        disabled={iso > hoje}
                        tabIndex={iso === comTab ? 0 : -1}
                        aria-label={carregando ? rotuloDoDia(iso, []).split(",")[0] : rotuloDoDia(iso, porDia.get(iso) ?? [])}
                        aria-current={iso === hoje ? "date" : undefined}
                        aria-pressed={escolhido}
                        onFocus={() => setFoco(iso)}
                        onClick={() => onPosicao({ ano, mes, dia: escolhido ? null : numero })}
                        className="flex h-12 w-full flex-col items-center gap-0.5 rounded-lg pt-1 outline-offset-[-2px] disabled:opacity-35"
                      >
                        <span
                          className={`flex h-8 w-8 items-center justify-center rounded-full text-base tabular-nums ${
                            escolhido ? "bg-brand-ink font-semibold text-surface" : "text-ink"
                          } ${iso === hoje ? "font-semibold ring-2 ring-brand ring-inset" : ""}`}
                        >
                          {numero}
                        </span>
                        {porDia.has(iso) ? <span className="h-1.5 w-1.5 rounded-full bg-signal" /> : null}
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </section>

        <ListaDeManutencoes
          manutencoes={selecionado ? (porDia.get(selecionado) ?? []) : doMesAtual}
          carregando={carregando}
          erro={erro}
          posicao={posicao}
          familyId={familyId}
          userId={userId}
          compartilhado={compartilhado}
          onAdicionar={onAdicionar}
          onExcluida={onExcluida}
        />
      </div>
    </div>
  );
}
