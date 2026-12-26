import { test } from "node:test";
import assert from "node:assert/strict";
import {
  descreverDocumento,
  emissaoBr,
  envioSchema,
  filtroSchema,
  nomeDoArquivo,
  participacoes,
  prepararRelatorio,
  type DadosDaManutencao,
  type DadosDoCustoTotal,
} from "./relatorios.js";

const PERIODO = { de: "2026-11-01", ate: "2026-11-30" };

const CUSTO: DadosDoCustoTotal = {
  total: 2940,
  categorias: [
    { categoria: "compras", quantidade: 12, valor: 1980 },
    { categoria: "combustivel", quantidade: 4, valor: 580 },
    { categoria: "manutencao", quantidade: 1, valor: 380 },
  ],
  meses: [{ mes: "2026-11", compras: 1980, combustivel: 580, manutencao: 380, total: 2940 }],
  lancamentos: [{ data: "2026-11-03", categoria: "compras", descricao: "Padaria", valor: 1980 }],
  comprasSemValor: 0,
  combustivelIndividual: false,
  manutencaoIndividual: false,
};

const MANUTENCAO: DadosDaManutencao = {
  total: 380,
  quantidade: 1,
  veiculo: null,
  veiculos: [{ id: "v1", nome: "Fiat Argo 2020", cor: "Prata", quantidade: 1, valor: 380 }],
  manutencoes: [
    {
      id: "m1",
      data: "2026-11-12",
      veiculo: "Fiat Argo 2020",
      servicos: ["Troca de óleo", "Filtro de óleo"],
      nota: { numero: 1234, emitente: "Oficina" },
      valor: 380,
    },
  ],
  itens: [
    {
      manutencaoId: "m1",
      data: "2026-11-12",
      veiculo: "Fiat Argo 2020",
      nome: "OLEO 5W30",
      quantidade: 4.5,
      unidade: "L",
      valorUnitario: 50,
      valorTotal: null,
    },
  ],
  individual: true,
};

test("participacoes fecham 100,0 e aceitam total zero", () => {
  assert.deepEqual(participacoes([1, 1, 1]), [33.4, 33.3, 33.3]);
  const soma = participacoes([1980, 580, 380]).reduce((a, b) => a + b, 0);
  assert.equal(Math.round(soma * 10), 1000);
  assert.deepEqual(participacoes([0, 0]), [0, 0]);
  assert.deepEqual(participacoes([]), []);
});

test("filtroSchema aceita um dia so e recusa periodo invertido ou de cinco anos completos", () => {
  const vale = (from: string, to: string) => filtroSchema.safeParse({ from, to }).success;
  assert.equal(vale("2026-11-30", "2026-11-30"), true);
  assert.equal(vale("2026-12-01", "2026-11-30"), false);
  assert.equal(vale("2021-01-01", "2025-12-31"), true);
  assert.equal(vale("2021-01-01", "2026-01-01"), false);
  // Cinco anos depois de 29 de fevereiro o Postgres para em 28 de fevereiro
  assert.equal(vale("2024-02-29", "2029-02-27"), true);
  assert.equal(vale("2024-02-29", "2029-02-28"), false);
  assert.equal(vale("2026-02-30", "2026-03-01"), false);
});

test("envioSchema exige um unico endereco valido", () => {
  const vale = (email: string) => envioSchema.safeParse({ email, from: PERIODO.de, to: PERIODO.ate }).success;
  assert.equal(vale(" maria@exemplo.com "), true);
  assert.equal(vale("maria"), false);
  assert.equal(vale("a@exemplo.com,b@exemplo.com"), false);
  assert.equal(vale("a@exemplo.com\r\nBcc: b@exemplo.com"), false);
  assert.equal(vale(`${"a".repeat(250)}@exemplo.com`), false);
});

test("custo total mostra evolucao mensal so com mais de um mes", () => {
  const titulos = (dados: DadosDoCustoTotal) =>
    descreverDocumento(prepararRelatorio({ tipo: "total", dados }, "Silva", PERIODO)).quadros.map((q) => q.titulo);
  assert.deepEqual(titulos(CUSTO), ["1. Composição do custo", "2. Lançamentos"]);
  const doisMeses = { ...CUSTO, meses: [...CUSTO.meses, { ...CUSTO.meses[0], mes: "2026-12" }] };
  assert.deepEqual(titulos(doisMeses), ["1. Composição do custo", "2. Evolução mensal", "3. Lançamentos"]);
});

test("avisos contam as compras sem valor e dizem o que esta no modo individual", () => {
  const avisos = (extra: Partial<DadosDoCustoTotal>) =>
    prepararRelatorio({ tipo: "total", dados: { ...CUSTO, ...extra } }, "Silva", PERIODO).avisos;
  assert.deepEqual(avisos({}), []);
  assert.match(avisos({ comprasSemValor: 1 })[0], /^1 compra finalizada .* ficou fora/);
  assert.match(avisos({ comprasSemValor: 2 })[0], /^2 compras finalizadas .* ficaram fora/);
  assert.match(avisos({ combustivelIndividual: true })[0], /^O combustível está no modo individual/);
  assert.match(avisos({ manutencaoIndividual: true })[0], /^As manutenções estão no modo individual/);
  assert.equal(avisos({ combustivelIndividual: true, manutencaoIndividual: true }).length, 1);
});

test("manutencao com varios servicos ocupa uma linha e os itens da nota nao tem total", () => {
  const documento = descreverDocumento(prepararRelatorio({ tipo: "manutencao", dados: MANUTENCAO }, "Silva", PERIODO));
  const [resumo, manutencoes, itens] = documento.quadros;
  assert.deepEqual(resumo.linhas, [["Fiat Argo 2020, Prata", "1", "100,0%", "R$ 380,00"]]);
  assert.deepEqual(manutencoes.linhas, [
    ["12/11/2026", "Fiat Argo 2020", "Troca de óleo, Filtro de óleo", "Nº 1234", "R$ 380,00"],
  ]);
  assert.deepEqual(itens.linhas[0].slice(2), ["OLEO 5W30", "4,5 L", "R$ 50,00", ""]);
  assert.equal(itens.total, undefined);
  assert.equal(documento.total, "R$ 380,00");
  assert.match(documento.observacoes[0], /valor é único por manutenção/);
});

test("manutencao de um veiculo identifica o carro e dispensa o resumo por veiculo", () => {
  const dados = { ...MANUTENCAO, itens: [], veiculo: { id: "v1", nome: "Fiat Argo 2020", cor: "Prata" } };
  const documento = descreverDocumento(prepararRelatorio({ tipo: "manutencao", dados }, "Silva", PERIODO));
  assert.deepEqual(documento.quadros.map((q) => q.titulo), ["1. Manutenções do período"]);
  assert.deepEqual(documento.identificacao.at(-1), ["Veículo", "Fiat Argo 2020, Prata"]);
});

test("larguras das colunas preenchem a area util da pagina", () => {
  const combustivel = {
    total: 100,
    quantidade: 1,
    tipos: [{ tipo: "alcool" as const, quantidade: 1, valor: 100 }],
    abastecimentos: [{ data: "2026-11-02", tipo: "alcool" as const, posto: null, autor: null, valor: 100 }],
    individual: false,
  };
  const doisMeses = { ...CUSTO, meses: [...CUSTO.meses, { ...CUSTO.meses[0], mes: "2026-12" }] };
  const relatorios = [
    prepararRelatorio({ tipo: "total", dados: doisMeses }, "Silva", PERIODO),
    prepararRelatorio({ tipo: "manutencao", dados: MANUTENCAO }, "Silva", PERIODO),
    prepararRelatorio({ tipo: "combustivel", dados: combustivel }, "Silva", PERIODO),
  ];
  for (const quadro of relatorios.flatMap((r) => descreverDocumento(r).quadros)) {
    assert.equal(quadro.colunas.reduce((soma, c) => soma + c.largura, 0), 511, quadro.titulo);
    for (const linha of [...quadro.linhas, ...(quadro.total ? [quadro.total] : [])]) {
      assert.equal(linha.length, quadro.colunas.length, quadro.titulo);
    }
  }
});

test("emissao usa o horario de Brasilia e o arquivo leva o periodo no nome", () => {
  assert.equal(emissaoBr(new Date("2026-12-26T01:30:00Z")), "Emitido em 25/12/2026 às 22:30");
  assert.equal(nomeDoArquivo("total", PERIODO), "custo-total_2026-11-01_a_2026-11-30.pdf");
});
