import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chaveDaDescricao,
  itemMaisParecido,
  palavrasDoProduto,
  sugerirVinculo,
  type ItemDoEstoque,
  type VinculoSalvo,
} from "./vinculos.js";

const CNPJ = "01157555002239";
const OUTRO_CNPJ = "12345678000199";

const ESTOQUE: ItemDoEstoque[] = [
  { id: "mistura", name: "Mistura para bolo", unit: "un" },
  { id: "leite", name: "Leite", unit: "un" },
  { id: "leite-integral", name: "Leite integral", unit: "un" },
  { id: "papel", name: "Papel higiênico", unit: "pct" },
];

function vinculo(campos: Partial<VinculoSalvo>): VinculoSalvo {
  return {
    issuer_cnpj: null,
    product_code: null,
    description_key: "PRODUTO",
    stock_item_id: "leite",
    factor: 1,
    ignored: false,
    ...campos,
  };
}

test("chaveDaDescricao tira acentos, sobe a caixa e junta espacos", () => {
  assert.equal(chaveDaDescricao("  Pão  de Açúcar\tFrancês "), "PAO DE ACUCAR FRANCES");
});

test("chaveDaDescricao corta em 200 sem deixar espaco no fim", () => {
  const descricao = `${"A".repeat(199)} ${"B".repeat(50)}`;
  const chave = chaveDaDescricao(descricao);
  assert.equal(chave, "A".repeat(199));
  assert.ok(chave.length <= 200);
});

test("palavrasDoProduto ignora palavras vazias e tamanhos", () => {
  assert.deepEqual(
    palavrasDoProduto("MISTURA PARA BOLO DONA BENTA 450G COCO"),
    new Set(["MISTURA", "BOLO", "DONA", "BENTA", "COCO"]),
  );

  const suco = palavrasDoProduto("SUCO NATURAL MAGUARY SELECA UV MAC 1,35L");
  assert.ok(suco.has("SUCO"));
  assert.ok(suco.has("MAGUARY"));
  assert.ok(!suco.has("1"));
  assert.ok(!suco.has("35L"));
});

test("itemMaisParecido acha o item pelo nome da despensa", () => {
  assert.equal(itemMaisParecido("MISTURA PARA BOLO DONA BENTA 450G COCO", ESTOQUE)?.id, "mistura");
});

test("itemMaisParecido prefere o nome mais especifico", () => {
  assert.equal(itemMaisParecido("LEITE INTEGRAL ITALAC 1L", ESTOQUE)?.id, "leite-integral");
});

test("itemMaisParecido recusa nome de duas palavras com so uma em comum", () => {
  const estoque = [{ id: "condensado", name: "Leite condensado", unit: "un" }];
  assert.equal(itemMaisParecido("LEITE INTEGRAL ITALAC 1L", estoque), null);
});

test("itemMaisParecido entende a abreviacao do cupom", () => {
  assert.equal(itemMaisParecido("PAPEL HIG SELECT FD LV24PG22un 30m", ESTOQUE)?.id, "papel");
});

test("itemMaisParecido nao sugere pela abreviacao sozinha", () => {
  const estoque = [
    { id: "macarrao", name: "Macarrão", unit: "pct" },
    { id: "ovomaltine", name: "Ovomaltine", unit: "un" },
    { id: "salsicha", name: "Salsicha", unit: "kg" },
  ];
  assert.equal(itemMaisParecido("SUCO NATURAL MAGUARY SELECA UV MAC 1,35L", estoque), null);
  assert.equal(itemMaisParecido("OVO BRANCO GRANDE", estoque), null);
  assert.equal(itemMaisParecido("BISC AGUA E SAL TRIUNFO 164g", estoque), null);
});

test("itemMaisParecido prefere palavra igual a abreviacao", () => {
  const estoque = [
    { id: "biscoito", name: "Biscoito de água e sal", unit: "un" },
    { id: "salsicha", name: "Salsicha", unit: "kg" },
  ];
  assert.equal(itemMaisParecido("BISC AGUA E SAL TRIUNFO 164g", estoque)?.id, "biscoito");
});

test("itemMaisParecido sem estoque ou sem palavras no nome devolve null", () => {
  assert.equal(itemMaisParecido("LEITE INTEGRAL", []), null);
  assert.equal(itemMaisParecido("LEITE 1L", [{ id: "litro", name: "1L", unit: "un" }]), null);
});

test("sugerirVinculo usa a loja e o codigo antes da descricao", () => {
  const item = { id: "i1", item_name: "LEITE INTEGRAL 1L", product_code: "123" };
  const vinculos = [
    vinculo({ description_key: "LEITE INTEGRAL 1L", stock_item_id: "leite" }),
    vinculo({ issuer_cnpj: CNPJ, product_code: "123", description_key: "OUTRA", stock_item_id: "leite-integral" }),
  ];
  assert.deepEqual(sugerirVinculo(item, CNPJ, vinculos, ESTOQUE), {
    origem: "vinculo",
    acao: "ligar",
    stockItemId: "leite-integral",
    factor: 1,
  });
});

test("sugerirVinculo nao casa o mesmo codigo de outra loja", () => {
  const item = { id: "i1", item_name: "PRODUTO SEM PAR", product_code: "123" };
  const vinculos = [vinculo({ issuer_cnpj: OUTRO_CNPJ, product_code: "123", description_key: "OUTRA" })];
  assert.equal(sugerirVinculo(item, CNPJ, vinculos, ESTOQUE), null);
});

test("sugerirVinculo pela descricao so quando todos apontam para o mesmo destino", () => {
  const item = { id: "i1", item_name: "Leite Integral 1L", product_code: null };
  const unico = [
    vinculo({ description_key: "LEITE INTEGRAL 1L", stock_item_id: "leite" }),
    vinculo({ issuer_cnpj: OUTRO_CNPJ, product_code: "9", description_key: "LEITE INTEGRAL 1L", stock_item_id: "leite" }),
  ];
  assert.deepEqual(sugerirVinculo(item, CNPJ, unico, ESTOQUE), {
    origem: "vinculo",
    acao: "ligar",
    stockItemId: "leite",
    factor: 1,
  });

  // Dois destinos para a mesma descricao cai na sugestao pelo nome
  const ambiguo = [...unico, vinculo({ issuer_cnpj: CNPJ, product_code: "7", description_key: "LEITE INTEGRAL 1L", stock_item_id: "papel" })];
  assert.deepEqual(sugerirVinculo(item, CNPJ, ambiguo, ESTOQUE), {
    origem: "nome",
    acao: "ligar",
    stockItemId: "leite-integral",
    factor: 1,
  });
});

test("sugerirVinculo repete o ignorar e converte o fator", () => {
  const pao = { id: "i1", item_name: "PAO FRANCES", product_code: null };
  const ignorado = [vinculo({ description_key: "PAO FRANCES", stock_item_id: null, ignored: true })];
  assert.deepEqual(sugerirVinculo(pao, CNPJ, ignorado, ESTOQUE), { origem: "vinculo", acao: "ignorar" });

  const carne = { id: "i2", item_name: "CARNE MOIDA KG", product_code: "55" };
  const comFator = [vinculo({ issuer_cnpj: CNPJ, product_code: "55", stock_item_id: "carne", factor: "0.5" })];
  assert.deepEqual(sugerirVinculo(carne, CNPJ, comFator, ESTOQUE), {
    origem: "vinculo",
    acao: "ligar",
    stockItemId: "carne",
    factor: 0.5,
  });
});

test("sugerirVinculo sem vinculo nem nome parecido devolve null", () => {
  const item = { id: "i1", item_name: "AROMAT LUXCAR GEL NEW FRESH 60g", product_code: "951127" };
  assert.equal(sugerirVinculo(item, CNPJ, [], ESTOQUE), null);
});
