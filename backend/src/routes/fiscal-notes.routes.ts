import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireAuth } from "../lib/auth-context.js";
import { replyWithDbError } from "../lib/db-errors.js";
import { ErroDeConsulta, interpretarPaginaDaNota, interpretarQrCode, limparHtmlParaGuardar, type NotaLida } from "../lib/nfce.js";
import {
  carregarConferencia,
  ERRO_NOTA_REPETIDA,
  escolhasAutomaticas,
  montarVinculos,
  salvarNotaDaCompra,
  validarNotaInformada,
  type ResultadoDaConferencia,
} from "../lib/notas-fiscais.js";
import { consultarViaRelay } from "../lib/relay-sefaz.js";
import { chaveDaDescricao } from "../lib/vinculos.js";

const importSchema = z.object({
  // O texto lido do QR Code, a URL colada ou a chave de 44 digitos digitada
  conteudo: z.string().trim().min(44).max(2000),
  // Quando a SEFAZ esta fora do ar a pessoa pode registrar a nota so com o que a chave traz e
  // informar o valor depois
  apenasChave: z.boolean().default(false),
});

// Cada importacao com QR Code vira uma consulta a SEFAZ pela internet de casa do servico comunica
// sefaz, entao o limite protege o portal do estado e a conexao de quem hospeda o servico
const LIMITE_IMPORTACAO = { max: 15, timeWindow: "1 minute" };

/** Forma de pagamento resumida que vai para a compra; o detalhe de cada uma fica na nota */
function formaPrincipal(pagamentos: NotaLida["payments"]): string | null {
  if (pagamentos.length === 0) return null;
  const nomes = [...new Set(pagamentos.map((p) => p.method))];
  return nomes.join(" + ").slice(0, 60);
}

const notaSchema = z.object({
  // Chave de acesso, URL do QR Code ou numero da nota. Nulo ou vazio remove a nota da compra
  notaFiscal: z.string().trim().max(2000).nullable(),
});

// Quanto 1 unidade da nota vale no estoque. O teto acompanha a regra do banco
const fatorSchema = z.number().positive().max(10000).default(1);

const vinculosSchema = z.object({
  vinculos: z
    .array(
      z.discriminatedUnion("action", [
        z.object({ action: z.literal("ligar"), itemId: z.string().uuid(), stockItemId: z.string().uuid(), factor: fatorSchema }),
        z.object({
          action: z.literal("criar"),
          itemId: z.string().uuid(),
          factor: fatorSchema,
          newItem: z.object({
            name: z.string().trim().min(1).max(120),
            unit: z.string().trim().min(1).max(10).default("un"),
            groupId: z.string().uuid().nullable().optional(),
          }),
        }),
        z.object({ action: z.literal("ignorar"), itemId: z.string().uuid() }),
      ]),
    )
    .min(1)
    .max(1000),
});

/**
 * Confere que a nota e desta familia e foi lida pelo QR Code. A nota informada a mao fica numa compra
 * registrada pela pessoa, e sai pelo editar sem levar nada junto.
 *
 * @returns true quando a resposta ja foi enviada e a rota deve parar.
 */
async function recusouNotaQueNaoFoiImportada(
  request: FastifyRequest,
  reply: FastifyReply,
  supabase: SupabaseClient,
  familyId: string,
  noteId: string,
): Promise<boolean> {
  const { data: nota, error } = await supabase
    .from("fiscal_notes")
    .select("status")
    .eq("family_id", familyId)
    .eq("id", noteId)
    .single();
  if (error) {
    replyWithDbError(request, reply, error, { PGRST116: "Nota não encontrada" });
    return true;
  }
  if (nota.status !== "importada") {
    reply.code(400).send({ error: "Para tirar a nota desta compra, use Editar e Remover nota" });
    return true;
  }
  return false;
}

function responderFalhaDaConferencia(
  request: FastifyRequest,
  reply: FastifyReply,
  falha: Exclude<ResultadoDaConferencia, { ok: true }>,
) {
  if (falha.status === "banco") return replyWithDbError(request, reply, falha.error);
  return reply.code(falha.status).send({ error: falha.erro });
}

export async function fiscalNotesRoutes(app: FastifyInstance) {
  app.post(
    "/families/:familyId/fiscal-notes/import",
    { config: { rateLimit: LIMITE_IMPORTACAO } },
    async (request, reply) => {
      const ctx = await requireAuth(request, reply);
      if (!ctx) return;
      const { familyId } = request.params as { familyId: string };

      const parsed = importSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Leia o QR Code da nota ou informe a chave de acesso com 44 números" });
      }

      const lido = interpretarQrCode(parsed.data.conteudo);
      if (!lido) {
        return reply.code(400).send({
          error: "Não reconheci uma nota fiscal. Confira se é o QR Code do cupom ou se os 44 números da chave estão certos.",
        });
      }
      const { chave } = lido;

      // Antes de consultar a SEFAZ, para nao gastar uma consulta com nota repetida
      const { data: existente, error: erroExistente } = await ctx.supabase
        .from("fiscal_notes")
        .select("purchase_id")
        .eq("family_id", familyId)
        .eq("access_key", chave.chave)
        .maybeSingle();
      if (erroExistente) return replyWithDbError(request, reply, erroExistente);
      if (existente) {
        return reply.code(409).send({ error: "Esta nota já foi registrada", purchaseId: existente.purchase_id });
      }

      let nota: NotaLida | null = null;
      let html: string | null = null;
      let urlDaConsulta: string | null = lido.tipo === "url" ? lido.url.toString() : null;

      if (lido.tipo === "url" && !parsed.data.apenasChave) {
        try {
          const pagina = await consultarViaRelay(lido.url);
          urlDaConsulta = pagina.urlFinal;
          const interpretada = interpretarPaginaDaNota(pagina.html);
          // Uma pagina de outra nota, ou de erro do portal, nunca pode virar esta compra
          if (interpretada.accessKey && interpretada.accessKey !== chave.chave) {
            return reply.code(422).send({ error: "A SEFAZ devolveu uma nota diferente da lida no QR Code" });
          }
          if (interpretada.items.length === 0) {
            return reply.code(422).send({
              error: "A SEFAZ respondeu, mas não consegui ler os itens desta nota. Você pode registrar só com a chave.",
              podeRegistrarSoChave: true,
            });
          }
          nota = interpretada;
          html = limparHtmlParaGuardar(pagina.html, pagina.urlFinal);
        } catch (err) {
          if (err instanceof ErroDeConsulta) {
            request.log.warn(
              { host: lido.url.hostname, causa: String(err.cause ?? err.message) },
              "falha ao consultar a nota na SEFAZ",
            );
            return reply.code(502).send({ error: err.message, podeRegistrarSoChave: true });
          }
          throw err;
        }
      }

      const status = nota ? "importada" : "so_chave";
      const dataDaCompra = nota?.issuedAt?.slice(0, 10) ?? null;

      const { data: purchaseId, error } = await ctx.supabase.rpc("importar_nota_fiscal", {
        p_family_id: familyId,
        p_nota: {
          access_key: chave.chave,
          model: chave.modelo,
          status,
          uf_code: chave.codigoUf,
          series: nota?.series ?? chave.serie,
          number: nota?.number ?? chave.numero,
          issuer_name: nota?.issuerName ?? null,
          issuer_cnpj: nota?.issuerCnpj ?? chave.cnpjEmitente,
          issuer_address: nota?.issuerAddress ?? null,
          issued_at: nota?.issuedAt ?? null,
          purchase_date: dataDaCompra,
          total_value: nota?.totalValue ?? null,
          discount_value: nota?.discountValue ?? null,
          items_count: nota ? (nota.itemsCount ?? nota.items.length) : null,
          payments: nota?.payments ?? [],
          payment_method: nota ? formaPrincipal(nota.payments) : null,
          authorization_protocol: nota?.authorizationProtocol ?? null,
          consultation_url: urlDaConsulta?.slice(0, 1000) ?? null,
          source_html: html,
        },
        p_itens: (nota?.items ?? []).map((item) => ({
          name: item.name,
          quantity: item.quantity,
          unit: item.unit,
          unit_price: item.unitPrice,
          total_price: item.totalPrice,
          product_code: item.productCode,
        })),
      });

      if (error) return replyWithDbError(request, reply, error, { "23505": "Esta nota já foi registrada" });

      // Os itens que a familia ja ligou em notas anteriores entram no estoque sem perguntar. A
      // compra ja foi registrada, entao uma falha aqui nao derruba a importacao, e os itens ficam
      // pendentes para a conferencia
      let noteId: string | null = null;
      let vinculos: { automaticos: number; pendentes: number } | null = null;
      if (status === "importada") {
        const carregada = await carregarConferencia(ctx.supabase, familyId, { purchaseId });
        if (carregada.ok) {
          const { itens } = carregada.conferencia;
          noteId = carregada.conferencia.noteId;
          const pendentes = itens.filter((i) => i.situacao === "pendente").length;
          const automaticas = escolhasAutomaticas(itens);
          vinculos = { automaticos: 0, pendentes };

          if (automaticas.length > 0) {
            const { data: ligados, error: erroLigar } = await ctx.supabase.rpc("ligar_itens_da_nota", {
              p_purchase_id: purchaseId,
              p_links: montarVinculos(itens, automaticas),
            });
            if (erroLigar) {
              request.log.error({ err: erroLigar, purchaseId }, "falha ao ligar sozinho os itens da nota");
            } else {
              vinculos = { automaticos: ligados ?? 0, pendentes: pendentes - automaticas.length };
            }
          }
        } else {
          request.log.error({ falha: carregada, purchaseId }, "falha ao carregar a conferencia da nota importada");
        }
      }

      return reply.code(201).send({
        purchaseId,
        noteId,
        status,
        itens: nota?.items.length ?? 0,
        totalValue: nota?.totalValue ?? null,
        vinculos,
      });
    },
  );

  // Para quando a pessoa leu o cupom errado. A compra nasceu da leitura da nota, entao sai junto com ela, e o
  // cascade leva itens, rateio e historico do valor. Como a exclusao de compra finalizada, so o
  // titular faz, e a funcao do banco tira do estoque, na mesma transacao, o que os itens ligados somaram
  app.delete("/families/:familyId/fiscal-notes/:noteId", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId, noteId } = request.params as { familyId: string; noteId: string };

    if (await recusouNotaQueNaoFoiImportada(request, reply, ctx.supabase, familyId, noteId)) return;

    const { error } = await ctx.supabase.rpc("excluir_nota_importada", { p_note_id: noteId });
    if (error) {
      return replyWithDbError(request, reply, error, { "42501": "Somente o titular da família pode excluir uma nota lida pelo QR Code" });
    }
    return reply.send({ ok: true });
  });

  // Para a nota lida na compra errada, quando a compra aconteceu de verdade. A compra fica com a data,
  // o valor e o rateio, e perde os itens, a forma de pagamento e a loja, que vieram da nota
  app.post("/families/:familyId/fiscal-notes/:noteId/detach", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId, noteId } = request.params as { familyId: string; noteId: string };

    if (await recusouNotaQueNaoFoiImportada(request, reply, ctx.supabase, familyId, noteId)) return;

    const { data, error } = await ctx.supabase.rpc("remover_nota_da_compra", { p_note_id: noteId });
    if (error) {
      return replyWithDbError(request, reply, error, { "42501": "Somente o titular da família pode tirar a nota de uma compra" });
    }
    return reply.send({ purchaseId: data });
  });

  // Conferencia dos itens da nota com o estoque, logo depois da leitura ou mais tarde pelo detalhe
  app.get("/families/:familyId/fiscal-notes/:noteId/links", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId, noteId } = request.params as { familyId: string; noteId: string };

    const carregada = await carregarConferencia(ctx.supabase, familyId, { noteId });
    if (!carregada.ok) return responderFalhaDaConferencia(request, reply, carregada);
    return reply.send(carregada.conferencia);
  });

  app.post("/families/:familyId/fiscal-notes/:noteId/links", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId, noteId } = request.params as { familyId: string; noteId: string };

    const parsed = vinculosSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Dados inválidos" });
    }

    // Tambem confirma que a nota e desta familia e foi importada antes de qualquer escrita
    const carregada = await carregarConferencia(ctx.supabase, familyId, { noteId });
    if (!carregada.ok) return responderFalhaDaConferencia(request, reply, carregada);
    const { conferencia } = carregada;

    const daNota = new Set(conferencia.itens.map((i) => i.id));
    const escolhidos = new Set(parsed.data.vinculos.map((v) => v.itemId));
    const algumDeFora = parsed.data.vinculos.some((v) => !daNota.has(v.itemId));
    if (algumDeFora || escolhidos.size !== parsed.data.vinculos.length) {
      return reply.code(400).send({ error: "Item não pertence a esta nota" });
    }

    const { data: ligados, error } = await ctx.supabase.rpc("ligar_itens_da_nota", {
      p_purchase_id: conferencia.purchaseId,
      p_links: montarVinculos(conferencia.itens, parsed.data.vinculos),
    });
    if (error) return replyWithDbError(request, reply, error, { "23514": "Fator inválido para este item" });

    const atualizada = await carregarConferencia(ctx.supabase, familyId, { noteId });
    if (!atualizada.ok) return responderFalhaDaConferencia(request, reply, atualizada);
    return reply.send({ ligados: ligados ?? 0, ...atualizada.conferencia });
  });

  // Desfaz o item ligado ao produto errado, tirando do estoque o que ele somou e esquecendo o vinculo
  app.delete("/families/:familyId/fiscal-notes/:noteId/links/:itemId", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId, noteId, itemId } = request.params as { familyId: string; noteId: string; itemId: string };

    const carregada = await carregarConferencia(ctx.supabase, familyId, { noteId });
    if (!carregada.ok) return responderFalhaDaConferencia(request, reply, carregada);
    const item = carregada.conferencia.itens.find((i) => i.id === itemId);
    if (!item) return reply.code(400).send({ error: "Item não pertence a esta nota" });

    const { error } = await ctx.supabase.rpc("desfazer_vinculo_do_item", {
      p_item_id: item.id,
      p_description_key: chaveDaDescricao(item.itemName),
    });
    if (error) return replyWithDbError(request, reply, error);

    const atualizada = await carregarConferencia(ctx.supabase, familyId, { noteId });
    if (!atualizada.ok) return responderFalhaDaConferencia(request, reply, atualizada);
    return reply.send(atualizada.conferencia);
  });

  // A pagina original fica fora do detalhe da compra porque pesa dezenas de KB e so e usada quando
  // a pessoa pede para ver ou baixar a nota completa
  app.get("/families/:familyId/fiscal-notes/:noteId/html", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId, noteId } = request.params as { familyId: string; noteId: string };

    const { data, error } = await ctx.supabase
      .from("fiscal_notes")
      .select("access_key, source_html")
      .eq("family_id", familyId)
      .eq("id", noteId)
      .single();

    if (error) return replyWithDbError(request, reply, error, { PGRST116: "Nota não encontrada" });
    if (!data.source_html) {
      return reply.code(404).send({ error: "Esta nota foi registrada só pela chave, sem a página da SEFAZ" });
    }
    return reply.send({ accessKey: data.access_key, html: data.source_html });
  });

  // Fluxo editar. Informa, troca ou remove a nota de uma compra ja registrada
  app.put("/families/:familyId/purchases/:purchaseId/fiscal-note", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId, purchaseId } = request.params as { familyId: string; purchaseId: string };

    const parsed = notaSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Dados inválidos" });
    }

    // Garante que a compra e desta familia antes de pendurar a nota nela
    const { data: compra, error: erroCompra } = await ctx.supabase
      .from("purchases")
      .select("id, fiscal_notes(status)")
      .eq("family_id", familyId)
      .eq("id", purchaseId)
      .single();
    if (erroCompra) return replyWithDbError(request, reply, erroCompra, { PGRST116: "Compra não encontrada" });

    // A nota lida pelo QR Code pode ter itens ligados que ja somaram no estoque. Trocar ou remover a
    // nota por aqui apagaria a nota sem desfazer essa entrada, entao ela so sai pela exclusao, que desfaz
    const notaAtual = Array.isArray(compra.fiscal_notes) ? compra.fiscal_notes[0] : compra.fiscal_notes;
    if (notaAtual?.status === "importada") {
      return reply.code(400).send({
        error:
          "Esta nota foi lida pelo QR Code. Só o titular da família a corrige, pelo cartão da nota: \"Esta nota não é desta compra\" tira a nota e mantém a compra, e Excluir leva a compra junto",
      });
    }

    const validacao = await validarNotaInformada(ctx.supabase, familyId, parsed.data.notaFiscal, purchaseId);
    if (!validacao.ok) return reply.code(validacao.status).send({ error: validacao.erro });

    const error = await salvarNotaDaCompra(ctx.supabase, {
      familyId,
      purchaseId,
      userId: ctx.userId,
      nota: validacao.nota,
    });
    if (error) return replyWithDbError(request, reply, error, ERRO_NOTA_REPETIDA);

    const { data, error: erroLeitura } = await ctx.supabase
      .from("fiscal_notes")
      .select("id, access_key, model, status, uf_code, series, number, issuer_cnpj, created_at")
      .eq("purchase_id", purchaseId)
      .maybeSingle();
    if (erroLeitura) return replyWithDbError(request, reply, erroLeitura);
    return reply.send({ fiscalNote: data });
  });
}
