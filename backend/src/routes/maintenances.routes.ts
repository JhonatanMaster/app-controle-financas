import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireAuth, type AuthContext } from "../lib/auth-context.js";
import { replyWithDbError } from "../lib/db-errors.js";
import {
  interpretarConteudoDaNota,
  lerNota,
  LIMITE_IMPORTACAO,
  notaDaManutencaoSchema,
  paraGravacao,
  resumirLeitura,
  resumirNumero,
} from "../lib/leitura-da-nota.js";
import {
  agruparServicos,
  anoSchema,
  manutencaoSchema,
  mensagemDeValidacao,
  montarManutencao,
  novaManutencaoSchema,
  repeteManutencao,
  type LinhaDaManutencao,
  type LinhaDoServico,
  type ManutencaoGravada,
} from "../lib/manutencoes.js";
import { carregarMembros } from "../lib/membros.js";
import { buscarNotaRepetida } from "../lib/notas-fiscais.js";
import { previasDeNota } from "../lib/previas-de-nota.js";
import { consultarViaRelay } from "../lib/relay-sefaz.js";

const settingsSchema = z.object({
  shared: z.boolean(),
});

// Salvar com nota pode consultar a SEFAZ quando a previa ja venceu, entao vale o limite da importacao.
// Sem nota nao ha o que proteger, e a contagem espera o corpo ser lido para saber
const LIMITE_AO_SALVAR = {
  ...LIMITE_IMPORTACAO,
  hook: "preHandler" as const,
  allowList: (request: FastifyRequest) => !(request.body as { nota?: unknown } | null)?.nota,
};

const COLUNAS_DA_MANUTENCAO =
  "id, maintenance_date, value, created_by, vehicles(id, brand, model, color, model_year, active), vehicle_maintenance_services(position, maintenance_services(name))";

type NotaResumida = {
  id: string;
  model: number | null;
  status: string;
  number: number | null;
  issuer_name: string | null;
  total_value: number | null;
};

type NotaCompleta = NotaResumida & { fiscal_note_items: { position: number }[] };

/**
 * Confere que o veiculo e visivel, e desta familia, e nao esta arquivado. Se a pessoa pode ou nao
 * lancar nele quem decide e o banco.
 *
 * @returns true quando a resposta ja foi enviada e a rota deve parar.
 */
async function recusouVeiculo(
  request: FastifyRequest,
  reply: FastifyReply,
  supabase: SupabaseClient,
  familyId: string,
  vehicleId: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("vehicles")
    .select("active")
    .eq("family_id", familyId)
    .eq("id", vehicleId)
    .single();
  if (error) {
    replyWithDbError(request, reply, error, { PGRST116: "Veículo não encontrado" });
    return true;
  }
  if (!data.active) {
    reply.code(400).send({ error: "Este veículo está arquivado. Reative o veículo para lançar manutenção nele" });
    return true;
  }
  return false;
}

/**
 * Responde a nova tentativa de uma manutencao ja gravada por esta pessoa com o id gerado no aparelho.
 * O 422 avisa que os dados mudaram entre as tentativas. O 409 seria lido pela fila offline como sucesso.
 *
 * @returns true quando a resposta ja foi enviada e a rota deve parar.
 */
async function respondeuRepeticao(
  request: FastifyRequest,
  reply: FastifyReply,
  ctx: AuthContext,
  familyId: string,
  id: string,
  pedido: z.infer<typeof novaManutencaoSchema>,
): Promise<boolean> {
  const { data, error } = await ctx.supabase
    .from("vehicle_maintenances")
    .select(
      "vehicle_id, maintenance_date, value, vehicle_maintenance_services(position, maintenance_services(name)), fiscal_notes(access_key, number)",
    )
    .eq("family_id", familyId)
    .eq("id", id)
    .eq("created_by", ctx.userId)
    .returns<ManutencaoGravada[]>()
    .maybeSingle();
  if (error) {
    replyWithDbError(request, reply, error);
    return true;
  }
  if (!data) return false;

  if (repeteManutencao(data as unknown as ManutencaoGravada, pedido)) {
    reply.code(201).send({ id });
  } else {
    reply.code(422).send({
      error: "Esta manutenção já foi registrada com outros dados. Abra a manutenção para corrigir o que mudou",
      jaRegistrada: true,
      id,
    });
  }
  return true;
}

/**
 * Prepara a nota para a previa ou para gravar. Usa a leitura guardada na previa e so consulta a SEFAZ
 * quando ela nao existe mais.
 *
 * @returns Null quando a resposta de erro ja foi enviada e a rota deve parar.
 */
async function prepararNota(
  request: FastifyRequest,
  reply: FastifyReply,
  ctx: AuthContext,
  familyId: string,
  { conteudo, apenasChave }: z.infer<typeof notaDaManutencaoSchema>,
) {
  const lido = interpretarConteudoDaNota(conteudo);
  if ("erro" in lido) {
    reply.code(400).send({ error: lido.erro });
    return null;
  }
  if (lido.tipo === "numero") {
    return {
      resumo: resumirNumero(lido.numero),
      gravacao: { p_nota: { status: "so_numero", number: lido.numero }, p_itens: [] },
      concluir: () => undefined,
    };
  }

  // Antes de consultar a SEFAZ, para nao gastar uma consulta com nota repetida
  const repetida = await buscarNotaRepetida(ctx.supabase, familyId, lido.chave.chave);
  if (repetida.error) {
    replyWithDbError(request, reply, repetida.error);
    return null;
  }
  if (repetida.dona) {
    reply.code(409).send(repetida.dona);
    return null;
  }

  const dono = { userId: ctx.userId, familyId, chave: lido.chave.chave };
  let leitura = apenasChave ? null : previasDeNota.buscar(dono);
  if (!leitura) {
    const resultado = await lerNota(lido, apenasChave, consultarViaRelay);
    if (!resultado.ok) {
      const { causa, erro, podeRegistrarSoChave } = resultado;
      if (causa) request.log.warn({ causa }, "falha ao consultar a nota da manutencao na SEFAZ");
      reply.code(resultado.status).send({ error: erro, podeRegistrarSoChave });
      return null;
    }
    leitura = resultado.leitura;
    // A nota so pela chave nao custou consulta, e guardada ela esconderia a leitura completa depois
    if (leitura.nota) previasDeNota.guardar(dono, leitura);
  }

  return {
    resumo: resumirLeitura(leitura),
    gravacao: paraGravacao(leitura),
    concluir: () => previasDeNota.descartar(dono),
  };
}

/**
 * A repeticao que so o banco percebe, como a nota de uma manutencao privada, chega como 23505 com a
 * mensagem escrita pela funcao. Outro 23505 traz nomes do schema e recebe a mensagem generica.
 */
function responderFalhaAoGravar(request: FastifyRequest, reply: FastifyReply, error: PostgrestError) {
  const daNota = ["Esta nota já foi registrada", "Esta manutenção já tem uma nota"].includes(error.message);
  return replyWithDbError(request, reply, error, daNota ? { "23505": error.message } : {});
}

export async function maintenancesRoutes(app: FastifyInstance) {
  // So o titular muda o compartilhamento. O RLS da tabela families ja barra os demais, mas a checagem
  // aqui devolve 403 claro, em vez de um 404 que nao explica nada
  app.patch("/families/:familyId/maintenances/settings", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId } = request.params as { familyId: string };

    const parsed = settingsSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Dados inválidos" });
    }

    const membros = await carregarMembros(ctx.supabase, familyId, ctx.userId);
    if (membros.error) return replyWithDbError(request, reply, membros.error);
    if (!membros.data.isTitular) {
      return reply.code(403).send({ error: "Somente o titular pode alterar o compartilhamento" });
    }

    const { data, error } = await ctx.supabase
      .from("families")
      .update({ manutencoes_compartilhadas: parsed.data.shared })
      .eq("id", familyId)
      .select("manutencoes_compartilhadas")
      .single();
    if (error) return replyWithDbError(request, reply, error);
    return reply.send({ shared: data.manutencoes_compartilhadas });
  });

  // Nomes para sugerir enquanto a pessoa digita. Nome sem uso visivel fica de fora, porque pode ser um
  // erro de digitacao ja corrigido
  app.get("/families/:familyId/maintenance-services", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId } = request.params as { familyId: string };

    const { data, error } = await ctx.supabase
      .from("maintenance_services")
      .select("name, name_key, created_by, vehicle_maintenance_services(count)")
      .eq("family_id", familyId)
      .returns<LinhaDoServico[]>();
    if (error) return replyWithDbError(request, reply, error);
    return reply.send({ services: agruparServicos(data, ctx.userId) });
  });

  app.get("/families/:familyId/maintenances", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId } = request.params as { familyId: string };

    const parsed = anoSchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Informe o ano com quatro números" });
    }
    const { year } = parsed.data;

    const [familia, membros, manutencoes] = await Promise.all([
      ctx.supabase.from("families").select("manutencoes_compartilhadas").eq("id", familyId).single(),
      carregarMembros(ctx.supabase, familyId, ctx.userId),
      ctx.supabase
        .from("vehicle_maintenances")
        .select(`${COLUNAS_DA_MANUTENCAO}, fiscal_notes(id, model, status, number, issuer_name, total_value)`)
        .eq("family_id", familyId)
        .gte("maintenance_date", `${year}-01-01`)
        .lte("maintenance_date", `${year}-12-31`)
        .order("maintenance_date", { ascending: false })
        .order("created_at", { ascending: false })
        .returns<LinhaDaManutencao<NotaResumida>[]>(),
    ]);
    if (familia.error) return replyWithDbError(request, reply, familia.error);
    if (membros.error) return replyWithDbError(request, reply, membros.error);
    if (manutencoes.error) return replyWithDbError(request, reply, manutencoes.error);

    const { nomes } = membros.data;
    return reply.send({
      shared: familia.data.manutencoes_compartilhadas,
      userId: ctx.userId,
      maintenances: manutencoes.data.map((linha) => montarManutencao(linha, nomes)),
    });
  });

  app.get("/families/:familyId/maintenances/:maintenanceId", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId, maintenanceId } = request.params as { familyId: string; maintenanceId: string };

    // A pagina da SEFAZ pesa dezenas de KB, entao aqui vai so se ela existe, e o conteudo sai pela rota
    // html da nota
    const [membros, manutencao, comPagina] = await Promise.all([
      carregarMembros(ctx.supabase, familyId, ctx.userId),
      ctx.supabase
        .from("vehicle_maintenances")
        .select(
          `${COLUNAS_DA_MANUTENCAO}, fiscal_notes(id, access_key, model, status, uf_code, series, number, issuer_name, issuer_cnpj, issuer_address, issued_at, total_value, discount_value, items_count, payments, authorization_protocol, consultation_url, created_at, fiscal_note_items(id, position, item_name, quantity, unit, unit_price, total_price, product_code))`,
        )
        .eq("family_id", familyId)
        .eq("id", maintenanceId)
        .returns<LinhaDaManutencao<NotaCompleta>[]>()
        .single(),
      ctx.supabase
        .from("fiscal_notes")
        .select("id")
        .eq("family_id", familyId)
        .eq("maintenance_id", maintenanceId)
        .not("source_html", "is", null)
        .maybeSingle(),
    ]);
    if (membros.error) return replyWithDbError(request, reply, membros.error);
    if (manutencao.error) {
      return replyWithDbError(request, reply, manutencao.error, { PGRST116: "Manutenção não encontrada" });
    }
    if (comPagina.error) return replyWithDbError(request, reply, comPagina.error);

    const { fiscal_note: nota, ...resto } = montarManutencao(
      manutencao.data as unknown as LinhaDaManutencao<NotaCompleta>,
      membros.data.nomes,
    );
    if (!nota) return reply.send({ userId: ctx.userId, maintenance: { ...resto, fiscal_note: null } });

    const { fiscal_note_items: itens, ...dadosDaNota } = nota;
    return reply.send({
      userId: ctx.userId,
      maintenance: {
        ...resto,
        fiscal_note: {
          ...dadosDaNota,
          has_html: Boolean(comPagina.data),
          items: [...itens].sort((a, b) => a.position - b.position),
        },
      },
    });
  });

  // Le a nota para a pessoa conferir antes de salvar. Nao grava nada
  app.post(
    "/families/:familyId/maintenances/nota/previa",
    { config: { rateLimit: LIMITE_IMPORTACAO } },
    async (request, reply) => {
      const ctx = await requireAuth(request, reply);
      if (!ctx) return;
      const { familyId } = request.params as { familyId: string };

      const parsed = notaDaManutencaoSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Leia o código da nota ou informe a chave de acesso ou o número" });
      }

      const nota = await prepararNota(request, reply, ctx, familyId, parsed.data);
      if (!nota) return;
      return reply.send(nota.resumo);
    },
  );

  app.post("/families/:familyId/maintenances", { config: { rateLimit: LIMITE_AO_SALVAR } }, async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId } = request.params as { familyId: string };

    const parsed = novaManutencaoSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: mensagemDeValidacao(parsed.error), details: parsed.error.flatten() });
    }
    const body = parsed.data;

    // Antes das outras checagens, porque o veiculo pode ter sido arquivado entre as duas tentativas
    if (body.id && (await respondeuRepeticao(request, reply, ctx, familyId, body.id, body))) return;

    if (await recusouVeiculo(request, reply, ctx.supabase, familyId, body.vehicleId)) return;

    const nota = body.nota ? await prepararNota(request, reply, ctx, familyId, body.nota) : undefined;
    if (nota === null) return;

    const { data, error } = await ctx.supabase.rpc("registrar_manutencao", {
      p_family_id: familyId,
      p_manutencao: { id: body.id, vehicle_id: body.vehicleId, maintenance_date: body.date, value: body.value },
      p_servicos: body.services,
      ...nota?.gravacao,
    });
    if (error) {
      // Duas tentativas ao mesmo tempo passam juntas pela checagem de cima, e a segunda esbarra na chave
      if (
        error.code === "23505" &&
        body.id &&
        (await respondeuRepeticao(request, reply, ctx, familyId, body.id, body))
      ) {
        return;
      }
      return responderFalhaAoGravar(request, reply, error);
    }
    nota?.concluir();
    return reply.code(201).send({ id: data });
  });

  // Recebe a manutencao inteira, como o formulario de edicao manda, e a lista de servicos troca a anterior
  app.patch("/families/:familyId/maintenances/:maintenanceId", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId, maintenanceId } = request.params as { familyId: string; maintenanceId: string };

    const parsed = manutencaoSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: mensagemDeValidacao(parsed.error), details: parsed.error.flatten() });
    }
    const body = parsed.data;

    const { data: atual, error: erroAtual } = await ctx.supabase
      .from("vehicle_maintenances")
      .select("vehicle_id")
      .eq("family_id", familyId)
      .eq("id", maintenanceId)
      .single();
    if (erroAtual) return replyWithDbError(request, reply, erroAtual, { PGRST116: "Manutenção não encontrada" });

    // A manutencao antiga de um veiculo ja arquivado continua editavel. So trocar para ele e recusado
    if (
      body.vehicleId !== atual.vehicle_id &&
      (await recusouVeiculo(request, reply, ctx.supabase, familyId, body.vehicleId))
    ) {
      return;
    }

    const { error } = await ctx.supabase.rpc("atualizar_manutencao", {
      p_id: maintenanceId,
      p_manutencao: { vehicle_id: body.vehicleId, maintenance_date: body.date, value: body.value },
      p_servicos: body.services,
    });
    if (error) {
      return replyWithDbError(request, reply, error, { "42501": "Somente quem lançou a manutenção pode alterá-la" });
    }
    return reply.send({ ok: true });
  });

  // O RLS so libera a propria manutencao, entao apagar a de outra pessoa cai no 404 e nao apaga nada
  app.delete("/families/:familyId/maintenances/:maintenanceId", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId, maintenanceId } = request.params as { familyId: string; maintenanceId: string };

    const { error } = await ctx.supabase
      .from("vehicle_maintenances")
      .delete()
      .eq("id", maintenanceId)
      .eq("family_id", familyId)
      .select("id")
      .single();
    if (error) {
      return replyWithDbError(request, reply, error, { PGRST116: "Manutenção não encontrada entre as que você lançou" });
    }
    return reply.send({ ok: true });
  });

  // Anexa a nota a uma manutencao ja registrada. O valor informado pela pessoa fica como esta
  app.put(
    "/families/:familyId/maintenances/:maintenanceId/fiscal-note",
    { config: { rateLimit: LIMITE_IMPORTACAO } },
    async (request, reply) => {
      const ctx = await requireAuth(request, reply);
      if (!ctx) return;
      const { familyId, maintenanceId } = request.params as { familyId: string; maintenanceId: string };

      const parsed = notaDaManutencaoSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Leia o código da nota ou informe a chave de acesso ou o número" });
      }

      // Conferido antes de ler a nota, para nao consultar a SEFAZ a toa
      const { data: manutencao, error: erroManutencao } = await ctx.supabase
        .from("vehicle_maintenances")
        .select("created_by, fiscal_notes(id)")
        .eq("family_id", familyId)
        .eq("id", maintenanceId)
        .single();
      if (erroManutencao) {
        return replyWithDbError(request, reply, erroManutencao, { PGRST116: "Manutenção não encontrada" });
      }
      if (manutencao.created_by !== ctx.userId) {
        return reply.code(403).send({ error: "Somente quem lançou a manutenção pode anexar a nota" });
      }
      if ([manutencao.fiscal_notes].flat().some(Boolean)) {
        return reply.code(409).send({ error: "Esta manutenção já tem uma nota. Remova a atual para anexar outra" });
      }

      const nota = await prepararNota(request, reply, ctx, familyId, parsed.data);
      if (!nota) return;

      const { data, error } = await ctx.supabase.rpc("anexar_nota_a_manutencao", { p_id: maintenanceId, ...nota.gravacao });
      if (error) return responderFalhaAoGravar(request, reply, error);
      nota.concluir();
      return reply.send({ fiscalNoteId: data, status: nota.resumo.status });
    },
  );

  app.delete("/families/:familyId/maintenances/:maintenanceId/fiscal-note", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId, maintenanceId } = request.params as { familyId: string; maintenanceId: string };

    const { error } = await ctx.supabase
      .from("fiscal_notes")
      .delete()
      .eq("maintenance_id", maintenanceId)
      .eq("family_id", familyId)
      .select("id")
      .single();
    if (error) {
      return replyWithDbError(request, reply, error, { PGRST116: "Nota não encontrada entre as manutenções que você lançou" });
    }
    return reply.send({ ok: true });
  });
}
