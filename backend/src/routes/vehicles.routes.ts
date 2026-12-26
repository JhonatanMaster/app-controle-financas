import type { FastifyInstance } from "fastify";
import { requireAuth } from "../lib/auth-context.js";
import { replyWithDbError } from "../lib/db-errors.js";
import { alterarVeiculoSchema, mensagemDeValidacao, paraVeiculo, veiculoSchema } from "../lib/manutencoes.js";
import { carregarMembros } from "../lib/membros.js";

const COLUNAS = "id, brand, model, color, model_year, purchase_year, active, created_by";

const ERROS_DO_VEICULO = {
  "23514": "O ano de compra pode ser no máximo um ano antes do ano do modelo",
  PGRST116: "Veículo não encontrado entre os que você cadastrou",
};

export async function vehiclesRoutes(app: FastifyInstance) {
  // Devolve os veiculos visiveis para quem pediu, com o contexto que a aba precisa. O RLS ja separa o
  // que cada um ve
  app.get("/families/:familyId/vehicles", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId } = request.params as { familyId: string };

    const [familia, membros, veiculos, maisAntiga] = await Promise.all([
      ctx.supabase.from("families").select("manutencoes_compartilhadas").eq("id", familyId).single(),
      carregarMembros(ctx.supabase, familyId, ctx.userId),
      ctx.supabase
        .from("vehicles")
        .select(`${COLUNAS}, vehicle_maintenances(count)`)
        .eq("family_id", familyId)
        .order("active", { ascending: false })
        .order("created_at", { ascending: true }),
      ctx.supabase
        .from("vehicle_maintenances")
        .select("maintenance_date")
        .eq("family_id", familyId)
        .order("maintenance_date", { ascending: true })
        .limit(1)
        .maybeSingle(),
    ]);
    if (familia.error) return replyWithDbError(request, reply, familia.error);
    if (membros.error) return replyWithDbError(request, reply, membros.error);
    if (veiculos.error) return replyWithDbError(request, reply, veiculos.error);
    if (maisAntiga.error) return replyWithDbError(request, reply, maisAntiga.error);

    const { isTitular, userName, nomes } = membros.data;
    return reply.send({
      shared: familia.data.manutencoes_compartilhadas,
      isTitular,
      userId: ctx.userId,
      userName,
      oldestMaintenanceYear: maisAntiga.data ? Number(maisAntiga.data.maintenance_date.slice(0, 4)) : null,
      vehicles: veiculos.data.map(({ vehicle_maintenances: manutencoes, ...veiculo }) => ({
        ...veiculo,
        author_name: nomes.get(veiculo.created_by) ?? null,
        has_maintenances: (manutencoes[0]?.count ?? 0) > 0,
      })),
    });
  });

  app.post("/families/:familyId/vehicles", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId } = request.params as { familyId: string };

    const parsed = veiculoSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: mensagemDeValidacao(parsed.error), details: parsed.error.flatten() });
    }

    const { data, error } = await ctx.supabase
      .from("vehicles")
      .insert({ ...paraVeiculo(parsed.data), family_id: familyId, created_by: ctx.userId })
      .select(COLUNAS)
      .single();
    if (error) return replyWithDbError(request, reply, error, ERROS_DO_VEICULO);
    return reply.code(201).send({ vehicle: data });
  });

  // O RLS so libera o proprio veiculo, entao mexer no de outra pessoa cai no 404
  app.patch("/families/:familyId/vehicles/:vehicleId", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId, vehicleId } = request.params as { familyId: string; vehicleId: string };

    const parsed = alterarVeiculoSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: mensagemDeValidacao(parsed.error), details: parsed.error.flatten() });
    }

    const { data, error } = await ctx.supabase
      .from("vehicles")
      .update(paraVeiculo(parsed.data))
      .eq("id", vehicleId)
      .eq("family_id", familyId)
      .select(COLUNAS)
      .single();
    if (error) return replyWithDbError(request, reply, error, ERROS_DO_VEICULO);
    return reply.send({ vehicle: data });
  });

  app.delete("/families/:familyId/vehicles/:vehicleId", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId, vehicleId } = request.params as { familyId: string; vehicleId: string };

    const { error } = await ctx.supabase
      .from("vehicles")
      .delete()
      .eq("id", vehicleId)
      .eq("family_id", familyId)
      .select("id")
      .single();
    if (error?.code === "23503") {
      return reply.code(409).send({
        error: "Este veículo tem manutenções registradas e não pode ser excluído. Arquive o veículo para manter o histórico",
      });
    }
    if (error) return replyWithDbError(request, reply, error, ERROS_DO_VEICULO);
    return reply.send({ ok: true });
  });
}
