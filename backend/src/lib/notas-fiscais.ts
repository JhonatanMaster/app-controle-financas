import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import type { FastifyReply, FastifyRequest } from "fastify";
import { replyWithDbError } from "./db-errors.js";
import { interpretarNotaInformada, type NotaInformada } from "./nfce.js";
import { chaveDaDescricao, sugerirVinculo, type Sugestao, type VinculoSalvo } from "./vinculos.js";
import { emLotesParaFiltroIn, listaParaFiltroIn } from "./filtro-postgrest.js";

export type ResultadoDaValidacao =
  | { ok: true; nota: NotaInformada | null }
  | { ok: false; status: 400 | 422; erro: string }
  | { ok: false; error: PostgrestError };

/** Sem nenhum id quando a nota esta num registro que a pessoa nao pode ver */
export type DonaDaNota = { error: string; purchaseId?: string; maintenanceId?: string };

/**
 * Procura a nota ja registrada na familia. A de uma manutencao privada de outra pessoa nao aparece na
 * consulta, entao o banco responde a parte se a chave esta em uso, sem dizer onde.
 *
 * @returns O corpo da resposta 409, com quem ja tem a nota, ou dona nula quando ela esta livre.
 */
export async function buscarNotaRepetida(
  supabase: SupabaseClient,
  familyId: string,
  chave: string,
): Promise<{ dona: DonaDaNota | null; error: PostgrestError | null }> {
  const { data, error } = await supabase
    .from("fiscal_notes")
    .select("purchase_id, maintenance_id")
    .eq("family_id", familyId)
    .eq("access_key", chave)
    .maybeSingle();
  if (error) return { dona: null, error };
  if (!data) {
    const { data: emUso, error: erroEmUso } = await supabase.rpc("nota_ja_registrada", {
      p_family_id: familyId,
      p_chave: chave,
    });
    return { dona: emUso ? { error: ERRO_NOTA_REPETIDA["23505"] } : null, error: erroEmUso };
  }
  const dona = data.maintenance_id
    ? { error: "Esta nota já está registrada em uma manutenção de veículo", maintenanceId: data.maintenance_id }
    : { error: "Esta nota já está registrada em uma compra", purchaseId: data.purchase_id };
  return { dona, error: null };
}

/**
 * Valida a nota antes de qualquer escrita. Na compra avulsa e no finalizar a compra e gravada
 * primeiro, entao uma chave invalida ou repetida descoberta depois deixaria a compra registrada e
 * a pessoa, ao tentar de novo, duplicaria o gasto.
 *
 * A repeticao responde 422 e nao 409, porque a fila offline le o 409 como alteracao ja aplicada e daria
 * por registrada uma compra que foi recusada.
 *
 * @param entrada - Chave, URL do QR Code ou numero. Vazio ou nulo significa sem nota.
 * @param compraAtual - Compra que esta recebendo a nota, para nao acusar a si mesma de repetida.
 */
export async function validarNotaInformada(
  supabase: SupabaseClient,
  familyId: string,
  entrada: string | null | undefined,
  compraAtual?: string,
): Promise<ResultadoDaValidacao> {
  if (!entrada || !entrada.trim()) return { ok: true, nota: null };

  const nota = interpretarNotaInformada(entrada);
  if ("erro" in nota) return { ok: false, status: 400, erro: nota.erro };

  if (nota.tipo === "chave") {
    const { dona, error } = await buscarNotaRepetida(supabase, familyId, nota.dados.chave);
    if (error) return { ok: false, error };
    if (dona && !(dona.purchaseId && dona.purchaseId === compraAtual)) {
      const erro = dona.purchaseId ? "Esta nota já está registrada em outra compra" : dona.error;
      return { ok: false, status: 422, erro };
    }
  }
  return { ok: true, nota };
}

/** Responde a recusa de validarNotaInformada, com a mensagem da regra ou o erro do banco traduzido */
export function responderNotaRecusada(
  request: FastifyRequest,
  reply: FastifyReply,
  recusa: Extract<ResultadoDaValidacao, { ok: false }>,
) {
  if ("error" in recusa) return replyWithDbError(request, reply, recusa.error);
  return reply.code(recusa.status).send({ error: recusa.erro });
}

/**
 * Grava, troca ou remove a nota de uma compra. Cada compra tem no maximo uma, e trocar de chave
 * para so o numero limpa os campos que vinham da chave.
 */
export async function salvarNotaDaCompra(
  supabase: SupabaseClient,
  params: { familyId: string; purchaseId: string; userId: string; nota: NotaInformada | null },
): Promise<PostgrestError | null> {
  const { familyId, purchaseId, userId, nota } = params;

  if (!nota) {
    const { error } = await supabase.from("fiscal_notes").delete().eq("purchase_id", purchaseId);
    return error;
  }

  const campos =
    nota.tipo === "chave"
      ? {
          access_key: nota.dados.chave,
          model: nota.dados.modelo,
          uf_code: nota.dados.codigoUf,
          series: nota.dados.serie,
          number: nota.dados.numero,
          issuer_cnpj: nota.dados.cnpjEmitente,
          status: "so_chave",
        }
      : {
          access_key: null,
          model: null,
          uf_code: null,
          series: null,
          number: nota.numero,
          issuer_cnpj: null,
          status: "so_numero",
        };

  const { error } = await supabase
    .from("fiscal_notes")
    .upsert({ family_id: familyId, purchase_id: purchaseId, created_by: userId, ...campos }, { onConflict: "purchase_id" });
  return error;
}

/**
 * Mensagem para a chave unica da familia, quando duas pessoas registram a mesma nota ao mesmo tempo
 * ou quando ela esta numa manutencao privada. Nao diz onde a nota esta para nao revelar a manutencao
 */
export const ERRO_NOTA_REPETIDA = { "23505": "Esta nota já foi registrada" };

/** Aviso de que a compra foi gravada e a nota nao, para a pessoa informar a nota de novo */
export function avisoDaNota(erro: PostgrestError): string {
  return erro.code === "23505" ? ERRO_NOTA_REPETIDA["23505"] : "A nota não foi salva. Informe de novo em Editar.";
}

// ========== Conferencia dos itens da nota com o estoque

export type SituacaoDoItem = "pendente" | "ligado" | "ignorado";

export type ItemDaConferencia = {
  id: string;
  itemName: string;
  quantity: number;
  unit: string | null;
  unitPrice: number | null;
  totalPrice: number | null;
  productCode: string | null;
  situacao: SituacaoDoItem;
  stockItemId: string | null;
  stockItemName: string | null;
  stockFactor: number | null;
  sugestao: Sugestao;
};

export type Conferencia = {
  noteId: string;
  purchaseId: string;
  issuerName: string | null;
  itens: ItemDaConferencia[];
  estoque: { id: string; name: string; unit: string; groupId: string | null }[];
};

export type ResultadoDaConferencia =
  | { ok: true; conferencia: Conferencia }
  | { ok: false; status: 400 | 404; erro: string }
  | { ok: false; status: "banco"; error: PostgrestError };

type LinhaDoItem = {
  id: string;
  item_name: string;
  quantity: number;
  unit: string | null;
  unit_price: number | null;
  total_price: number | null;
  product_code: string | null;
  stock_item_id: string | null;
  stock_factor: number | string | null;
  stock_ignored: boolean;
  stock_items: { name: string; unit: string } | null;
};

const COLUNAS_DO_VINCULO = "issuer_cnpj, product_code, description_key, stock_item_id, factor, ignored";

/**
 * Busca os vinculos da familia cujo valor da coluna esta na lista, em lotes consultados em
 * paralelo.
 *
 * @param cnpj - Restringe a loja, para o vinculo pelo codigo do produto.
 */
async function buscarVinculos(
  supabase: SupabaseClient,
  familyId: string,
  coluna: "product_code" | "description_key",
  valores: string[],
  cnpj?: string,
): Promise<{ data: VinculoSalvo[]; error: PostgrestError | null }> {
  const lotes = emLotesParaFiltroIn(valores);

  const respostas = await Promise.all(
    lotes.map((lote) => {
      let consulta = supabase.from("product_links").select(COLUNAS_DO_VINCULO).eq("family_id", familyId);
      if (cnpj) consulta = consulta.eq("issuer_cnpj", cnpj);
      return consulta.filter(coluna, "in", listaParaFiltroIn(lote)).returns<VinculoSalvo[]>();
    }),
  );

  const falha = respostas.find((r) => r.error);
  if (falha?.error) return { data: [], error: falha.error };
  return { data: respostas.flatMap((r) => r.data ?? []), error: null };
}

/**
 * Le a nota importada com os itens, o estoque da familia e os vinculos ja aprendidos, e sugere o
 * destino de cada item ainda pendente.
 *
 * @param filtro - A nota pelo id, na conferencia, ou pela compra, logo depois da importacao.
 */
export async function carregarConferencia(
  supabase: SupabaseClient,
  familyId: string,
  filtro: { noteId: string } | { purchaseId: string },
): Promise<ResultadoDaConferencia> {
  const [coluna, valor] = "noteId" in filtro ? ["id", filtro.noteId] : ["purchase_id", filtro.purchaseId];
  const { data: nota, error: erroNota } = await supabase
    .from("fiscal_notes")
    .select("id, purchase_id, maintenance_id, status, issuer_cnpj, issuer_name")
    .eq("family_id", familyId)
    .eq(coluna, valor)
    .maybeSingle();
  if (erroNota) return { ok: false, status: "banco", error: erroNota };
  if (!nota) return { ok: false, status: 404, erro: "Nota não encontrada" };
  if (nota.maintenance_id) {
    return { ok: false, status: 400, erro: "Esta nota é de uma manutenção de veículo e os itens dela não entram no estoque" };
  }
  if (nota.status !== "importada") {
    return { ok: false, status: 400, erro: "Esta nota foi registrada só pela chave e não tem itens para ligar" };
  }

  const [itens, estoque] = await Promise.all([
    supabase
      .from("purchase_items")
      .select(
        "id, item_name, quantity, unit, unit_price, total_price, product_code, stock_item_id, stock_factor, stock_ignored, stock_items(name, unit)",
      )
      .eq("purchase_id", nota.purchase_id)
      .order("item_name", { ascending: true })
      .returns<LinhaDoItem[]>(),
    supabase.from("stock_items").select("id, name, unit, group_id").eq("family_id", familyId).order("name", { ascending: true }),
  ]);
  if (itens.error) return { ok: false, status: "banco", error: itens.error };
  if (estoque.error) return { ok: false, status: "banco", error: estoque.error };

  const cnpj: string | null = nota.issuer_cnpj;
  const pendentes = itens.data.filter((i) => !i.stock_item_id && !i.stock_ignored);
  const codigos = [...new Set(pendentes.map((i) => i.product_code).filter((c): c is string => !!c))];
  const chaves = [...new Set(pendentes.map((i) => chaveDaDescricao(i.item_name)))];

  // Duas consultas porque o vinculo pelo codigo so vale na mesma loja, e o pela descricao vale em
  // qualquer uma
  const [porCodigo, porDescricao] = await Promise.all([
    cnpj ? buscarVinculos(supabase, familyId, "product_code", codigos, cnpj) : { data: [] as VinculoSalvo[], error: null },
    buscarVinculos(supabase, familyId, "description_key", chaves),
  ]);
  if (porCodigo.error) return { ok: false, status: "banco", error: porCodigo.error };
  if (porDescricao.error) return { ok: false, status: "banco", error: porDescricao.error };

  const vinculos = [...porCodigo.data, ...porDescricao.data];

  return {
    ok: true,
    conferencia: {
      noteId: nota.id,
      purchaseId: nota.purchase_id,
      issuerName: nota.issuer_name,
      itens: itens.data.map((i) => {
        const situacao: SituacaoDoItem = i.stock_item_id ? "ligado" : i.stock_ignored ? "ignorado" : "pendente";
        return {
          id: i.id,
          itemName: i.item_name,
          quantity: Number(i.quantity),
          unit: i.unit,
          unitPrice: i.unit_price === null ? null : Number(i.unit_price),
          totalPrice: i.total_price === null ? null : Number(i.total_price),
          productCode: i.product_code,
          situacao,
          stockItemId: i.stock_item_id,
          stockItemName: i.stock_items?.name ?? null,
          stockFactor: i.stock_factor === null ? null : Number(i.stock_factor),
          sugestao: situacao === "pendente" ? sugerirVinculo(i, cnpj, vinculos, estoque.data) : null,
        };
      }),
      estoque: estoque.data.map((s) => ({ id: s.id, name: s.name, unit: s.unit, groupId: s.group_id })),
    },
  };
}

export type EscolhaDoItem =
  | { action: "ligar"; itemId: string; stockItemId: string; factor: number }
  | {
      action: "criar";
      itemId: string;
      factor: number;
      newItem: { name: string; unit: string; groupId?: string | null };
    }
  | { action: "ignorar"; itemId: string };

/**
 * Monta os vinculos no formato da funcao ligar_itens_da_nota.
 *
 * A descricao que vira chave do vinculo sai sempre do item gravado no banco, nunca do corpo da
 * requisicao, para um cliente nao conseguir ensinar um vinculo com a descricao de outro produto.
 */
export function montarVinculos(itens: ItemDaConferencia[], escolhas: EscolhaDoItem[]) {
  const porId = new Map(itens.map((i) => [i.id, i]));
  return escolhas.flatMap((escolha) => {
    const item = porId.get(escolha.itemId);
    if (!item) return [];
    const base = { item_id: item.id, action: escolha.action, description_key: chaveDaDescricao(item.itemName) };
    if (escolha.action === "ligar") {
      return [{ ...base, stock_item_id: escolha.stockItemId, factor: escolha.factor }];
    }
    if (escolha.action === "criar") {
      return [
        {
          ...base,
          factor: escolha.factor,
          new_item: { name: escolha.newItem.name, unit: escolha.newItem.unit, group_id: escolha.newItem.groupId ?? null },
        },
      ];
    }
    return [{ ...base, factor: 1 }];
  });
}

/** Itens pendentes que um vinculo aprendido resolve sozinho, sem perguntar */
export function escolhasAutomaticas(itens: ItemDaConferencia[]): EscolhaDoItem[] {
  return itens.flatMap((item): EscolhaDoItem[] => {
    const s = item.sugestao;
    if (item.situacao !== "pendente" || !s || s.origem !== "vinculo") return [];
    return s.acao === "ligar"
      ? [{ action: "ligar", itemId: item.id, stockItemId: s.stockItemId, factor: s.factor }]
      : [{ action: "ignorar", itemId: item.id }];
  });
}
