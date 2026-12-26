import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireAuth } from "../lib/auth-context.js";
import { hojeEmBrasilia } from "../lib/datas.js";
import { replyWithDbError } from "../lib/db-errors.js";
import { groupBelongsToFamily } from "../lib/stock-groups.js";
import { avisoDaNota, responderNotaRecusada, salvarNotaDaCompra, validarNotaInformada } from "../lib/notas-fiscais.js";
import { adicionarItemSchema, corrigirDataSchema, corrigirItemSchema, paraCorrecaoDoItem } from "../lib/correcoes.js";

// Chave de acesso, URL do QR Code ou numero da nota, opcional ao registrar e ao finalizar
const notaFiscalOpcional = z.string().trim().max(2000).optional();

const createPurchaseSchema = z.object({
  type: z.enum(["reposicao", "avulsa"]).default("reposicao"),
  purchaseDate: z.string().date().optional(),
  notes: z.string().optional(),
  // Compra avulsa simplificada informa so data e valor, sem itens
  totalValue: z.number().nonnegative().optional(),
  // Quando true e type reposicao, ja popula o carrinho com a shopping_list
  fromShoppingList: z.boolean().default(true),
  notaFiscal: notaFiscalOpcional,
});

const addItemSchema = z.object({
  // Gerado no aparelho quando a adicao pode ir para a fila offline. Reenviar com o mesmo id
  // cai no 409 da chave primaria, em vez de criar o item duas vezes
  id: z.string().uuid().optional(),
  stockItemId: z.string().uuid().optional(),
  itemName: z.string().min(1).optional(),
  quantity: z.number().positive().default(1),
  unitPrice: z.number().nonnegative().optional(),
  groupId: z.string().uuid().nullable().optional(),
});

const updateItemSchema = z.object({
  quantity: z.number().nonnegative(),
});

const finalizeSchema = z.object({
  totalValue: z.number().nonnegative().optional(),
  notaFiscal: notaFiscalOpcional,
});

const setValueSchema = z.object({
  totalValue: z.number().nonnegative(),
});

const splitSchema = z.object({
  personId: z.string().uuid(),
  amount: z.number().nonnegative(),
});

/**
 * Recusa mexer nos itens de uma compra ja finalizada e responde por conta propria. O estoque ja
 * somou os itens na finalizacao, e mudar um item depois deixaria a despensa diferente do que a
 * compra registra.
 *
 * Responde 422 e nao 409 porque a fila offline trata 409 como operacao ja aplicada e a descarta
 * sem aviso. Com 422 a recusa aparece no aviso de sincronizacao do app.
 *
 * @returns true quando a resposta ja foi enviada e a rota deve parar.
 */
async function recusouItemDeCompraFinalizada(
  request: FastifyRequest,
  reply: FastifyReply,
  supabase: SupabaseClient,
  purchaseId: string,
): Promise<boolean> {
  const { data, error } = await supabase.from("purchases").select("finalized_at").eq("id", purchaseId).single();
  if (error) {
    replyWithDbError(request, reply, error);
    return true;
  }
  if (data.finalized_at) {
    reply.code(422).send({ error: "Esta compra já foi finalizada e os itens dela já entraram no estoque. Não dá para mudar os itens." });
    return true;
  }
  return false;
}

const ERRO_SO_TITULAR = { "42501": "Somente o titular da família pode corrigir compras finalizadas" };

type ResultadoDaCorrecao = { item?: unknown; ajuste: unknown };

/**
 * Confere que a compra e da familia da URL antes de chamar uma funcao de correcao. Elas rodam como
 * security definer e achariam tambem a compra de outra casa de que a pessoa participa.
 *
 * @returns true quando a resposta ja foi enviada e a rota deve parar.
 */
async function recusouCompraDeOutraFamilia(
  request: FastifyRequest,
  reply: FastifyReply,
  supabase: SupabaseClient,
  familyId: string,
  purchaseId: string,
): Promise<boolean> {
  const { error } = await supabase.from("purchases").select("id").eq("family_id", familyId).eq("id", purchaseId).single();
  if (error) {
    replyWithDbError(request, reply, error, { PGRST116: "Compra não encontrada" });
    return true;
  }
  return false;
}

const dateRangeSchema = z.object({
  from: z.string().date().optional(),
  to: z.string().date().optional(),
});

export async function purchasesRoutes(app: FastifyInstance) {
  app.get("/families/:familyId/purchases", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId } = request.params as { familyId: string };
    const { status, from, to } = request.query as {
      status?: "aberta" | "finalizada";
      from?: string;
      to?: string;
    };

    const range = dateRangeSchema.safeParse({ from, to });
    if (!range.success) {
      return reply.code(400).send({ error: "Datas do filtro inválidas" });
    }

    let query = ctx.supabase
      .from("purchases")
      .select(
        "id, purchase_date, type, total_value, value_status, rateio_status, finalized_at, notes, payment_method, created_at, purchase_items(count), fiscal_notes(id, model, status, issuer_name)",
      )
      .eq("family_id", familyId)
      .order("purchase_date", { ascending: false })
      .order("created_at", { ascending: false });

    if (status === "aberta") query = query.is("finalized_at", null);
    if (status === "finalizada") query = query.not("finalized_at", "is", null);
    if (range.data.from) query = query.gte("purchase_date", range.data.from);
    if (range.data.to) query = query.lte("purchase_date", range.data.to);

    const { data, error } = await query;
    if (error) return replyWithDbError(request, reply, error);
    return reply.send({ purchases: data });
  });

  app.get("/families/:familyId/purchases/:purchaseId", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { purchaseId } = request.params as { familyId: string; purchaseId: string };

    const { data, error } = await ctx.supabase
      .from("purchases")
      .select(
        "*, purchase_items(id, stock_item_id, item_name, quantity, unit, unit_price, total_price, product_code, stock_factor, stock_ignored, stock_added, group_id, stock_groups(id, name, sort_order), stock_items(name, unit, ideal_quantity, current_quantity, stock_groups(id, name, sort_order))), purchase_splits(id, person_id, amount, people(name)), purchase_value_changes(id, old_value, new_value, changed_by_name, changed_at), purchase_corrections(id, kind, before, after, stock_change, corrected_by_name, corrected_at), fiscal_notes(id, access_key, model, status, uf_code, series, number, issuer_name, issuer_cnpj, issuer_address, issued_at, total_value, discount_value, items_count, payments, authorization_protocol, consultation_url, created_at)",
      )
      .eq("id", purchaseId)
      .order("item_name", { referencedTable: "purchase_items", ascending: true })
      .order("changed_at", { referencedTable: "purchase_value_changes", ascending: false })
      .order("corrected_at", { referencedTable: "purchase_corrections", ascending: false })
      .single();

    if (error) return replyWithDbError(request, reply, error);
    return reply.send({ purchase: data });
  });

  app.post("/families/:familyId/purchases", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId } = request.params as { familyId: string };

    const parsed = createPurchaseSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Dados inválidos", details: parsed.error.flatten() });
    }
    const body = parsed.data;

    const validacao = await validarNotaInformada(ctx.supabase, familyId, body.notaFiscal);
    if (!validacao.ok) return responderNotaRecusada(request, reply, validacao);

    const hasValue = body.totalValue !== undefined;

    const { data: purchase, error } = await ctx.supabase
      .from("purchases")
      .insert({
        family_id: familyId,
        type: body.type,
        purchase_date: body.purchaseDate ?? hojeEmBrasilia(),
        notes: body.notes ?? null,
        total_value: hasValue ? body.totalValue : null,
        value_status: hasValue ? "definido" : "pendente",
        finalized_at: hasValue && body.type === "avulsa" ? new Date().toISOString() : null,
        created_by: ctx.userId,
      })
      .select()
      .single();

    if (error) return replyWithDbError(request, reply, error);

    let avisoNota: string | undefined;
    if (validacao.nota) {
      const erroNota = await salvarNotaDaCompra(ctx.supabase, {
        familyId,
        purchaseId: purchase.id,
        userId: ctx.userId,
        nota: validacao.nota,
      });
      // A compra ja existe, e responder erro faria a pessoa lancar o gasto de novo
      if (erroNota) {
        request.log.error(erroNota);
        avisoNota = avisoDaNota(erroNota);
      }
    }

    if (body.type === "reposicao" && body.fromShoppingList) {
      const { data: suggestions } = await ctx.supabase
        .from("shopping_list")
        .select("stock_item_id, name, suggested_quantity")
        .eq("family_id", familyId)
        .order("group_sort_order", { ascending: true, nullsFirst: false })
        .order("name", { ascending: true });

      if (suggestions && suggestions.length > 0) {
        const { error: itemsError } = await ctx.supabase.from("purchase_items").insert(
          suggestions.map((s) => ({
            purchase_id: purchase.id,
            stock_item_id: s.stock_item_id,
            item_name: s.name,
            quantity: s.suggested_quantity,
          })),
        );
        // Sem isso um carrinho nasceria vazio em silencio
        if (itemsError) request.log.error(itemsError);
      }
    }

    return reply.code(201).send({ purchase, avisoNota });
  });

  app.post("/families/:familyId/purchases/:purchaseId/items", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId, purchaseId } = request.params as { familyId: string; purchaseId: string };

    const parsed = addItemSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Dados inválidos" });
    }
    const body = parsed.data;

    if (await recusouItemDeCompraFinalizada(request, reply, ctx.supabase, purchaseId)) return;

    if (body.groupId && !(await groupBelongsToFamily(ctx.supabase, familyId, body.groupId))) {
      return reply.code(400).send({ error: "Grupo inválido para esta família" });
    }

    let itemName = body.itemName;
    if (body.stockItemId) {
      const { data: stockItem } = await ctx.supabase
        .from("stock_items")
        .select("name")
        .eq("id", body.stockItemId)
        .single();
      itemName = itemName ?? stockItem?.name;
    }
    if (!itemName) {
      return reply.code(400).send({ error: "Informe um item do estoque ou o nome do item avulso" });
    }

    const { data, error } = await ctx.supabase
      .from("purchase_items")
      .insert({
        id: body.id,
        purchase_id: purchaseId,
        stock_item_id: body.stockItemId ?? null,
        item_name: itemName,
        quantity: body.quantity,
        unit_price: body.unitPrice ?? null,
        group_id: body.groupId ?? null,
      })
      .select()
      .single();

    if (error) return replyWithDbError(request, reply, error);
    return reply.code(201).send({ item: data });
  });

  // Botoes de mais e menos no mercado. Quantidade zero remove o item do carrinho
  app.patch("/families/:familyId/purchases/:purchaseId/items/:itemId", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { purchaseId, itemId } = request.params as { familyId: string; purchaseId: string; itemId: string };

    const parsed = updateItemSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Dados inválidos" });
    }

    if (await recusouItemDeCompraFinalizada(request, reply, ctx.supabase, purchaseId)) return;

    // Filtrar pela compra impede passar uma compra aberta na URL para mexer no item de uma finalizada
    if (parsed.data.quantity === 0) {
      const { error } = await ctx.supabase.from("purchase_items").delete().eq("id", itemId).eq("purchase_id", purchaseId);
      if (error) return replyWithDbError(request, reply, error);
      return reply.send({ removed: true });
    }

    const { data, error } = await ctx.supabase
      .from("purchase_items")
      .update({ quantity: parsed.data.quantity })
      .eq("id", itemId)
      .eq("purchase_id", purchaseId)
      .select()
      .single();

    if (error) return replyWithDbError(request, reply, error);
    return reply.send({ item: data });
  });

  app.delete("/families/:familyId/purchases/:purchaseId/items/:itemId", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { purchaseId, itemId } = request.params as { familyId: string; purchaseId: string; itemId: string };

    if (await recusouItemDeCompraFinalizada(request, reply, ctx.supabase, purchaseId)) return;

    const { error } = await ctx.supabase.from("purchase_items").delete().eq("id", itemId).eq("purchase_id", purchaseId);
    if (error) return replyWithDbError(request, reply, error);
    return reply.send({ ok: true });
  });

  // ========== Correcoes do titular
  //
  // Caminho separado de /items de proposito. A fila offline usa /items para o carrinho, e uma
  // correcao de compra finalizada nunca pode ficar na fila, porque esbarra na permissao do titular
  // e mexe no estoque, e a pessoa precisa saber na hora se deu certo.

  app.patch("/families/:familyId/purchases/:purchaseId/finalized-items/:itemId", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId, purchaseId, itemId } = request.params as { familyId: string; purchaseId: string; itemId: string };

    const parsed = corrigirItemSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Dados inválidos" });
    }

    if (await recusouCompraDeOutraFamilia(request, reply, ctx.supabase, familyId, purchaseId)) return;

    const { data, error } = await ctx.supabase.rpc("corrigir_item_da_compra", paraCorrecaoDoItem(purchaseId, itemId, parsed.data));
    if (error) return replyWithDbError(request, reply, error, ERRO_SO_TITULAR);
    const resultado = data as ResultadoDaCorrecao;
    return reply.send({ item: resultado.item, ajusteDoEstoque: resultado.ajuste });
  });

  app.delete("/families/:familyId/purchases/:purchaseId/finalized-items/:itemId", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId, purchaseId, itemId } = request.params as { familyId: string; purchaseId: string; itemId: string };

    if (await recusouCompraDeOutraFamilia(request, reply, ctx.supabase, familyId, purchaseId)) return;

    const { data, error } = await ctx.supabase.rpc("remover_item_da_compra", { p_purchase_id: purchaseId, p_item_id: itemId });
    if (error) return replyWithDbError(request, reply, error, ERRO_SO_TITULAR);
    return reply.send({ ok: true, ajusteDoEstoque: (data as ResultadoDaCorrecao).ajuste });
  });

  app.post("/families/:familyId/purchases/:purchaseId/finalized-items", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId, purchaseId } = request.params as { familyId: string; purchaseId: string };

    const parsed = adicionarItemSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Dados inválidos" });
    }
    const body = parsed.data;

    if (await recusouCompraDeOutraFamilia(request, reply, ctx.supabase, familyId, purchaseId)) return;

    const { data, error } = await ctx.supabase.rpc("adicionar_item_na_compra", {
      p_purchase_id: purchaseId,
      p_stock_item_id: body.stockItemId ?? null,
      p_item_name: body.itemName ?? null,
      p_quantity: body.quantity,
      p_unit_price: body.unitPrice ?? null,
      p_group_id: body.groupId ?? null,
      p_item_id: body.id ?? null,
    });
    if (error) return replyWithDbError(request, reply, error, ERRO_SO_TITULAR);
    const resultado = data as ResultadoDaCorrecao;
    return reply.code(201).send({ item: resultado.item, ajusteDoEstoque: resultado.ajuste });
  });

  app.patch("/families/:familyId/purchases/:purchaseId/date", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId, purchaseId } = request.params as { familyId: string; purchaseId: string };

    const parsed = corrigirDataSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Data inválida" });
    }

    if (await recusouCompraDeOutraFamilia(request, reply, ctx.supabase, familyId, purchaseId)) return;

    const { data, error } = await ctx.supabase.rpc("corrigir_data_da_compra", {
      p_purchase_id: purchaseId,
      p_date: parsed.data.purchaseDate,
    });
    if (error) return replyWithDbError(request, reply, error, ERRO_SO_TITULAR);
    return reply.send({ purchase: data });
  });

  // Passou no caixa. Com valor fica definido, sem valor fica pendente para adicionar depois.
  // O trigger no banco incrementa o estoque quando finalized_at e preenchido.
  app.post("/families/:familyId/purchases/:purchaseId/finalize", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId, purchaseId } = request.params as { familyId: string; purchaseId: string };

    const parsed = finalizeSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: "Dados inválidos" });
    }

    const validacao = await validarNotaInformada(ctx.supabase, familyId, parsed.data.notaFiscal, purchaseId);
    if (!validacao.ok) return responderNotaRecusada(request, reply, validacao);

    const { data: current, error: currentError } = await ctx.supabase
      .from("purchases")
      .select("finalized_at")
      .eq("id", purchaseId)
      .single();

    if (currentError) return replyWithDbError(request, reply, currentError);
    if (current.finalized_at) {
      return reply.code(409).send({ error: "Compra já finalizada" });
    }

    const hasValue = parsed.data.totalValue !== undefined;
    const patch: Record<string, unknown> = { finalized_at: new Date().toISOString() };
    if (hasValue) {
      patch.total_value = parsed.data.totalValue;
      patch.value_status = "definido";
    }

    const { data, error } = await ctx.supabase
      .from("purchases")
      .update(patch)
      .eq("id", purchaseId)
      .select()
      .single();

    if (error) return replyWithDbError(request, reply, error);

    if (validacao.nota) {
      const erroNota = await salvarNotaDaCompra(ctx.supabase, {
        familyId,
        purchaseId,
        userId: ctx.userId,
        nota: validacao.nota,
      });
      // Responder erro aqui faria a fila offline repetir o finalizar, que ja aconteceu e o estoque ja
      // subiu. A compra segue finalizada e a nota pode ser informada de novo pelo editar
      if (erroNota) {
        request.log.error(erroNota);
        return reply.send({
          purchase: data,
          avisoNota: avisoDaNota(erroNota),
        });
      }
    }
    return reply.send({ purchase: data });
  });

  // Fluxo adicionar depois. Define o valor de uma compra ja finalizada sem valor
  app.patch("/families/:familyId/purchases/:purchaseId/value", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { purchaseId } = request.params as { familyId: string; purchaseId: string };

    const parsed = setValueSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Dados inválidos" });
    }

    const { data, error } = await ctx.supabase
      .from("purchases")
      .update({ total_value: parsed.data.totalValue, value_status: "definido" })
      .eq("id", purchaseId)
      .select()
      .single();

    if (error) return replyWithDbError(request, reply, error);
    return reply.send({ purchase: data });
  });

  // A compra aberta e cancelada por qualquer membro. A finalizada ja somou no estoque, entao so o
  // titular exclui, pela funcao do banco que desfaz o estoque e registra a exclusao
  app.delete("/families/:familyId/purchases/:purchaseId", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId, purchaseId } = request.params as { familyId: string; purchaseId: string };

    const { data: current } = await ctx.supabase
      .from("purchases")
      .select("finalized_at, family_id")
      .eq("id", purchaseId)
      .single();

    if (current?.finalized_at) {
      if (current.family_id !== familyId) return reply.code(404).send({ error: "Compra não encontrada" });
      const { error } = await ctx.supabase.rpc("excluir_compra", { p_purchase_id: purchaseId });
      if (error) {
        return replyWithDbError(request, reply, error, { "42501": "Somente o titular da família pode excluir uma compra finalizada" });
      }
      return reply.send({ ok: true });
    }

    // Os itens saem antes da compra, cada um na mesma ordem de travas da edicao de item, que trava o
    // item e depois a compra. Apagar so a compra levaria os itens pelo cascade depois de travar a
    // compra, e um ajuste de quantidade no mesmo instante ficaria esperando o cancelamento e vice versa.
    // Se a compra foi finalizada nesse meio tempo, a trava dos itens recusa e nada e apagado
    const { error: erroItens } = await ctx.supabase.from("purchase_items").delete().eq("purchase_id", purchaseId);
    if (erroItens) return replyWithDbError(request, reply, erroItens);

    const { error } = await ctx.supabase.from("purchases").delete().eq("id", purchaseId);
    if (error) return replyWithDbError(request, reply, error);
    return reply.send({ ok: true });
  });

  // Rateio, upsert da contribuicao de uma pessoa. Triggers no banco bloqueiam soma acima do total
  // e marcam rateio_status como fechado quando a soma iguala o total.
  app.put("/families/:familyId/purchases/:purchaseId/splits", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { purchaseId } = request.params as { familyId: string; purchaseId: string };

    const parsed = splitSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Dados inválidos" });
    }

    if (parsed.data.amount === 0) {
      const { error } = await ctx.supabase
        .from("purchase_splits")
        .delete()
        .eq("purchase_id", purchaseId)
        .eq("person_id", parsed.data.personId);
      if (error) return replyWithDbError(request, reply, error);
    } else {
      const { error } = await ctx.supabase
        .from("purchase_splits")
        .upsert(
          { purchase_id: purchaseId, person_id: parsed.data.personId, amount: parsed.data.amount },
          { onConflict: "purchase_id,person_id" },
        );
      if (error) return replyWithDbError(request, reply, error);
    }

    const { data: purchase, error: purchaseError } = await ctx.supabase
      .from("purchases")
      .select("id, total_value, rateio_status, purchase_splits(id, person_id, amount, people(name))")
      .eq("id", purchaseId)
      .single();

    if (purchaseError) return replyWithDbError(request, reply, purchaseError);
    return reply.send({ purchase });
  });
}
