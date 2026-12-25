import { test } from "node:test";
import assert from "node:assert/strict";
import { MINIMO_DE_PRODUTOS, resumirInflacao, type LinhaDaInflacao } from "./inflacao.js";

function linha(nome: string, antes: number | string, agora: number | string, quantidade: number | string): LinhaDaInflacao {
  return {
    stock_item_id: nome.toLowerCase(),
    name: nome,
    unit: "un",
    preco_antes: antes,
    preco_agora: agora,
    quantidade_agora: quantidade,
    loja_antes: "Mercado A",
    loja_agora: "Mercado B",
    data_antes: "2026-05-10",
    data_agora: "2026-11-20",
  };
}

test("resumirInflacao soma a cesta pelas quantidades recentes e ordena pela diferenca", () => {
  const resumo = resumirInflacao(
    [linha("Oleo", 10, 9, 1), linha("Arroz", 20, 25, 2), linha("Feijao", 8, 8, 1)],
    6,
  );

  assert.equal(resumo.meses, 6);
  assert.equal(resumo.suficiente, true);
  assert.equal(resumo.produtos, 3);
  assert.equal(resumo.minimo, MINIMO_DE_PRODUTOS);
  assert.deepEqual(resumo.total, { antes: 58, agora: 67, diferenca: 9, percentual: 0.1552 });
  assert.deepEqual(
    resumo.itens.map((item) => [item.nome, item.diferenca, item.percentual]),
    [
      ["Arroz", 10, 0.25],
      ["Feijao", 0, 0],
      ["Oleo", -1, -0.1],
    ],
  );
});

test("resumirInflacao aceita colunas numeric em texto e arredonda os reais em 2 casas", () => {
  const resumo = resumirInflacao(
    [linha("Arroz", "20.666666666666666667", "25.0000", "2"), linha("Feijao", "8", "8", "1"), linha("Oleo", "10", "9", "1")],
    3,
  );

  const arroz = resumo.itens[0];
  assert.equal(arroz.nome, "Arroz");
  assert.equal(arroz.precoAntes, 20.67);
  assert.equal(arroz.precoAgora, 25);
  assert.equal(arroz.quantidade, 2);
  assert.equal(arroz.diferenca, 8.67);
  assert.equal(arroz.percentual, 0.2097);
  assert.deepEqual(resumo.total, { antes: 59.33, agora: 67, diferenca: 7.67, percentual: 0.1292 });
});

test("resumirInflacao com menos de 3 produtos nao e suficiente e fica sem total", () => {
  const resumo = resumirInflacao([linha("Arroz", 20, 25, 2), linha("Feijao", 8, 8, 1)], 12);

  assert.equal(resumo.suficiente, false);
  assert.equal(resumo.produtos, 2);
  assert.equal(resumo.total, null);
  assert.equal(resumo.itens.length, 2);
});

test("resumirInflacao sem nenhum produto", () => {
  const resumo = resumirInflacao([], 6);

  assert.equal(resumo.suficiente, false);
  assert.equal(resumo.produtos, 0);
  assert.equal(resumo.total, null);
  assert.deepEqual(resumo.itens, []);
});
