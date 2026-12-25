/**
 * Vinculo entre o produto da nota fiscal e o item do estoque.
 *
 * A nota descreve o produto como o mercado cadastrou ("MISTURA PARA BOLO DONA BENTA 450G COCO") e
 * o estoque como a familia chama ("Mistura para bolo"). O vinculo aprendido e procurado primeiro
 * pela loja e pelo codigo do produto, depois pela descricao, e so entao pelo nome parecido.
 */

/** Descricao normalizada, a chave do vinculo quando a loja nao informa codigo */
export function chaveDaDescricao(descricao: string): string {
  // O corte vem antes do trim porque pode cair logo depois de um espaco, e a chave com espaco no
  // fim nao bateria com a mesma descricao lida de novo
  return descricao
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200)
    .trim();
}

// Palavras que aparecem em quase toda descricao e nao dizem qual e o produto
const PALAVRAS_VAZIAS = new Set(["DE", "DA", "DO", "DAS", "DOS", "COM", "SEM", "PARA", "E", "EM", "NA", "NO", "C", "S"]);

/**
 * Palavras que identificam o produto, sem as vazias e sem tamanhos como 450G ou 1,5L, que mudam de
 * embalagem para embalagem do mesmo item da despensa.
 */
export function palavrasDoProduto(texto: string): Set<string> {
  return new Set(
    chaveDaDescricao(texto)
      .split(/[^A-Z0-9]+/)
      .filter((p) => p.length >= 2 && !PALAVRAS_VAZIAS.has(p) && !/\d/.test(p)),
  );
}

export type ItemDoEstoque = { id: string; name: string; unit: string };

export type VinculoSalvo = {
  issuer_cnpj: string | null;
  product_code: string | null;
  description_key: string;
  stock_item_id: string | null;
  // Coluna numeric, que pode chegar como texto conforme o cliente
  factor: number | string;
  ignored: boolean;
};

export type ItemDaNotaParaVincular = {
  id: string;
  item_name: string;
  product_code: string | null;
};

export type Sugestao =
  | { origem: "vinculo"; acao: "ligar"; stockItemId: string; factor: number }
  | { origem: "vinculo"; acao: "ignorar" }
  | { origem: "nome"; acao: "ligar"; stockItemId: string; factor: 1 }
  | null;

// A nota do item precisa passar de metade. Num nome de duas palavras as duas precisam estar la, o
// que aceita "Leite integral" para "LEITE INTEGRAL ITALAC 1L" e recusa "Leite condensado"
const SEMELHANCA_MINIMA = 0.5;

// O mercado abrevia para caber no cupom (BISC, HIG, LIMP, INTEG, CONG). Abaixo de tres letras a
// abreviacao casaria com palavras demais
const MINIMO_DA_ABREVIACAO = 3;

// A abreviacao precisa cobrir ao menos um terco da palavra do estoque. HIG cobre HIGIENICO, mas OVO
// nao cobre OVOMALTINE
const COBERTURA_DA_ABREVIACAO = 1 / 3;

// Abreviacao vale meia palavra. Assim ela ajuda a confirmar um nome que ja tem palavra igual, como
// PAPEL HIG para "Papel higiênico", mas sozinha nunca passa do minimo, o que evita MAC sugerir
// "Macarrão" ou SAL sugerir "Salsicha"
const PESO_DA_ABREVIACAO = 0.5;

function pesoNaNota(palavra: string, daNota: Set<string>): number {
  if (daNota.has(palavra)) return 1;
  for (const p of daNota) {
    if (p.length >= MINIMO_DA_ABREVIACAO && p.length >= palavra.length * COBERTURA_DA_ABREVIACAO && palavra.startsWith(p)) {
      return PESO_DA_ABREVIACAO;
    }
  }
  return 0;
}

/** Item do estoque de nome mais parecido com a descricao da nota, ou null se nenhum passar do minimo */
export function itemMaisParecido(descricao: string, estoque: ItemDoEstoque[]): ItemDoEstoque | null {
  const daNota = palavrasDoProduto(descricao);
  let melhor: ItemDoEstoque | null = null;
  let melhorNota = 0;
  let melhorIguais = 0;

  for (const item of estoque) {
    const doEstoque = palavrasDoProduto(item.name);
    if (doEstoque.size === 0) continue;
    let soma = 0;
    let iguais = 0;
    for (const p of doEstoque) {
      const peso = pesoNaNota(p, daNota);
      soma += peso;
      if (peso === 1) iguais++;
    }
    const nota = soma / doEstoque.size;
    if (nota <= SEMELHANCA_MINIMA) continue;
    // Empate fica com o nome mais especifico, que tem mais palavras iguais
    if (nota > melhorNota || (nota === melhorNota && iguais > melhorIguais)) {
      melhor = item;
      melhorNota = nota;
      melhorIguais = iguais;
    }
  }
  return melhor;
}

/**
 * Sugestao para cada item da nota.
 *
 * O vinculo salvo pela loja e pelo codigo vale sozinho. Pela descricao, so quando todos os vinculos
 * com a mesma descricao apontam para o mesmo destino, porque a mesma descricao em lojas diferentes
 * pode ter sido ligada a itens diferentes. Sem vinculo, sugere pelo nome, sem aplicar sozinho.
 */
export function sugerirVinculo(
  item: ItemDaNotaParaVincular,
  cnpj: string | null,
  vinculos: VinculoSalvo[],
  estoque: ItemDoEstoque[],
): Sugestao {
  const doVinculo = (v: VinculoSalvo): Sugestao =>
    v.ignored || !v.stock_item_id
      ? { origem: "vinculo", acao: "ignorar" }
      : { origem: "vinculo", acao: "ligar", stockItemId: v.stock_item_id, factor: Number(v.factor) };

  if (cnpj && item.product_code) {
    const porCodigo = vinculos.find((v) => v.issuer_cnpj === cnpj && v.product_code === item.product_code);
    if (porCodigo) return doVinculo(porCodigo);
  }

  const chave = chaveDaDescricao(item.item_name);
  const porDescricao = vinculos.filter((v) => v.description_key === chave);
  if (porDescricao.length > 0) {
    const destinos = new Set(porDescricao.map((v) => (v.ignored ? "ignorar" : `${v.stock_item_id}|${Number(v.factor)}`)));
    if (destinos.size === 1) return doVinculo(porDescricao[0]);
  }

  const parecido = itemMaisParecido(item.item_name, estoque);
  return parecido ? { origem: "nome", acao: "ligar", stockItemId: parecido.id, factor: 1 } : null;
}
