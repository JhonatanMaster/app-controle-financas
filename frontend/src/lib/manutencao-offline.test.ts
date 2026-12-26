import assert from "node:assert/strict";
import { test } from "node:test";
import { anosNaFila, aplicarFilaManutencoes } from "./manutencao-offline";
import type { Operacao } from "./offline-db";
import type { Maintenance } from "./types";

const BASE = "/families/f1/maintenances";

const manutencao = (id: string, data: string): Maintenance => ({
  id,
  maintenance_date: data,
  value: 100,
  created_by: "u1",
  author_name: "Ana",
  vehicle: { id: "v1", brand: "Fiat", model: "Argo", color: "Prata", model_year: 2020, active: true },
  services: ["Troca de óleo"],
  fiscal_note: null,
});

const operacao = (campos: Pick<Operacao, "method" | "path"> & Partial<Operacao>): Operacao => ({
  familyId: "f1",
  purchaseId: null,
  body: undefined,
  criadoEm: "2026-10-12T12:00:00Z",
  ...campos,
});
const criar = (id: string, data: string) => operacao({ method: "POST", path: BASE, previa: manutencao(id, data) });
const excluir = (id: string) => operacao({ method: "DELETE", path: `${BASE}/${id}` });

const doServidor = [manutencao("a", "2026-10-20"), manutencao("b", "2026-03-01")];
const ids = (operacoes: Operacao[], ano = 2026) => aplicarFilaManutencoes(doServidor, operacoes, ano).map((m) => m.id);

test("a criada sem sinal entra marcada e na ordem da data", () => {
  const lista = aplicarFilaManutencoes(doServidor, [criar("n", "2026-10-12")], 2026);
  assert.deepEqual(lista.map((m) => [m.id, m.pendente ?? false]), [["a", false], ["n", true], ["b", false]]);
});

test("no mesmo dia a da fila vem antes, como o registro mais recente", () => {
  assert.deepEqual(ids([criar("n", "2026-10-20")]), ["n", "a", "b"]);
});

test("a exclusao tira a do servidor e tambem a que ainda esta na fila", () => {
  assert.deepEqual(ids([excluir("a")]), ["b"]);
  assert.deepEqual(ids([criar("n", "2026-10-12"), excluir("n")]), ["a", "b"]);
});

test("repetir a operacao ou ela ja estar no servidor nao duplica nem marca como pendente", () => {
  assert.deepEqual(ids([criar("n", "2026-10-12"), criar("n", "2026-10-12")]), ["a", "n", "b"]);
  const lista = aplicarFilaManutencoes(doServidor, [criar("a", "2026-10-20")], 2026);
  assert.deepEqual(lista.map((m) => [m.id, m.pendente ?? false]), [["a", false], ["b", false]]);
});

test("cada ano mostra so as proprias", () => {
  const fila = [criar("n", "2025-12-31")];
  assert.deepEqual(ids(fila), ["a", "b"]);
  assert.deepEqual(aplicarFilaManutencoes([], fila, 2025).map((m) => m.id), ["n"]);
  assert.deepEqual(anosNaFila([...fila, excluir("a")]), [2025]);
});

test("nao altera a lista recebida", () => {
  aplicarFilaManutencoes(doServidor, [criar("n", "2026-12-01"), excluir("a")], 2026);
  assert.deepEqual(doServidor.map((m) => m.id), ["a", "b"]);
});
