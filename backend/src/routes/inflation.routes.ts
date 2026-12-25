import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth } from "../lib/auth-context.js";
import { replyWithDbError } from "../lib/db-errors.js";
import { resumirInflacao, type LinhaDaInflacao } from "../lib/inflacao.js";

// As mesmas distancias que household_inflation aceita. Qualquer outra voltaria vazia do banco e
// pareceria falta de dados, entao e recusada aqui com uma mensagem clara
const querySchema = z.object({
  meses: z.enum(["3", "6", "12"]).default("6"),
});

export async function inflationRoutes(app: FastifyInstance) {
  app.get("/families/:familyId/inflation", async (request, reply) => {
    const ctx = await requireAuth(request, reply);
    if (!ctx) return;
    const { familyId } = request.params as { familyId: string };

    const parsed = querySchema.safeParse(request.query ?? {});
    if (!parsed.success) {
      return reply.code(400).send({ error: "Use 3, 6 ou 12 meses" });
    }
    const meses = Number(parsed.data.meses);

    const { data, error } = await ctx.supabase.rpc("household_inflation", {
      p_family_id: familyId,
      p_meses: meses,
    });
    if (error) return replyWithDbError(request, reply, error);

    return reply.send(resumirInflacao((data ?? []) as LinhaDaInflacao[], meses));
  });
}
