import { test } from "node:test";
import assert from "node:assert/strict";
import { adicionarItemSchema, corrigirDataSchema, corrigirItemSchema, paraCorrecaoDoItem, totalDaLinha } from "./correcoes.js";

test("totalDaLinha arredonda nos centavos como o round do Postgres", () => {
  assert.equal(totalDaLinha(3, 10), 30);
  assert.equal(totalDaLinha(0.81, 4.93), 3.99);
  assert.equal(totalDaLinha(1, 1.005), 1.01);
  assert.equal(totalDaLinha(0.1, 3), 0.3);
  assert.equal(totalDaLinha(0.39, 12.99), 5.07);
});

test("corrigirItemSchema exige quantidade positiva e limita nome e preco", () => {
  assert.ok(corrigirItemSchema.safeParse({ quantity: 2 }).success);
  assert.ok(corrigirItemSchema.safeParse({ quantity: 2, unitPrice: null, totalPrice: null }).success);
  assert.ok(!corrigirItemSchema.safeParse({ quantity: 0 }).success);
  assert.ok(!corrigirItemSchema.safeParse({}).success);
  assert.ok(!corrigirItemSchema.safeParse({ quantity: 100001 }).success);
  assert.ok(!corrigirItemSchema.safeParse({ quantity: 1, unitPrice: -1 }).success);
  assert.ok(!corrigirItemSchema.safeParse({ quantity: 1, totalPrice: 1_000_001 }).success);
  assert.ok(!corrigirItemSchema.safeParse({ quantity: 1, itemName: "   " }).success);
  assert.ok(!corrigirItemSchema.safeParse({ quantity: 1, itemName: "a".repeat(201) }).success);
});

test("corrigirItemSchema tira os espacos do nome", () => {
  const parsed = corrigirItemSchema.parse({ quantity: 1, itemName: "  Arroz  " });
  assert.equal(parsed.itemName, "Arroz");
});

test("adicionarItemSchema assume quantidade 1 e aceita grupo nulo", () => {
  const parsed = adicionarItemSchema.parse({ itemName: "Pão", groupId: null });
  assert.equal(parsed.quantity, 1);
  assert.ok(!adicionarItemSchema.safeParse({ stockItemId: "nao-e-uuid" }).success);
  assert.ok(!adicionarItemSchema.safeParse({ itemName: "Pão", quantity: -1 }).success);
});

test("adicionarItemSchema aceita o id gerado no aparelho so como uuid", () => {
  const id = "0b0d6f6a-5b7a-4c1e-9f3e-2a1b3c4d5e6f";
  assert.equal(adicionarItemSchema.parse({ id, itemName: "Pão" }).id, id);
  assert.ok(!adicionarItemSchema.safeParse({ id: "123", itemName: "Pão" }).success);
});

test("corrigirDataSchema aceita so data no formato do banco", () => {
  assert.ok(corrigirDataSchema.safeParse({ purchaseDate: "2026-12-01" }).success);
  assert.ok(!corrigirDataSchema.safeParse({ purchaseDate: "01/12/2026" }).success);
  assert.ok(!corrigirDataSchema.safeParse({ purchaseDate: "2026-02-30" }).success);
});

test("paraCorrecaoDoItem calcula o total quando o preco vem", () => {
  assert.deepEqual(paraCorrecaoDoItem("c", "i", { quantity: 3, unitPrice: 10 }), {
    p_purchase_id: "c",
    p_item_id: "i",
    p_item_name: null,
    p_quantity: 3,
    p_unit_price: 10,
    p_total_price: 30,
  });
});

test("paraCorrecaoDoItem respeita o total informado e deixa o banco recalcular sem preco", () => {
  assert.equal(paraCorrecaoDoItem("c", "i", { quantity: 3, unitPrice: 10, totalPrice: 28.5 }).p_total_price, 28.5);
  const semPreco = paraCorrecaoDoItem("c", "i", { quantity: 2, itemName: "Arroz" });
  assert.equal(semPreco.p_unit_price, null);
  assert.equal(semPreco.p_total_price, null);
  assert.equal(semPreco.p_item_name, "Arroz");
  assert.equal(paraCorrecaoDoItem("c", "i", { quantity: 2, unitPrice: null }).p_total_price, null);
});
