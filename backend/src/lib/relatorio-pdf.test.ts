import { test } from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { gerarPdf, RelatorioGrandeDemais, textoParaPdf } from "./relatorio-pdf.js";
import type { Documento } from "./relatorios.js";

function documento(linhas: string[][]): Documento {
  return {
    titulo: "Custo total",
    periodo: "01/11/2026 a 30/11/2026",
    identificacao: [["Família", "Silva"]],
    total: "R$ 100,00",
    quadros: [
      {
        titulo: "1. Lançamentos",
        colunas: [
          { titulo: "Descrição", largura: 401 },
          { titulo: "Valor", largura: 110, aDireita: true },
        ],
        linhas,
        total: ["TOTAL", "R$ 100,00"],
        vazio: "Nenhum lançamento no período.",
      },
    ],
    observacoes: ["Aviso de teste"],
  };
}

const gerar = (linhas: string[][]) => gerarPdf(documento(linhas), "Emitido em 25/12/2026 às 14:30", "Maria");

/** Texto de cada pagina. O pdfkit grava em hexadecimal e divide a frase para ajustar o espaco das letras */
function paginas(pdf: Buffer): string[] {
  const textos: string[] = [];
  let posicao = 0;
  for (;;) {
    const inicio = pdf.indexOf("stream\n", posicao);
    if (inicio < 0) return textos;
    const fim = pdf.indexOf("\nendstream", inicio);
    posicao = fim + "\nendstream".length;
    let conteudo: string;
    try {
      conteudo = inflateSync(pdf.subarray(inicio + "stream\n".length, fim)).toString("latin1");
    } catch {
      continue;
    }
    if (!conteudo.includes("TJ")) continue;
    const frases = [...conteudo.matchAll(/\[(.*?)\] TJ/g)].map(([, frase]) =>
      [...frase.matchAll(/<([0-9a-f]*)>/g)].map(([, hex]) => Buffer.from(hex, "hex").toString("latin1")).join(""),
    );
    textos.push(frases.join("\n"));
  }
}

test("textoParaPdf mantem acentos e tira o que a fonte nao desenha", () => {
  assert.equal(textoParaPdf("Troca de óleo e ação"), "Troca de óleo e ação");
  assert.equal(textoParaPdf("Pneu 🚗 novo"), "Pneu novo");
  assert.equal(textoParaPdf("Kraków"), "Kraków");
  assert.equal(textoParaPdf("🚗"), "-");
  assert.equal(textoParaPdf("  "), "");
});

test("relatorio vazio sai com uma pagina, o aviso e o rodape", async () => {
  const pdf = await gerar([]);
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  const [pagina, ...outras] = paginas(pdf);
  assert.equal(outras.length, 0);
  assert.match(pagina, /Nenhum lançamento no período\./);
  assert.match(pagina, /Documento gerencial, sem valor fiscal/);
  assert.match(pagina, /Página 1 de 1/);
  assert.match(pagina, /por Maria/);
});

test("varias paginas repetem o cabecalho, nao perdem linha e nunca deixam o total sozinho", async () => {
  // Quantidades seguidas fazem o fim da tabela cair em todas as alturas da pagina
  for (let quantidade = 60; quantidade < 100; quantidade++) {
    const linhas = Array.from({ length: quantidade }, (_, i) => [`Lançamento ${i + 1}.`, "R$ 1,00"]);
    const textos = paginas(await gerar(linhas));
    assert.ok(textos.length >= 2);
    textos.forEach((texto, i) => assert.match(texto, new RegExp(`Página ${i + 1} de ${textos.length}`)));
    const tudo = textos.join("\n");
    for (let i = 1; i <= quantidade; i++) assert.ok(tudo.includes(`Lançamento ${i}.`), `linha ${i} de ${quantidade}`);
    const doTotal = textos.find((texto) => /^TOTAL$/m.test(texto));
    assert.match(doTotal ?? "", /Lançamento \d+\./);
    assert.match(textos[1], /Descrição/);
  }
});

test("texto longo e codigo sem espaco cabem em tres linhas com reticencias", async () => {
  const [pagina] = paginas(await gerar([["0".repeat(600), "R$ 1,00"], ["palavra ".repeat(100), "R$ 1,00"]]));
  assert.equal(pagina.match(/\x85/g)?.length, 2);
});

test("recusa mais registros do que o teto", async () => {
  const linhas = Array.from({ length: 10_001 }, () => ["a", "b"]);
  await assert.rejects(gerar(linhas), RelatorioGrandeDemais);
});
