import assert from "node:assert/strict";
import { test } from "node:test";
import {
  agruparPorDia,
  anosDoCalendario,
  buscaDaPosicao,
  casasDoMes,
  diasNoMes,
  doMes,
  lerPosicao,
  mesVizinho,
  moverDia,
  rotuloDoDia,
} from "./calendario";

const manutencao = (maintenance_date: string, value = 100) => ({ maintenance_date, value });

test("fevereiro tem 29 dias so no ano bissexto", () => {
  assert.equal(diasNoMes(2024, 2), 29);
  assert.equal(diasNoMes(2026, 2), 28);
  assert.equal(diasNoMes(2000, 2), 29);
  assert.equal(diasNoMes(1900, 2), 28);
  assert.equal(casasDoMes(2024, 2).filter((dia) => dia !== null).length, 29);
});

test("o dia 1 cai na coluna certa com a semana comecando no domingo", () => {
  // 1 de fevereiro de 2026 foi domingo, 1 de outubro de 2026 quinta e 1 de agosto de 2026 sabado
  assert.equal(casasDoMes(2026, 2).indexOf(1), 0);
  assert.equal(casasDoMes(2026, 10).indexOf(1), 4);
  assert.equal(casasDoMes(2026, 8).indexOf(1), 6);
});

test("todo mes ocupa seis linhas", () => {
  for (let ano = 2020; ano <= 2030; ano++) {
    for (let mes = 1; mes <= 12; mes++) {
      const casas = casasDoMes(ano, mes);
      assert.equal(casas.length, 42);
      assert.equal(casas.filter((dia) => dia !== null).at(-1), diasNoMes(ano, mes));
    }
  }
});

test("os anos vao do mais antigo com registro ate o atual, com quatro anteriores no minimo", () => {
  assert.deepEqual(anosDoCalendario(2026, [null]), [2022, 2023, 2024, 2025, 2026]);
  assert.deepEqual(anosDoCalendario(2026, [2025, 2024]), [2022, 2023, 2024, 2025, 2026]);
  assert.deepEqual(anosDoCalendario(2026, [null, 2019, 2021])[0], 2019);
});

test("agrupa por dia e separa o mes", () => {
  const lista = [manutencao("2026-10-12"), manutencao("2026-10-12"), manutencao("2026-10-02"), manutencao("2026-01-12")];
  const dias = agruparPorDia(lista);
  assert.equal(dias.size, 3);
  assert.equal(dias.get("2026-10-12")?.length, 2);
  assert.equal(doMes(lista, 2026, 10).length, 3);
  assert.equal(doMes(lista, 2026, 1).length, 1);
});

test("vira o ano para os dois lados", () => {
  assert.deepEqual(mesVizinho(2026, 1, -1), { ano: 2025, mes: 12 });
  assert.deepEqual(mesVizinho(2025, 12, 1), { ano: 2026, mes: 1 });
  const limites = { primeiro: "2020-01-01", hoje: "2026-12-25" };
  assert.equal(moverDia("2025-12-31", "ArrowRight", limites), "2026-01-01");
  assert.equal(moverDia("2026-01-03", "ArrowUp", limites), "2025-12-27");
  assert.equal(moverDia("2026-01-15", "PageUp", limites), "2025-12-15");
});

test("as teclas andam na semana e no mes sem sair dos limites", () => {
  const limites = { primeiro: "2026-01-01", hoje: "2026-10-14" };
  assert.equal(moverDia("2026-10-14", "Home", limites), "2026-10-11");
  assert.equal(moverDia("2026-10-07", "End", limites), "2026-10-10");
  assert.equal(moverDia("2026-10-14", "End", limites), "2026-10-14");
  assert.equal(moverDia("2026-10-10", "ArrowDown", limites), "2026-10-14");
  assert.equal(moverDia("2026-01-03", "ArrowUp", limites), "2026-01-01");
  assert.equal(moverDia("2026-03-31", "PageUp", limites), "2026-02-28");
  assert.equal(moverDia("2026-10-10", "a", limites), null);
});

test("o endereco guarda a posicao e recusa o futuro e o que nao existe", () => {
  const hoje = "2026-10-14";
  const ler = (busca: string) => lerPosicao(new URLSearchParams(busca), hoje);
  assert.deepEqual(ler(""), { ano: 2026, mes: null, dia: null });
  assert.deepEqual(ler("ano=2024&mes=2&dia=29"), { ano: 2024, mes: 2, dia: 29 });
  assert.deepEqual(ler("ano=2025&mes=2&dia=29"), { ano: 2025, mes: 2, dia: null });
  assert.deepEqual(ler("ano=2026&mes=11"), { ano: 2026, mes: null, dia: null });
  assert.deepEqual(ler("ano=2026&mes=10&dia=15"), { ano: 2026, mes: 10, dia: null });
  assert.deepEqual(ler("ano=2030&mes=x"), { ano: 2026, mes: null, dia: null });
  assert.deepEqual(ler(buscaDaPosicao({ ano: 2023, mes: 5, dia: 9 })), { ano: 2023, mes: 5, dia: 9 });
});

test("o rotulo do dia diz o que o ponto mostra", () => {
  // O Intl separa o simbolo do valor com espaco que nao quebra
  const rotulo = rotuloDoDia("2026-10-12", [manutencao("2026-10-12", 500), manutencao("2026-10-12", 30)]).replace(/\s/g, " ");
  assert.equal(rotulo, "12 de outubro de 2026, 2 manutenções, R$ 530,00");
  assert.equal(rotuloDoDia("2026-10-01", []), "1 de outubro de 2026, nenhuma manutenção");
});
