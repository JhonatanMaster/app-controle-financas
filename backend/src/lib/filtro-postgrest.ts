/**
 * Filtro in do PostgREST montado a mao.
 *
 * O .in() do postgrest-js so poe aspas no valor que tem virgula ou parenteses, e nao escapa aspas
 * nem barra invertida. A descricao de um produto como MONITOR 24" (LED) chegava quebrada ao
 * PostgREST, que recusava a consulta inteira, e a conferencia da nota nao abria.
 */

/** Lista no formato do operador in, com cada valor entre aspas e as aspas e barras escapadas */
export function listaParaFiltroIn(valores: string[]): string {
  return `(${valores.map((v) => `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(",")})`;
}

// O filtro in vai na URL da consulta, e uma nota de atacado com centenas de itens passaria do limite
// de tamanho dela. Cem descricoes longas ja passam, por isso o lote tambem para pelo tamanho. O teto
// e baixo porque o PostgREST repete a URL inteira no cabecalho Content Location da resposta, e o
// nginx do ambiente local recusa cabecalho de resposta acima de 4 KB com 502
const VALORES_POR_LOTE = 100;
const CARACTERES_POR_LOTE = 2000;

/** Divide os valores em lotes que cabem numa URL, pelo limite de quantidade e de tamanho */
export function emLotesParaFiltroIn(valores: string[]): string[][] {
  const lotes: string[][] = [];
  let atual: string[] = [];
  let tamanho = 0;
  for (const valor of valores) {
    // O tamanho que o valor ocupa de fato na URL, ja entre aspas, escapado e codificado
    const custo = encodeURIComponent(`${listaParaFiltroIn([valor]).slice(1, -1)},`).length;
    if (atual.length > 0 && (atual.length === VALORES_POR_LOTE || tamanho + custo > CARACTERES_POR_LOTE)) {
      lotes.push(atual);
      atual = [];
      tamanho = 0;
    }
    atual.push(valor);
    tamanho += custo;
  }
  if (atual.length > 0) lotes.push(atual);
  return lotes;
}
