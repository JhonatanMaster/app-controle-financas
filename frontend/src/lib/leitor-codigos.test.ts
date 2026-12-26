import assert from "node:assert/strict";
import { test } from "node:test";
import { escolherNota, type CodigoLido } from "./leitor-codigos";

/** Completa os 43 primeiros numeros com o digito verificador, calculado a parte do codigo testado */
function comDigito(primeiros43: string) {
  const pesos = [2, 3, 4, 5, 6, 7, 8, 9];
  const soma = [...primeiros43].reverse().reduce((acc, n, i) => acc + Number(n) * pesos[i % 8], 0);
  const resto = soma % 11;
  return primeiros43 + (resto < 2 ? 0 : 11 - resto);
}

// UF, ano e mes, CNPJ, modelo, serie, numero, tipo de emissao e codigo numerico
const chaveDoModelo = (modelo: string) => comDigito(`352612${"11222333000181"}${modelo}001000012345112345678`);

const NFE = chaveDoModelo("55");
const NFCE = chaveDoModelo("65");
const URL_DO_CUPOM = `https://www.nfce.fazenda.sp.gov.br/qrcode?p=${NFCE}|2|1|1|ABCDEF`;

const barras = (texto: string): CodigoLido => ({ formato: "code_128", texto });
const qr = (texto: string): CodigoLido => ({ formato: "qr_code", texto });

test("aceita a chave de NFe e de NFCe no codigo de barras", () => {
  assert.equal(NFE.length, 44);
  assert.deepEqual(escolherNota([barras(NFE)]).nota, { origem: "barras", conteudo: NFE, modelo: 55 });
  assert.deepEqual(escolherNota([barras(NFCE)]).nota, { origem: "barras", conteudo: NFCE, modelo: 65 });
});

test("recusa a chave com digito verificador errado", () => {
  const errada = NFE.slice(0, 43) + ((Number(NFE[43]) + 1) % 10);
  assert.deepEqual(escolherNota([barras(errada)]), { nota: null, recusouBarras: true });
});

test("recusa 44 numeros de outro modelo de documento", () => {
  assert.deepEqual(escolherNota([barras(chaveDoModelo("57"))]), { nota: null, recusouBarras: true });
});

test("codigo de produto nao encerra a leitura", () => {
  assert.deepEqual(escolherNota([barras("7891000315507")]), { nota: null, recusouBarras: true });
  assert.deepEqual(escolherNota([{ formato: "ean_13", texto: "7891000315507" }]), { nota: null, recusouBarras: false });
});

test("acha a chave entre varios codigos do mesmo quadro", () => {
  const lidos = [barras("7891000315507"), barras(chaveDoModelo("57")), barras(NFE)];
  assert.deepEqual(escolherNota(lidos), { nota: { origem: "barras", conteudo: NFE, modelo: 55 }, recusouBarras: false });
});

test("QR Code da nota vem antes das barras, e um QR Code qualquer vem depois", () => {
  assert.deepEqual(escolherNota([barras(NFCE), qr(URL_DO_CUPOM)]).nota, { origem: "qrcode", conteudo: URL_DO_CUPOM });
  assert.equal(escolherNota([qr("https://loja.example"), barras(NFE)]).nota?.origem, "barras");
});

test("QR Code sem chave segue para quem chamou, como antes", () => {
  assert.deepEqual(escolherNota([qr("https://loja.example")]).nota, { origem: "qrcode", conteudo: "https://loja.example" });
});

test("quadro sem codigo nao avisa nada", () => {
  assert.deepEqual(escolherNota([]), { nota: null, recusouBarras: false });
});
