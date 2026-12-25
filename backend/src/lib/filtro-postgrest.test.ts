import { test } from "node:test";
import assert from "node:assert/strict";
import { emLotesParaFiltroIn, listaParaFiltroIn } from "./filtro-postgrest.js";

test("listaParaFiltroIn poe cada valor entre aspas e escapa aspas e barra invertida", () => {
  assert.equal(listaParaFiltroIn(["LEITE"]), '("LEITE")');
  assert.equal(listaParaFiltroIn(['MONITOR 24" (LED)', "ARROZ, FEIJAO"]), '("MONITOR 24\\" (LED)","ARROZ, FEIJAO")');
  assert.equal(listaParaFiltroIn(["CABO C\\D"]), '("CABO C\\\\D")');
  assert.equal(listaParaFiltroIn(['\\"']), '("\\\\\\"")');
});

test("emLotesParaFiltroIn sem valores nao gera lote", () => {
  assert.deepEqual(emLotesParaFiltroIn([]), []);
});

test("emLotesParaFiltroIn corta em 100 valores curtos", () => {
  const codigos = Array.from({ length: 250 }, (_, i) => String(i));
  const lotes = emLotesParaFiltroIn(codigos);
  assert.deepEqual(
    lotes.map((l) => l.length),
    [100, 100, 50],
  );
  assert.deepEqual(lotes.flat(), codigos);
});

test("emLotesParaFiltroIn corta pelo tamanho quando os valores sao longos", () => {
  const descricoes = Array.from({ length: 30 }, (_, i) => `PRODUTO ${i} ${"X".repeat(190)}`);
  const lotes = emLotesParaFiltroIn(descricoes);
  assert.ok(lotes.length > 1);
  assert.deepEqual(lotes.flat(), descricoes);
  for (const lote of lotes) {
    assert.ok(encodeURIComponent(listaParaFiltroIn(lote)).length <= 2000 + 10);
  }
});

test("emLotesParaFiltroIn deixa sozinho um valor maior que o limite", () => {
  const enorme = "A".repeat(3000);
  assert.deepEqual(emLotesParaFiltroIn([enorme, "B"]), [[enorme], ["B"]]);
});
