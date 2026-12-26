import assert from "node:assert/strict";
import { test } from "node:test";
import { erroDoPeriodo, periodoDoAtalho } from "./periods";

const mesAnterior = (ano: number, mes: number, dia: number) => periodoDoAtalho("mes_anterior", new Date(ano, mes - 1, dia));

test("em janeiro o mes anterior e dezembro do ano que passou", () => {
  assert.deepEqual(mesAnterior(2027, 1, 15), { de: "2026-12-01", ate: "2026-12-31" });
});

test("em marco o mes anterior e fevereiro, comum ou bissexto", () => {
  assert.deepEqual(mesAnterior(2026, 3, 10), { de: "2026-02-01", ate: "2026-02-28" });
  assert.deepEqual(mesAnterior(2028, 3, 10), { de: "2028-02-01", ate: "2028-02-29" });
});

test("no dia 31 o mes anterior mais curto nao transborda", () => {
  assert.deepEqual(mesAnterior(2026, 3, 31), { de: "2026-02-01", ate: "2026-02-28" });
  assert.deepEqual(mesAnterior(2026, 12, 31), { de: "2026-11-01", ate: "2026-11-30" });
});

test("a hora do dia nao muda o mes, nem perto da meia noite", () => {
  const esperado = { de: "2026-09-01", ate: "2026-09-30" };
  assert.deepEqual(periodoDoAtalho("mes_anterior", new Date(2026, 9, 1, 0, 0, 1)), esperado);
  assert.deepEqual(periodoDoAtalho("mes_anterior", new Date(2026, 9, 31, 23, 59, 59)), esperado);
});

test("este mes vai do dia 1 ate hoje", () => {
  assert.deepEqual(periodoDoAtalho("este_mes", new Date(2026, 11, 25)), { de: "2026-12-01", ate: "2026-12-25" });
  assert.deepEqual(periodoDoAtalho("este_mes", new Date(2026, 11, 1)), { de: "2026-12-01", ate: "2026-12-01" });
});

test("tres meses sao os tres completos anteriores, tambem na virada do ano", () => {
  assert.deepEqual(periodoDoAtalho("tres_meses", new Date(2026, 11, 31)), { de: "2026-09-01", ate: "2026-11-30" });
  assert.deepEqual(periodoDoAtalho("tres_meses", new Date(2027, 1, 5)), { de: "2026-11-01", ate: "2027-01-31" });
});

test("recusa data faltando, fora da faixa e final antes da inicial", () => {
  assert.equal(erroDoPeriodo("", "2026-01-01")?.campo, "de");
  assert.equal(erroDoPeriodo("2026-01-01", "")?.campo, "ate");
  // Valor que o campo entrega enquanto o ano ainda esta sendo digitado
  assert.equal(erroDoPeriodo("0202-01-01", "2026-01-01")?.campo, "de");
  assert.equal(erroDoPeriodo("2026-02-02", "2026-02-01")?.mensagem, "A data final deve ser igual ou depois da inicial.");
  assert.equal(erroDoPeriodo("2026-02-01", "2026-02-01"), null);
});

test("aceita ate cinco anos, com o mesmo corte da API", () => {
  assert.equal(erroDoPeriodo("2021-01-01", "2025-12-31"), null);
  assert.equal(erroDoPeriodo("2021-01-01", "2026-01-01")?.mensagem, "O período pode ter até 5 anos.");
  assert.equal(erroDoPeriodo("2024-02-29", "2029-02-27"), null);
  assert.equal(erroDoPeriodo("2024-02-29", "2029-02-28")?.campo, "ate");
});
