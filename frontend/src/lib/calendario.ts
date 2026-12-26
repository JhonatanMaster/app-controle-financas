import { formatBRL } from "./format";
import { parseIsoDate, toIsoDate } from "./periods";
import type { Maintenance } from "./types";

// Contas do calendario de manutencoes. O mes vai de 1 a 12, como na data escrita, e a semana comeca no
// domingo, como nos calendarios do celular. O startOfWeek de periods.ts comeca na segunda e nao serve aqui

/** Onde a pessoa esta no calendario. Sem mes e a visao do ano, e sem dia o mes inteiro */
export type Posicao = { ano: number; mes: number | null; dia: number | null };

/** Sempre seis semanas, para nenhum mes mudar a altura da tela */
const DIAS_NA_GRADE = 42;

const NOME_DO_MES = new Intl.DateTimeFormat("pt-BR", { month: "long" });

export function nomeDoMes(mes: number) {
  const nome = NOME_DO_MES.format(new Date(2000, mes - 1, 1));
  return nome.charAt(0).toUpperCase() + nome.slice(1);
}

export function isoDoDia(ano: number, mes: number, dia: number) {
  return `${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

export function partesDaData(iso: string) {
  const [ano, mes, dia] = iso.slice(0, 10).split("-").map(Number);
  return { ano, mes, dia };
}

export function diasNoMes(ano: number, mes: number) {
  return new Date(ano, mes, 0).getDate();
}

/** As 42 casas da grade do mes, com nulo nas que ficam antes do dia 1 e depois do ultimo */
export function casasDoMes(ano: number, mes: number): (number | null)[] {
  const antes = new Date(ano, mes - 1, 1).getDay();
  const total = diasNoMes(ano, mes);
  return Array.from({ length: DIAS_NA_GRADE }, (_, i) => (i >= antes && i < antes + total ? i - antes + 1 : null));
}

export function mesVizinho(ano: number, mes: number, passo: number) {
  const data = new Date(ano, mes - 1 + passo, 1);
  return { ano: data.getFullYear(), mes: data.getMonth() + 1 };
}

/**
 * Anos do calendario, terminando no atual. Mostra ao menos os quatro anteriores, e vai mais longe
 * quando ha manutencao ou veiculo comprado antes disso.
 */
export function anosDoCalendario(anoAtual: number, outros: (number | null)[]): number[] {
  const primeiro = Math.min(anoAtual - 4, ...outros.filter((ano): ano is number => ano !== null));
  return Array.from({ length: anoAtual - primeiro + 1 }, (_, i) => primeiro + i);
}

export function agruparPorDia<T extends Pick<Maintenance, "maintenance_date">>(manutencoes: T[]): Map<string, T[]> {
  const dias = new Map<string, T[]>();
  for (const manutencao of manutencoes) {
    const dia = manutencao.maintenance_date.slice(0, 10);
    dias.set(dia, [...(dias.get(dia) ?? []), manutencao]);
  }
  return dias;
}

export function doMes<T extends Pick<Maintenance, "maintenance_date">>(manutencoes: T[], ano: number, mes: number): T[] {
  const prefixo = isoDoDia(ano, mes, 1).slice(0, 7);
  return manutencoes.filter((m) => m.maintenance_date.startsWith(prefixo));
}

export function somarValores(manutencoes: Pick<Maintenance, "value">[]) {
  return manutencoes.reduce((acc, m) => acc + m.value, 0);
}

export function contarManutencoes(quantidade: number) {
  if (quantidade === 0) return "nenhuma manutenção";
  return quantidade === 1 ? "1 manutenção" : `${quantidade} manutenções`;
}

export function diaPorExtenso(iso: string) {
  const { ano, mes, dia } = partesDaData(iso);
  return `${dia} de ${nomeDoMes(mes).toLowerCase()} de ${ano}`;
}

/** Rotulo do dia para o leitor de tela, que nao ve o ponto */
export function rotuloDoDia(iso: string, manutencoes: Pick<Maintenance, "value">[]) {
  const partes = [diaPorExtenso(iso), contarManutencoes(manutencoes.length)];
  if (manutencoes.length > 0) partes.push(formatBRL(somarValores(manutencoes)));
  return partes.join(", ");
}

/**
 * Dia para onde a tecla leva dentro da grade, sem passar de hoje nem voltar antes do primeiro dia do
 * calendario.
 * @returns O novo dia, ou null quando a tecla nao move.
 */
export function moverDia(iso: string, tecla: string, limites: { primeiro: string; hoje: string }): string | null {
  const data = parseIsoDate(iso);
  const passos: Record<string, number> = {
    ArrowLeft: -1,
    ArrowRight: 1,
    ArrowUp: -7,
    ArrowDown: 7,
    Home: -data.getDay(),
    End: 6 - data.getDay(),
  };
  let destino: string;
  if (tecla in passos) {
    data.setDate(data.getDate() + passos[tecla]);
    destino = toIsoDate(data);
  } else if (tecla === "PageUp" || tecla === "PageDown") {
    const { ano, mes, dia } = partesDaData(iso);
    const vizinho = mesVizinho(ano, mes, tecla === "PageUp" ? -1 : 1);
    // De 31 de marco para fevereiro cai no ultimo dia dele, e nao em marco de novo
    destino = isoDoDia(vizinho.ano, vizinho.mes, Math.min(dia, diasNoMes(vizinho.ano, vizinho.mes)));
  } else {
    return null;
  }
  if (destino > limites.hoje) return limites.hoje;
  return destino < limites.primeiro ? limites.primeiro : destino;
}

function inteiroEntre(texto: string | null, minimo: number, maximo: number) {
  if (!texto || !/^\d{1,4}$/.test(texto)) return null;
  const numero = Number(texto);
  return numero >= minimo && numero <= maximo ? numero : null;
}

/** Le a posicao do endereco. O que nao existe ou esta no futuro volta para a visao de cima */
export function lerPosicao(params: { get: (nome: string) => string | null }, hoje: string): Posicao {
  const atual = partesDaData(hoje);
  const ano = inteiroEntre(params.get("ano"), 1900, atual.ano) ?? atual.ano;
  const mes = inteiroEntre(params.get("mes"), 1, ano === atual.ano ? atual.mes : 12);
  if (mes === null) return { ano, mes: null, dia: null };
  const ultimoDia = ano === atual.ano && mes === atual.mes ? atual.dia : diasNoMes(ano, mes);
  return { ano, mes, dia: inteiroEntre(params.get("dia"), 1, ultimoDia) };
}

/** Parte do endereco que guarda a posicao, usada no calendario e no detalhe para saber voltar */
export function buscaDaPosicao({ ano, mes, dia }: Posicao) {
  const params = new URLSearchParams({ ano: String(ano) });
  if (mes !== null) params.set("mes", String(mes));
  if (mes !== null && dia !== null) params.set("dia", String(dia));
  return `?${params}`;
}

export function rotaDoCalendario(posicao: Posicao) {
  return `/app/manutencoes${buscaDaPosicao(posicao)}`;
}
