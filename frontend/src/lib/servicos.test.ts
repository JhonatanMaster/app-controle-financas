import assert from "node:assert/strict";
import { test } from "node:test";
import { chaveDoServico, ehServicoNovo, juntarServicos, sugerirServicos } from "./servicos";

const conhecidos = ["Troca de óleo", "Filtro de ar", "Alinhamento", "Filtro de óleo", "Freios", "Óleo do câmbio", "Balanceamento"].map(
  (name, i) => ({ name, name_key: chaveDoServico(name), uses: 10 - i }),
);

test("a chave ignora acento, maiusculas e espacos sobrando", () => {
  assert.equal(chaveDoServico("  Troca  de ÓLEO "), "troca de oleo");
  assert.equal(chaveDoServico("Injeção"), "injecao");
});

test("campo vazio sugere os cinco mais usados que ainda nao foram escolhidos", () => {
  assert.deepEqual(sugerirServicos(conhecidos, "", []), ["Troca de óleo", "Filtro de ar", "Alinhamento", "Filtro de óleo", "Freios"]);
  assert.deepEqual(sugerirServicos(conhecidos, "", ["TROCA DE OLEO"])[0], "Filtro de ar");
});

test("quem comeca com o texto vem antes de quem so contem", () => {
  assert.deepEqual(sugerirServicos(conhecidos, "OLEO", []), ["Óleo do câmbio", "Troca de óleo", "Filtro de óleo"]);
  assert.deepEqual(sugerirServicos(conhecidos, "xyz", []), []);
});

test("so oferece adicionar o que nao existe", () => {
  assert.equal(ehServicoNovo(conhecidos, "oleo", []), true);
  assert.equal(ehServicoNovo(conhecidos, "troca de oleo", []), false);
  assert.equal(ehServicoNovo(conhecidos, "lavagem", ["Lavagem"]), false);
  assert.equal(ehServicoNovo(conhecidos, "   ", []), false);
});

test("junta varios de uma vez, usa o nome conhecido e avisa do repetido", () => {
  assert.deepEqual(juntarServicos([], ["troca de oleo", " ", "Lavagem  a seco"], conhecidos), {
    servicos: ["Troca de óleo", "Lavagem a seco"],
    repetido: false,
  });
  assert.deepEqual(juntarServicos(["Freios"], ["FREIOS", "Pastilha"], conhecidos), { servicos: ["Freios", "Pastilha"], repetido: true });
  assert.equal(juntarServicos([], ["a".repeat(100)], []).servicos[0].length, 80);
});
