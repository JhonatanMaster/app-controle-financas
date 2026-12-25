/**
 * Correcoes do titular numa compra finalizada.
 *
 * As regras de estoque, de permissao e o historico ficam nas funcoes do banco. Aqui ficam a
 * validacao do que chega pela API e a montagem dos parametros dessas funcoes.
 */
import { z } from "zod";

// Tetos que barram um digito a mais antes de chegar ao banco
const QUANTIDADE_MAXIMA = 100000;
const PRECO_MAXIMO = 1_000_000;

const preco = z.number().nonnegative().max(PRECO_MAXIMO);

export const corrigirItemSchema = z.object({
  itemName: z.string().trim().min(1).max(200).optional(),
  quantity: z.number().positive().max(QUANTIDADE_MAXIMA),
  // Ausente ou nulo mantem o preco atual
  unitPrice: preco.nullable().optional(),
  totalPrice: preco.nullable().optional(),
});

export type CorrecaoDoItem = z.infer<typeof corrigirItemSchema>;

export const adicionarItemSchema = z.object({
  // Gerado no aparelho. Repetir a adicao com o mesmo id devolve o que ja foi feito, sem duplicar
  id: z.string().uuid().optional(),
  stockItemId: z.string().uuid().optional(),
  itemName: z.string().trim().min(1).max(200).optional(),
  quantity: z.number().positive().max(QUANTIDADE_MAXIMA).default(1),
  unitPrice: preco.optional(),
  groupId: z.string().uuid().nullable().optional(),
});

export const corrigirDataSchema = z.object({
  purchaseDate: z.string().date(),
});

/**
 * Total da linha arredondado nos centavos, metade para cima como o round do Postgres. A conta em
 * ponto flutuante deixa 1,005 vezes 100 em 100,4999, entao o produto passa por toPrecision antes
 * do arredondamento para nao perder o centavo.
 */
export function totalDaLinha(quantidade: number, precoUnitario: number): number {
  return Math.round(Number((quantidade * precoUnitario * 100).toPrecision(12))) / 100;
}

/**
 * Parametros de corrigir_item_da_compra. Com o preco unitario informado o total da linha ja segue
 * calculado daqui. Sem ele a API nao sabe o preco atual, e o banco recalcula com o preco guardado.
 * O banco so usa o total nos itens que ja tinham total da linha, os lidos da nota.
 */
export function paraCorrecaoDoItem(purchaseId: string, itemId: string, correcao: CorrecaoDoItem) {
  const { itemName, quantity, unitPrice, totalPrice } = correcao;
  return {
    p_purchase_id: purchaseId,
    p_item_id: itemId,
    p_item_name: itemName ?? null,
    p_quantity: quantity,
    p_unit_price: unitPrice ?? null,
    p_total_price: totalPrice ?? (unitPrice !== undefined && unitPrice !== null ? totalDaLinha(quantity, unitPrice) : null),
  };
}
