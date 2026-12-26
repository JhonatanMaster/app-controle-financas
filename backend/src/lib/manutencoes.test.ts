import { test } from "node:test";
import assert from "node:assert/strict";
import {
  agruparServicos,
  alterarVeiculoSchema,
  anoSchema,
  hojeNoBrasil,
  mensagemDeValidacao,
  montarManutencao,
  novaManutencaoSchema,
  paraVeiculo,
  repeteManutencao,
  veiculoSchema,
} from "./manutencoes.js";

const veiculo = { brand: "Fiat", model: "Argo", color: "Prata", modelYear: 2021, purchaseYear: 2020 };
const manutencao = {
  vehicleId: "f1000000-0000-4000-8000-000000000001",
  date: "2026-06-05",
  value: 350.5,
  services: ["Troca de óleo"],
};

/** Dia no formato do banco, contado a partir de hoje no Brasil */
function diaDaqui(dias: number) {
  const dia = new Date(`${hojeNoBrasil()}T12:00:00Z`);
  dia.setUTCDate(dia.getUTCDate() + dias);
  return dia.toISOString().slice(0, 10);
}

test("hojeNoBrasil usa o fuso mais adiantado do pais, e nao o do servidor", () => {
  assert.equal(hojeNoBrasil(new Date("2026-06-10T01:59:00Z")), "2026-06-09");
  assert.equal(hojeNoBrasil(new Date("2026-06-10T02:00:00Z")), "2026-06-10");
  // Nove da noite em Brasilia, quando o UTC ja virou o dia
  assert.equal(hojeNoBrasil(new Date("2026-06-10T00:30:00Z")), "2026-06-09");
});

test("manutencao aceita hoje e recusa data futura", () => {
  assert.equal(novaManutencaoSchema.safeParse({ ...manutencao, date: diaDaqui(0) }).success, true);
  const futura = novaManutencaoSchema.safeParse({ ...manutencao, date: diaDaqui(1) });
  assert.ok(futura.error);
  assert.equal(mensagemDeValidacao(futura.error), "A data não pode ser futura");
  assert.equal(novaManutencaoSchema.safeParse({ ...manutencao, date: "2026-02-30" }).success, false);
});

test("manutencao limita valor e servicos", () => {
  const passa = (campos: object) => novaManutencaoSchema.safeParse({ ...manutencao, ...campos }).success;
  assert.equal(passa({ value: 1_000_000 }), true);
  assert.equal(passa({ value: 1_000_001 }), false);
  assert.equal(passa({ value: 0 }), false);
  assert.equal(passa({ services: [] }), false);
  assert.equal(passa({ services: ["  "] }), false);
  assert.equal(passa({ services: ["x".repeat(80)] }), true);
  assert.equal(passa({ services: ["x".repeat(81)] }), false);
  assert.equal(passa({ services: Array(30).fill("x") }), true);
  assert.equal(passa({ services: Array(31).fill("x") }), false);
  assert.equal(passa({ nota: null }), true);
  assert.equal(passa({ nota: { conteudo: "77" } }), true);
});

test("veiculo recusa ano de compra futuro, e a alteracao aceita so o que mudou", () => {
  assert.equal(veiculoSchema.safeParse(veiculo).success, true);
  const proximoAno = Number(hojeNoBrasil().slice(0, 4)) + 1;
  const futuro = veiculoSchema.safeParse({ ...veiculo, purchaseYear: proximoAno });
  assert.ok(futuro.error);
  assert.equal(mensagemDeValidacao(futuro.error), "O ano de compra não pode passar do ano atual");

  const arquivar = alterarVeiculoSchema.parse({ active: false });
  assert.deepEqual(JSON.parse(JSON.stringify(paraVeiculo(arquivar))), { active: false });
  assert.equal(alterarVeiculoSchema.safeParse({}).success, false);
});

test("anoSchema le o ano da query", () => {
  assert.deepEqual(anoSchema.parse({ year: "2026" }), { year: 2026 });
  assert.equal(anoSchema.safeParse({}).success, false);
  assert.equal(anoSchema.safeParse({ year: "26" }).success, false);
});

test("montarManutencao ordena os servicos e aceita a nota como objeto, lista ou ausente", () => {
  const linha = {
    id: "m1",
    maintenance_date: "2026-06-05",
    value: 10,
    created_by: "u1",
    vehicles: { id: "v1", brand: "Fiat", model: "Argo", color: "Prata", model_year: 2021, active: true },
    vehicle_maintenance_services: [
      { position: 2, maintenance_services: { name: "Filtro" } },
      { position: 1, maintenance_services: { name: "Óleo" } },
    ],
  };
  const nomes = new Map([["u1", "Ana"]]);
  const montada = montarManutencao({ ...linha, fiscal_notes: { id: "n1" } }, nomes);
  assert.deepEqual(montada.services, ["Óleo", "Filtro"]);
  assert.equal(montada.author_name, "Ana");
  assert.deepEqual(montada.fiscal_note, { id: "n1" });
  assert.deepEqual(montarManutencao({ ...linha, fiscal_notes: [{ id: "n1" }] }, nomes).fiscal_note, { id: "n1" });
  assert.equal(montarManutencao({ ...linha, fiscal_notes: [] }, nomes).fiscal_note, null);
  assert.equal(montarManutencao({ ...linha, created_by: null, fiscal_notes: null }, nomes).author_name, null);
});

test("agruparServicos soma usos da mesma chave e prefere o nome de quem pede", () => {
  const linha = (name: string, name_key: string, created_by: string, count: number) => ({
    name,
    name_key,
    created_by,
    vehicle_maintenance_services: [{ count }],
  });
  const servicos = agruparServicos(
    [
      linha("TROCA DE OLEO", "troca de oleo", "u2", 5),
      linha("Troca de óleo", "troca de oleo", "u1", 1),
      linha("Pneu", "pneu", "u2", 7),
      linha("Digitado errado", "digitado errado", "u1", 0),
    ],
    "u1",
  );
  assert.deepEqual(servicos, [
    { name: "Pneu", name_key: "pneu", uses: 7 },
    { name: "Troca de óleo", name_key: "troca de oleo", uses: 6 },
  ]);
});

test("repeteManutencao separa a nova tentativa igual da corrigida", () => {
  const chave = "35260612345678000195650010000012341000012349";
  const pedido = (campos = {}) => novaManutencaoSchema.parse({ ...manutencao, services: ["Troca de óleo", "Filtro"], ...campos });
  const gravada = {
    vehicle_id: manutencao.vehicleId,
    maintenance_date: manutencao.date,
    value: manutencao.value,
    vehicle_maintenance_services: [
      { position: 2, maintenance_services: { name: "filtro" } },
      { position: 1, maintenance_services: { name: "Troca de Oleo" } },
    ],
    fiscal_notes: null,
  };
  assert.equal(repeteManutencao(gravada, pedido()), true);
  assert.equal(repeteManutencao(gravada, pedido({ services: ["troca  de óleo", "Filtro", "FILTRO"] })), true);
  assert.equal(repeteManutencao(gravada, pedido({ value: 350.51 })), false);
  assert.equal(repeteManutencao(gravada, pedido({ date: "2026-06-04" })), false);
  assert.equal(repeteManutencao(gravada, pedido({ services: ["Troca de óleo"] })), false);
  assert.equal(repeteManutencao(gravada, pedido({ vehicleId: "f1000000-0000-4000-8000-000000000002" })), false);

  const comNumero = { ...gravada, fiscal_notes: [{ access_key: null, number: 77 }] };
  assert.equal(repeteManutencao(comNumero, pedido({ nota: { conteudo: "77" } })), true);
  assert.equal(repeteManutencao(comNumero, pedido({ nota: { conteudo: "78" } })), false);
  assert.equal(repeteManutencao(comNumero, pedido()), false, "a pessoa tirou a nota antes de tentar de novo");
  assert.equal(repeteManutencao(gravada, pedido({ nota: { conteudo: "77" } })), false);
  assert.equal(repeteManutencao({ ...gravada, fiscal_notes: { access_key: chave, number: 77 } }, pedido({ nota: { conteudo: "77" } })), false);
});
