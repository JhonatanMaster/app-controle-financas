import { test } from "node:test";
import assert from "node:assert/strict";
import type { LeituraDaNota } from "./leitura-da-nota.js";
import { decodificarChave } from "./nfce.js";
import { PreviasDeNota, VALIDADE_DA_PREVIA_MS } from "./previas-de-nota.js";

const CHAVE = "35261101157555002239651100000796451632356135";
const dono = { userId: "u1", familyId: "f1", chave: CHAVE };

function leitura(html = "x"): LeituraDaNota {
  const chave = decodificarChave(CHAVE);
  assert.ok(chave);
  return { chave, nota: null, html, urlDaConsulta: null };
}

test("a previa vale por 15 minutos e a vencida e varrida", () => {
  const previas = new PreviasDeNota();
  const guardada = leitura();
  previas.guardar(dono, guardada, 0);
  assert.equal(previas.buscar(dono, VALIDADE_DA_PREVIA_MS - 1), guardada);
  assert.equal(previas.buscar(dono, VALIDADE_DA_PREVIA_MS), null);
  previas.limparVencidas(VALIDADE_DA_PREVIA_MS);
  assert.equal(previas.quantidade, 0);
});

test("a previa nao serve a outra pessoa, familia ou nota", () => {
  const previas = new PreviasDeNota();
  previas.guardar(dono, leitura(), 0);
  assert.equal(previas.buscar({ ...dono, userId: "u2" }, 1), null);
  assert.equal(previas.buscar({ ...dono, familyId: "f2" }, 1), null);
  assert.equal(previas.buscar({ ...dono, chave: "outra" }, 1), null);
  previas.descartar({ ...dono, userId: "u2" });
  assert.ok(previas.buscar(dono, 1));
  previas.descartar(dono);
  assert.equal(previas.buscar(dono, 1), null);
});

test("o teto em numero tira a mais antiga, e ler de novo renova a posicao", () => {
  const previas = new PreviasDeNota(2);
  const de = (userId: string) => ({ ...dono, userId });
  previas.guardar(de("a"), leitura(), 0);
  previas.guardar(de("b"), leitura(), 0);
  previas.guardar(de("a"), leitura(), 0);
  previas.guardar(de("c"), leitura(), 0);
  assert.equal(previas.quantidade, 2);
  assert.equal(previas.buscar(de("b"), 1), null);
  assert.ok(previas.buscar(de("a"), 1));
  assert.ok(previas.buscar(de("c"), 1));
});

test("o teto em tamanho conta a pagina guardada", () => {
  const previas = new PreviasDeNota(10, 10);
  const de = (userId: string) => ({ ...dono, userId });
  previas.guardar(de("a"), leitura("x".repeat(6)), 0);
  previas.guardar(de("b"), leitura("x".repeat(6)), 0);
  assert.equal(previas.buscar(de("a"), 1), null);
  assert.ok(previas.buscar(de("b"), 1));

  // Trocar a mesma previa nao soma o tamanho duas vezes, e uma pagina maior que o teto nao entra
  previas.guardar(de("b"), leitura("x".repeat(6)), 0);
  previas.guardar(de("c"), leitura("x".repeat(4)), 0);
  previas.guardar(de("d"), leitura("x".repeat(11)), 0);
  assert.equal(previas.quantidade, 2);
  assert.equal(previas.buscar(de("d"), 1), null);
});
