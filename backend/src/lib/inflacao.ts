/**
 * Inflacao da sua casa, o quanto a cesta que a familia compra ficou mais cara.
 *
 * O banco entrega o preco por unidade do estoque de cada item nas duas janelas de tempo (funcao
 * household_inflation). Aqui os itens viram a cesta, pesados pela quantidade comprada na janela
 * recente, para responder quanto a mesma compra de agora teria custado antes.
 */

/** Com menos produtos que isso, um unico item que subiu muito decide o resultado sozinho */
export const MINIMO_DE_PRODUTOS = 3;

/** Linha de household_inflation. Colunas numeric podem chegar como texto conforme o cliente */
export type LinhaDaInflacao = {
  stock_item_id: string;
  name: string;
  unit: string;
  preco_antes: number | string;
  preco_agora: number | string;
  quantidade_agora: number | string;
  loja_antes: string | null;
  loja_agora: string | null;
  data_antes: string;
  data_agora: string;
};

export type ItemDaInflacao = {
  stockItemId: string;
  nome: string;
  unidade: string;
  precoAntes: number;
  precoAgora: number;
  quantidade: number;
  diferenca: number;
  percentual: number;
  lojaAntes: string | null;
  lojaAgora: string | null;
  dataAntes: string;
  dataAgora: string;
};

export type InflacaoDaCasa = {
  meses: number;
  suficiente: boolean;
  produtos: number;
  minimo: number;
  total: { antes: number; agora: number; diferenca: number; percentual: number } | null;
  itens: ItemDaInflacao[];
};

function arredondar(valor: number, casas: number): number {
  const fator = 10 ** casas;
  return Math.round(valor * fator) / fator;
}

/**
 * Monta a cesta a partir dos precos por item.
 *
 * Cada item pesa pela quantidade comprada na janela recente, entao o total compara o que a familia
 * pagou agora com o que pagaria pela mesma cesta antes. Os arredondamentos ficam para o fim, para
 * os centavos de cada item nao se acumularem no percentual.
 *
 * @param linhas - Itens com preco nas duas janelas, como devolvidos pelo banco.
 * @param meses - Distancia entre as janelas, so repassada na resposta.
 */
export function resumirInflacao(linhas: LinhaDaInflacao[], meses: number): InflacaoDaCasa {
  let totalAntes = 0;
  let totalAgora = 0;

  const itens = linhas.map((linha) => {
    const precoAntes = Number(linha.preco_antes);
    const precoAgora = Number(linha.preco_agora);
    const quantidade = Number(linha.quantidade_agora);
    totalAntes += precoAntes * quantidade;
    totalAgora += precoAgora * quantidade;

    return {
      stockItemId: linha.stock_item_id,
      nome: linha.name,
      unidade: linha.unit,
      precoAntes: arredondar(precoAntes, 2),
      precoAgora: arredondar(precoAgora, 2),
      quantidade: arredondar(quantidade, 3),
      diferenca: (precoAgora - precoAntes) * quantidade,
      percentual: arredondar(precoAgora / precoAntes - 1, 4),
      lojaAntes: linha.loja_antes,
      lojaAgora: linha.loja_agora,
      dataAntes: linha.data_antes,
      dataAgora: linha.data_agora,
    };
  });

  // Ordena pela diferenca ainda sem arredondar, para dois itens de centavos nao empatarem
  itens.sort((a, b) => b.diferenca - a.diferenca);
  const suficiente = itens.length >= MINIMO_DE_PRODUTOS;

  return {
    meses,
    suficiente,
    produtos: itens.length,
    minimo: MINIMO_DE_PRODUTOS,
    total: suficiente
      ? {
          antes: arredondar(totalAntes, 2),
          agora: arredondar(totalAgora, 2),
          diferenca: arredondar(totalAgora - totalAntes, 2),
          percentual: arredondar(totalAgora / totalAntes - 1, 4),
        }
      : null,
    itens: itens.map((item) => ({ ...item, diferenca: arredondar(item.diferenca, 2) })),
  };
}
