/**
 * Validacao e formato de resposta dos veiculos e das manutencoes.
 *
 * A permissao fica no RLS e a gravacao nas funcoes do banco. Aqui ficam as regras que nao dependem
 * de consulta.
 */
import { z } from "zod";
import { interpretarConteudoDaNota, notaDaManutencaoSchema } from "./leitura-da-nota.js";

/**
 * Dia de hoje no fuso mais adiantado do Brasil, o de Fernando de Noronha. A data vem do aparelho e o
 * servidor pode estar em UTC, entao este e o maior dia que alguem no pais pode chamar de hoje.
 */
export function hojeNoBrasil(agora = new Date()): string {
  // O locale en CA escreve a data como AAAA MM DD com hifens, o mesmo formato do banco
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Noronha" }).format(agora);
}

// ========== Veiculos

const ano = z.number().int().min(1900).max(2100);

export const veiculoSchema = z.object({
  brand: z.string().trim().min(1).max(60),
  model: z.string().trim().min(1).max(80),
  color: z.string().trim().min(1).max(40),
  modelYear: ano,
  purchaseYear: ano.refine((valor) => valor <= Number(hojeNoBrasil().slice(0, 4)), {
    message: "O ano de compra não pode passar do ano atual",
  }),
});

export const alterarVeiculoSchema = veiculoSchema
  .extend({ active: z.boolean() })
  .partial()
  .refine((campos) => Object.keys(campos).length > 0, { message: "Informe o que mudar no veículo" });

/** Colunas do veiculo. Campo ausente fica indefinido e nao entra no JSON enviado ao banco */
export function paraVeiculo(campos: z.infer<typeof alterarVeiculoSchema>) {
  return {
    brand: campos.brand,
    model: campos.model,
    color: campos.color,
    model_year: campos.modelYear,
    purchase_year: campos.purchaseYear,
    active: campos.active,
  };
}

// ========== Manutencoes

export const manutencaoSchema = z.object({
  vehicleId: z.string().uuid(),
  date: z
    .string()
    .date()
    .refine((data) => data <= hojeNoBrasil(), { message: "A data não pode ser futura" }),
  value: z.number().positive().max(1_000_000),
  services: z.array(z.string().trim().min(1).max(80)).min(1).max(30),
});

export const novaManutencaoSchema = manutencaoSchema.extend({
  // Gerado no aparelho. Repetir o envio com o mesmo id devolve a manutencao ja gravada
  id: z.string().uuid().optional(),
  nota: notaDaManutencaoSchema.nullable().optional(),
});

export const anoSchema = z.object({ year: z.coerce.number().int().min(1900).max(2100) });

/** Mensagem da primeira regra propria descumprida, ou a generica quando o formato e que esta errado */
export function mensagemDeValidacao(erro: z.ZodError, generica = "Dados inválidos"): string {
  const propria = erro.issues.find((issue) => issue.code === "custom");
  return propria?.message ?? generica;
}

/** Relacao de um para um, que o PostgREST pode devolver como objeto ou como lista */
type Embutido<T> = T | T[] | null;

export type LinhaDaManutencao<Nota> = {
  id: string;
  maintenance_date: string;
  value: number;
  created_by: string | null;
  vehicles: { id: string; brand: string; model: string; color: string; model_year: number; active: boolean };
  vehicle_maintenance_services: { position: number; maintenance_services: { name: string } }[];
  fiscal_notes: Embutido<Nota>;
};

/** Manutencao no formato da API, com os servicos na ordem em que a pessoa escreveu */
export function montarManutencao<Nota>(linha: LinhaDaManutencao<Nota>, nomes: Map<string, string>) {
  return {
    id: linha.id,
    maintenance_date: linha.maintenance_date,
    value: linha.value,
    created_by: linha.created_by,
    author_name: linha.created_by ? (nomes.get(linha.created_by) ?? null) : null,
    vehicle: linha.vehicles,
    services: [...linha.vehicle_maintenance_services]
      .sort((a, b) => a.position - b.position)
      .map((s) => s.maintenance_services.name),
    fiscal_note: (Array.isArray(linha.fiscal_notes) ? linha.fiscal_notes[0] : linha.fiscal_notes) ?? null,
  };
}

export type ManutencaoGravada = {
  vehicle_id: string;
  maintenance_date: string;
  value: number;
  vehicle_maintenance_services: { position: number; maintenance_services: { name: string } }[];
  fiscal_notes: Embutido<{ access_key: string | null; number: number | null }>;
};

/** Nomes sem acento, sem caixa e sem repeticao, como o banco compara os servicos */
function chavesDosServicos(nomes: string[]) {
  const chaves = nomes.map((nome) =>
    nome.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim(),
  );
  return [...new Set(chaves.filter(Boolean))].join("\n");
}

/**
 * Confere se o pedido repete a manutencao ja gravada com o mesmo id. Quando a resposta se perde, a
 * pessoa pode corrigir algo antes de tentar de novo, e tratar isso como repeticao perderia a correcao
 * em silencio.
 */
export function repeteManutencao(gravada: ManutencaoGravada, pedido: z.infer<typeof novaManutencaoSchema>): boolean {
  const nota = [gravada.fiscal_notes].flat()[0] ?? null;
  const lido = pedido.nota ? interpretarConteudoDaNota(pedido.nota.conteudo) : null;
  const mesmaNota = !lido
    ? !nota
    : "erro" in lido
      ? false
      : lido.tipo === "numero"
        ? Boolean(nota) && !nota?.access_key && nota?.number === lido.numero
        : nota?.access_key === lido.chave.chave;

  const servicos = [...gravada.vehicle_maintenance_services]
    .sort((a, b) => a.position - b.position)
    .map((s) => s.maintenance_services.name);

  return (
    mesmaNota &&
    gravada.vehicle_id === pedido.vehicleId.toLowerCase() &&
    gravada.maintenance_date === pedido.date &&
    // A coluna guarda duas casas decimais
    Math.round(gravada.value * 100) === Math.round(pedido.value * 100) &&
    chavesDosServicos(servicos) === chavesDosServicos(pedido.services)
  );
}

// ========== Nomes de servico

export type LinhaDoServico = {
  name: string;
  name_key: string;
  created_by: string | null;
  vehicle_maintenance_services: { count: number }[];
};

/**
 * Junta os nomes iguais cadastrados por pessoas diferentes, somando os usos, do mais usado para o
 * menos. O nome mostrado e o de quem pede, ou o mais usado quando a pessoa nao tem o dela.
 */
export function agruparServicos(linhas: LinhaDoServico[], userId: string) {
  const usosDe = (linha: LinhaDoServico) => linha.vehicle_maintenance_services[0]?.count ?? 0;
  const ordenadas = linhas
    .filter((linha) => usosDe(linha) > 0)
    .sort((a, b) => Number(b.created_by === userId) - Number(a.created_by === userId) || usosDe(b) - usosDe(a));

  const porChave = new Map<string, { name: string; name_key: string; uses: number }>();
  for (const linha of ordenadas) {
    const servico = porChave.get(linha.name_key) ?? { name: linha.name, name_key: linha.name_key, uses: 0 };
    servico.uses += usosDe(linha);
    porChave.set(linha.name_key, servico);
  }
  return [...porChave.values()].sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name, "pt-BR"));
}
