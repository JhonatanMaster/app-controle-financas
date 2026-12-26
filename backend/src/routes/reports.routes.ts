import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { requireAuth, type AuthContext } from "../lib/auth-context.js";
import { replyWithDbError } from "../lib/db-errors.js";
import { devolverEnvio, reservarEnvio } from "../lib/limite-de-envio.js";
import { mensagemDeValidacao } from "../lib/manutencoes.js";
import { carregarMembros } from "../lib/membros.js";
import { gerarPdf, RelatorioGrandeDemais } from "../lib/relatorio-pdf.js";
import {
  descreverDocumento,
  emissaoBr,
  envioSchema,
  filtroSchema,
  nomeDoArquivo,
  prepararRelatorio,
  tipoSchema,
  type DadosDoRelatorio,
  type Relatorio,
  type TipoDeRelatorio,
} from "../lib/relatorios.js";
import { EmailDeliveryError, mascararEmail, sendReportEmail } from "../lib/resend.js";

const FUNCAO_DO_BANCO: Record<TipoDeRelatorio, string> = {
  total: "relatorio_custo_total",
  manutencao: "relatorio_manutencao",
  combustivel: "relatorio_combustivel",
};

// Desenhar o PDF ocupa o processo, que atende uma requisicao por vez nessa hora
const LIMITE_DO_PDF = { max: 20, timeWindow: "1 minute" };

// Pega quem cria varias contas para multiplicar o limite por usuario. A folga e para a casa inteira, que
// sai pelo mesmo IP
const LIMITE_DE_ENVIO_POR_IP = { max: 30, timeWindow: "1 hour" };

type Filtro = { from: string; to: string; vehicleId?: string };

/** @returns O tipo da URL, ou null quando a resposta de erro ja foi enviada. */
function lerTipo(request: FastifyRequest, reply: FastifyReply): TipoDeRelatorio | null {
  const tipo = tipoSchema.safeParse((request.params as { tipo: string }).tipo);
  if (tipo.success) return tipo.data;
  reply.code(404).send({ error: "Relatório não encontrado" });
  return null;
}

/** @returns O filtro da query, ou null quando a resposta de erro ja foi enviada. */
function lerFiltro(request: FastifyRequest, reply: FastifyReply): Filtro | null {
  const filtro = filtroSchema.safeParse(request.query);
  if (filtro.success) return filtro.data;
  reply.code(400).send({ error: mensagemDeValidacao(filtro.error, "Informe as datas inicial e final do período") });
  return null;
}

/**
 * Carrega o relatorio e quem esta pedindo.
 * @returns Null quando a resposta de erro ja foi enviada.
 */
async function carregarRelatorio(
  request: FastifyRequest,
  reply: FastifyReply,
  ctx: AuthContext,
  tipo: TipoDeRelatorio,
  { from, to, vehicleId }: Filtro,
): Promise<{ relatorio: Relatorio; emissor: string | null } | null> {
  const { familyId } = request.params as { familyId: string };
  if (vehicleId && tipo !== "manutencao") {
    reply.code(400).send({ error: "Só o relatório de manutenção pode ser filtrado por veículo" });
    return null;
  }

  const [familia, membros, dados] = await Promise.all([
    ctx.supabase.from("families").select("name").eq("id", familyId).single(),
    carregarMembros(ctx.supabase, familyId, ctx.userId),
    ctx.supabase.rpc(FUNCAO_DO_BANCO[tipo], {
      p_family_id: familyId,
      p_de: from,
      p_ate: to,
      ...(vehicleId ? { p_vehicle_id: vehicleId } : {}),
    }),
  ]);
  // Primeiro a familia, porque para quem nao e dela o relatorio viria zerado em vez de recusado
  if (familia.error) {
    replyWithDbError(request, reply, familia.error, { PGRST116: "Família não encontrada" });
    return null;
  }
  if (membros.error) {
    replyWithDbError(request, reply, membros.error);
    return null;
  }
  if (dados.error) {
    replyWithDbError(request, reply, dados.error);
    return null;
  }

  const relatorio = prepararRelatorio({ tipo, dados: dados.data } as DadosDoRelatorio, familia.data.name, {
    de: from,
    ate: to,
  });
  return { relatorio, emissor: membros.data.userName };
}

/** @returns O PDF, ou null quando a resposta de erro ja foi enviada. */
async function gerarOuRecusar(reply: FastifyReply, relatorio: Relatorio, emissor: string | null): Promise<Buffer | null> {
  try {
    return await gerarPdf(descreverDocumento(relatorio), emissaoBr(new Date()), emissor);
  } catch (err) {
    if (!(err instanceof RelatorioGrandeDemais)) throw err;
    reply.code(422).send({ error: err.message });
    return null;
  }
}

export async function reportsRoutes(app: FastifyInstance) {
  app.get("/families/:familyId/reports/:tipo", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const tipo = lerTipo(request, reply);
    if (!tipo) return;
    const filtro = lerFiltro(request, reply);
    if (!filtro) return;

    const carregado = await carregarRelatorio(request, reply, ctx, tipo, filtro);
    if (!carregado) return;
    return reply.send(carregado.relatorio);
  });

  app.get("/families/:familyId/reports/:tipo/pdf", { config: { rateLimit: LIMITE_DO_PDF } }, async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const tipo = lerTipo(request, reply);
    if (!tipo) return;
    const filtro = lerFiltro(request, reply);
    if (!filtro) return;

    const carregado = await carregarRelatorio(request, reply, ctx, tipo, filtro);
    if (!carregado) return;
    const pdf = await gerarOuRecusar(reply, carregado.relatorio, carregado.emissor);
    if (!pdf) return;

    return reply
      .type("application/pdf")
      .header("content-disposition", `attachment; filename="${nomeDoArquivo(tipo, carregado.relatorio.periodo)}"`)
      // O navegador so deixa o app, que roda em outra origem, ler o nome do arquivo com esta liberacao
      .header("access-control-expose-headers", "content-disposition")
      .send(pdf);
  });

  // O corpo traz so o destinatario e o filtro. O arquivo, o assunto e o texto saem daqui, para o
  // remetente do app nunca levar conteudo escrito pelo cliente
  app.post(
    "/families/:familyId/reports/:tipo/email",
    { config: { rateLimit: LIMITE_DE_ENVIO_POR_IP } },
    async (request, reply) => {
      const ctx = await requireAuth(request, reply);
      if (!ctx) return;
      const tipo = lerTipo(request, reply);
      if (!tipo) return;
      const parsed = envioSchema.safeParse(request.body);
      if (!parsed.success) {
        const emailInvalido = parsed.error.issues.some((issue) => issue.path[0] === "email");
        return reply.code(400).send({
          error: emailInvalido
            ? "Informe um endereço de e-mail válido"
            : mensagemDeValidacao(parsed.error, "Informe as datas inicial e final do período"),
        });
      }
      const { email, ...filtro } = parsed.data;

      const reserva = reservarEnvio(ctx.userId);
      if (!reserva.ok) return reply.code(429).send({ error: reserva.erro });

      let enviado = false;
      try {
        const carregado = await carregarRelatorio(request, reply, ctx, tipo, filtro);
        if (!carregado) return;
        const { relatorio, emissor } = carregado;
        const pdf = await gerarOuRecusar(reply, relatorio, emissor);
        if (!pdf) return;

        await sendReportEmail({
          to: email,
          titulo: relatorio.titulo,
          familia: relatorio.familia,
          autor: emissor,
          periodo: relatorio.periodo,
          total: relatorio.total,
          anexo: { nome: nomeDoArquivo(tipo, relatorio.periodo), conteudo: pdf },
        });
        enviado = true;
        request.log.info({ userId: ctx.userId, tipo, destino: mascararEmail(email) }, "relatorio enviado por e-mail");
        return reply.send({ ok: true });
      } catch (err) {
        if (!(err instanceof EmailDeliveryError)) throw err;
        // O Resend costuma repetir o endereco na mensagem de erro
        const motivo = err.message.replaceAll(email, mascararEmail(email));
        request.log.error({ userId: ctx.userId, tipo, motivo }, "falha ao enviar relatorio por e-mail");
        return reply.code(502).send({ error: "Não foi possível enviar o e-mail. Tente novamente em instantes." });
      } finally {
        if (!enviado) devolverEnvio(reserva.envio);
      }
    },
  );
}
