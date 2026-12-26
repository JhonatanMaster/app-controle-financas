"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  agruparPorDia,
  casasDoMes,
  contarManutencoes,
  doMes,
  isoDoDia,
  nomeDoMes,
  partesDaData,
  somarValores,
} from "@/lib/calendario";
import { formatBRL } from "@/lib/format";
import type { Operacao } from "@/lib/offline-db";
import { useManutencoesDoAno } from "@/lib/use-manutencoes";
import { Button } from "@/components/ui";

/**
 * Altura fixa de cada ano, em pixels. Com ela a posicao da rolagem diz o ano, e os anos fora da area
 * visivel ficam so com o espaco reservado.
 */
const ALTURA_DO_ANO = 610;

const MESES = Array.from({ length: 12 }, (_, i) => i + 1);

const idDoMes = (ano: number, mes: number) => `mes-${ano}-${mes}`;

/** Anos em rolagem vertical dentro de um quadro proprio, com os doze meses de cada um em miniatura */
export function VisaoDoAno({
  anos,
  anoInicial,
  mesEmFoco,
  hoje,
  operacoes,
  semRegistros,
  onAno,
  onMes,
}: {
  /** Do mais antigo ao atual */
  anos: number[];
  anoInicial: number;
  /** Mes de onde a pessoa voltou, que recebe o foco */
  mesEmFoco: number | null;
  hoje: string;
  operacoes: Operacao[];
  /** A pessoa ainda nao tem nenhuma manutencao, em ano nenhum */
  semRegistros: boolean;
  onAno: (ano: number) => void;
  onMes: (ano: number, mes: number, botao: HTMLElement) => void;
}) {
  const quadroRef = useRef<HTMLDivElement>(null);
  const [indice, setIndice] = useState(() => Math.max(0, anos.indexOf(anoInicial)));
  const inicialRef = useRef({ indice, mesEmFoco, ano: anoInicial });
  const ultimo = anos.length - 1;

  // Antes da primeira pintura, para nao mostrar o ano mais antigo e pular
  useLayoutEffect(() => {
    quadroRef.current?.scrollTo({ top: inicialRef.current.indice * ALTURA_DO_ANO, behavior: "instant" });
  }, []);

  useEffect(() => {
    const { ano, mesEmFoco: mes } = inicialRef.current;
    if (mes === null) return;
    quadroRef.current?.scrollIntoView({ block: "center", behavior: "instant" });
    document.getElementById(idDoMes(ano, mes))?.focus({ preventScroll: true });
  }, []);

  function aoRolar() {
    const topo = quadroRef.current?.scrollTop ?? 0;
    const novo = Math.min(ultimo, Math.max(0, Math.round(topo / ALTURA_DO_ANO)));
    if (novo === indice) return;
    setIndice(novo);
    onAno(anos[novo]);
  }

  function irPara(novo: number) {
    if (novo < 0 || novo > ultimo) return;
    // Num salto longo a animacao passaria por todos os anos do caminho, e cada um buscaria os seus dados
    const suave = Math.abs(novo - indice) === 1 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    quadroRef.current?.scrollTo({ top: novo * ALTURA_DO_ANO, behavior: suave ? "smooth" : "instant" });
  }

  return (
    <section
      aria-label="Calendário de manutenções"
      className="flex h-[clamp(416px,100dvh_-_160px,664px)] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-sm motion-safe:animate-surgir"
    >
      <div className="flex h-13 shrink-0 items-center gap-1 border-b border-line pr-2 pl-4">
        <h2 aria-live="polite" className="mr-auto text-xl font-semibold tabular-nums text-ink">
          {anos[indice]}
        </h2>
        <Button size="sm" variant="ghost" onClick={() => irPara(ultimo)} disabled={indice === ultimo} className="text-brand-ink!">
          Hoje
        </Button>
        <Button variant="ghost" className="w-11 text-xl" onClick={() => irPara(indice - 1)} disabled={indice === 0} aria-label="Ano anterior">
          ‹
        </Button>
        <Button variant="ghost" className="w-11 text-xl" onClick={() => irPara(indice + 1)} disabled={indice === ultimo} aria-label="Próximo ano">
          ›
        </Button>
      </div>

      <div ref={quadroRef} onScroll={aoRolar} className="min-h-0 flex-1 snap-y snap-proximity overflow-y-auto">
        {anos.map((ano, i) => (
          <div key={ano} style={{ height: ALTURA_DO_ANO }} className="snap-start">
            {Math.abs(i - indice) <= 1 ? (
              <AnoDoCalendario
                ano={ano}
                visivel={i === indice}
                mesInicial={ano === anoInicial ? mesEmFoco : null}
                hoje={hoje}
                operacoes={operacoes}
                semRegistros={semRegistros}
                onMes={onMes}
                onTrocarAno={(passo, mes) => {
                  const vizinho = anos[i + passo];
                  if (vizinho === undefined) return;
                  irPara(i + passo);
                  const { ano: anoAtual, mes: mesAtual } = partesDaData(hoje);
                  const alvo = vizinho === anoAtual ? Math.min(mes, mesAtual) : mes;
                  document.getElementById(idDoMes(vizinho, alvo))?.focus({ preventScroll: true });
                }}
              />
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
}

function AnoDoCalendario({
  ano,
  visivel,
  mesInicial,
  hoje,
  operacoes,
  semRegistros,
  onMes,
  onTrocarAno,
}: {
  ano: number;
  /** So o ano na tela entra na ordem do Tab. Os vizinhos ficam montados para a rolagem nao mostrar vazio */
  visivel: boolean;
  mesInicial: number | null;
  hoje: string;
  operacoes: Operacao[];
  semRegistros: boolean;
  onMes: (ano: number, mes: number, botao: HTMLElement) => void;
  onTrocarAno: (passo: -1 | 1, mes: number) => void;
}) {
  const gradeRef = useRef<HTMLDivElement>(null);
  const { manutencoes, carregando, erro } = useManutencoesDoAno(ano, operacoes);
  const atual = partesDaData(hoje);
  const ultimoMes = ano === atual.ano ? atual.mes : 12;
  const [foco, setFoco] = useState(mesInicial ?? (ano === atual.ano ? atual.mes : 1));
  const dias = agruparPorDia(manutencoes);

  function aoTeclar(e: React.KeyboardEvent) {
    if (e.key === "PageUp" || e.key === "PageDown") {
      e.preventDefault();
      return onTrocarAno(e.key === "PageUp" ? -1 : 1, foco);
    }
    // Sao tres colunas no celular e quatro no computador, e quem sabe e o CSS
    const colunas = gradeRef.current ? getComputedStyle(gradeRef.current).gridTemplateColumns.split(" ").length : 3;
    const destinos: Record<string, number> = {
      ArrowLeft: foco - 1,
      ArrowRight: foco + 1,
      ArrowUp: foco - colunas,
      ArrowDown: foco + colunas,
      Home: 1,
      End: ultimoMes,
    };
    const destino = destinos[e.key];
    if (destino === undefined) return;
    e.preventDefault();
    if (destino < 1 || destino > ultimoMes) return;
    document.getElementById(idDoMes(ano, destino))?.focus({ preventScroll: true });
  }

  const resumo = carregando
    ? "Carregando as manutenções…"
    : erro
      ? erro
      : manutencoes.length > 0
        ? `${contarManutencoes(manutencoes.length)} em ${ano} · ${formatBRL(somarValores(manutencoes))}`
        : semRegistros
          ? "Nenhuma manutenção registrada. Toque em + Manutenção para registrar a primeira."
          : `Nenhuma manutenção em ${ano}`;

  return (
    <div className="flex h-full flex-col">
      <div
        ref={gradeRef}
        role="group"
        aria-label={`Meses de ${ano}`}
        onKeyDown={aoTeclar}
        className="grid min-h-0 flex-1 auto-rows-fr grid-cols-3 gap-x-1 p-2 lg:grid-cols-4 lg:gap-x-3"
      >
        {MESES.map((mes) => {
          const quantidade = doMes(manutencoes, ano, mes).length;
          return (
            <button
              key={mes}
              id={idDoMes(ano, mes)}
              type="button"
              disabled={mes > ultimoMes}
              tabIndex={visivel && mes === foco ? 0 : -1}
              aria-label={`${nomeDoMes(mes)} de ${ano}, ${carregando ? "carregando" : contarManutencoes(quantidade)}`}
              onFocus={() => setFoco(mes)}
              onClick={(e) => onMes(ano, mes, e.currentTarget)}
              className="flex min-h-0 flex-col rounded-xl p-1.5 text-left outline-offset-[-2px] hover:bg-surface-2 active:bg-surface-2 disabled:pointer-events-none disabled:opacity-35"
            >
              <span className="flex h-5 w-full items-center justify-between gap-1">
                <span className={`truncate text-[13px] font-semibold ${ano === atual.ano && mes === atual.mes ? "text-brand-ink" : "text-ink"}`}>
                  {nomeDoMes(mes)}
                </span>
                {quantidade > 0 ? <span className="text-[11px] font-semibold tabular-nums text-signal">{quantidade}</span> : null}
              </span>
              <span className="grid min-h-0 w-full flex-1 auto-rows-fr grid-cols-7">
                {casasDoMes(ano, mes).map((dia, i) => {
                  if (dia === null) return <span key={i} />;
                  const iso = isoDoDia(ano, mes, dia);
                  return (
                    <span
                      key={i}
                      className={`relative flex items-start justify-center text-[10px] leading-3 tabular-nums max-[359px]:text-[8px] lg:text-[11px] ${
                        iso === hoje ? "font-bold text-brand-ink" : "text-ink"
                      }`}
                    >
                      {dia}
                      {dias.has(iso) ? <span className="absolute top-[10.5px] h-1 w-1 rounded-full bg-signal" /> : null}
                    </span>
                  );
                })}
              </span>
            </button>
          );
        })}
      </div>
      <p
        role={visivel ? "status" : undefined}
        className="flex h-11 shrink-0 items-center justify-center border-t border-line px-4 text-center text-xs text-muted"
      >
        {resumo}
      </p>
    </div>
  );
}
