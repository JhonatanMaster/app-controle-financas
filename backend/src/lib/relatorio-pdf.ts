/**
 * Desenho dos relatorios em PDF, em A4 retrato, no layout de um documento contabil.
 *
 * As posicoes sao calculadas aqui e nao pelo pdfkit. A quebra automatica dele cortaria uma linha da
 * tabela no meio e nao repetiria o cabecalho, entao cada texto e desenhado numa linha so, ja medida.
 */
import { setImmediate as proximaVolta } from "node:timers/promises";
import PDFDocument from "pdfkit";
import type { Coluna, Documento, Quadro } from "./relatorios.js";

const PAGINA = { largura: 595.28, altura: 841.89 };
const ESQUERDA = 42;
const LARGURA = 511;
const DIREITA = ESQUERDA + LARGURA;
const TOPO = 40;
const FIM = PAGINA.altura - 56;

const COR = { texto: "#1b1f2e", apoio: "#4b5168", linha: "#c9cedc", fundo: "#eef0f6", marca: "#5b3df5" };
const NORMAL = "Helvetica";
const NEGRITO = "Helvetica-Bold";

const RECUO = 5;
const LINHA_MINIMA = 18;
const ENTRELINHA = 11;
const MAXIMO_DE_LINHAS = 3;

/** Tamanho que ainda passa como anexo na maioria dos servidores de email */
export const TAMANHO_MAXIMO = 5 * 1024 * 1024;
// Teto de tempo de processador, perto de quatro segundos. Cobre cinco lancamentos por dia em cinco anos
const MAXIMO_DE_REGISTROS = 10_000;
// A cada tantas linhas o desenho cede a vez, para as outras requisicoes nao esperarem o PDF inteiro
const LINHAS_POR_VEZ = 50;

export class RelatorioGrandeDemais extends Error {
  constructor() {
    super("O relatório ficou grande demais. Escolha um período menor.");
  }
}

// ========== Texto

// Sinais fora do latin1 que a codificacao da Helvetica padrao tambem cobre
const EXTRAS = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");

/**
 * Deixa so o que a Helvetica padrao desenha. Letra de fora vira a versao sem acento quando existe, e o
 * resto, como emoji, sai do texto em vez de virar um simbolo errado.
 */
export function textoParaPdf(texto: string): string {
  const cabe = (letra: string) => /[\u0020-\u007e\u00a1-\u00ff]/.test(letra) || EXTRAS.has(letra);
  const limpo = [...texto.normalize("NFC").replace(/\s+/g, " ")]
    .map((letra) => (cabe(letra) ? letra : [...letra.normalize("NFKD")].filter(cabe).join("")))
    .join("")
    .replace(/ +/g, " ")
    .trim();
  return limpo || (texto.trim() ? "-" : "");
}

type Doc = PDFKit.PDFDocument;

/** Quebra o texto em linhas que cabem na largura, com reticencias quando passa do maximo */
function quebrar(doc: Doc, texto: string, largura: number, maximo = MAXIMO_DE_LINHAS): string[] {
  const cabe = (trecho: string) => doc.widthOfString(trecho) <= largura;
  const limpo = textoParaPdf(texto);
  // Quase toda celula cabe numa linha, e medir palavra por palavra custava a maior parte do tempo
  if (cabe(limpo)) return [limpo];

  const linhas: string[] = [];
  let atual = "";

  for (let palavra of limpo.split(" ")) {
    const junto = atual ? `${atual} ${palavra}` : palavra;
    if (cabe(junto)) {
      atual = junto;
      continue;
    }
    if (atual) linhas.push(atual);
    // Palavra maior que a coluna, como um codigo sem espacos, e cortada no meio
    while (!cabe(palavra) && linhas.length <= maximo) {
      let corte = palavra.length - 1;
      while (corte > 1 && !cabe(palavra.slice(0, corte))) corte -= 1;
      linhas.push(palavra.slice(0, corte));
      palavra = palavra.slice(corte);
    }
    atual = palavra;
    if (linhas.length > maximo) break;
  }
  if (atual) linhas.push(atual);
  if (linhas.length <= maximo) return linhas;

  let ultima = linhas[maximo - 1];
  while (ultima && !cabe(`${ultima}…`)) ultima = ultima.slice(0, -1).trimEnd();
  return [...linhas.slice(0, maximo - 1), `${ultima}…`];
}

function escrever(doc: Doc, texto: string, x: number, y: number) {
  doc.text(texto, x, y, { lineBreak: false });
}

function escreverADireita(doc: Doc, texto: string, direita: number, y: number) {
  escrever(doc, texto, direita - doc.widthOfString(texto), y);
}

function linhaHorizontal(doc: Doc, y: number) {
  doc.moveTo(ESQUERDA, y).lineTo(DIREITA, y).lineWidth(0.5).strokeColor(COR.linha).stroke();
}

// ========== Paginas

function filete(doc: Doc) {
  doc.rect(ESQUERDA, TOPO - 10, LARGURA, 2).fill(COR.marca);
}

/** Abre uma pagina de continuacao e devolve onde o conteudo comeca */
function novaPagina(doc: Doc, documento: Documento): number {
  doc.addPage();
  filete(doc);
  doc.font(NEGRITO).fontSize(8).fillColor(COR.apoio);
  escrever(doc, documento.titulo, ESQUERDA, TOPO);
  doc.font(NORMAL);
  escreverADireita(doc, documento.periodo, DIREITA, TOPO);
  return TOPO + 22;
}

function cabecalho(doc: Doc, documento: Documento, emissao: string, emissor: string | null): number {
  filete(doc);
  doc.roundedRect(ESQUERDA, TOPO, 26, 26, 5).fill(COR.marca);
  doc.font(NEGRITO).fontSize(11).fillColor("#ffffff");
  escrever(doc, "CF", ESQUERDA + (26 - doc.widthOfString("CF")) / 2, TOPO + 8.5);
  doc.fontSize(10).fillColor(COR.texto);
  escrever(doc, "Controle Finanças", ESQUERDA + 34, TOPO + 9);

  doc.font(NORMAL).fontSize(8).fillColor(COR.apoio);
  escreverADireita(doc, emissao, DIREITA, TOPO + (emissor ? 4 : 9));
  if (emissor) escreverADireita(doc, quebrar(doc, `por ${emissor}`, 260, 1)[0], DIREITA, TOPO + 15);

  doc.font(NEGRITO).fontSize(16).fillColor(COR.texto);
  escrever(doc, documento.titulo, ESQUERDA, TOPO + 44);
  return identificacao(doc, documento, TOPO + 70);
}

function identificacao(doc: Doc, documento: Documento, inicio: number): number {
  const colunaDoValor = ESQUERDA + 110;
  let y = inicio;

  for (const [rotulo, valor] of documento.identificacao) {
    linhaHorizontal(doc, y);
    doc.font(NORMAL).fontSize(9);
    const linhas = quebrar(doc, valor, DIREITA - RECUO - colunaDoValor);
    doc.fillColor(COR.texto);
    linhas.forEach((linha, i) => escrever(doc, linha, colunaDoValor, y + 5 + i * ENTRELINHA));
    doc.fontSize(8).fillColor(COR.apoio);
    escrever(doc, rotulo, ESQUERDA + RECUO, y + 5.5);
    y += alturaDaLinha(linhas.length);
  }

  const altura = 32;
  doc.rect(ESQUERDA, y, LARGURA, altura).fill(COR.fundo);
  linhaHorizontal(doc, y);
  linhaHorizontal(doc, y + altura);
  doc.font(NORMAL).fontSize(8).fillColor(COR.apoio);
  escrever(doc, "Total do período", ESQUERDA + RECUO, y + 12.5);
  doc.font(NEGRITO).fontSize(18).fillColor(COR.texto);
  escreverADireita(doc, documento.total, DIREITA - RECUO, y + 8.5);
  return y + altura;
}

function rodapes(doc: Doc) {
  const { count } = doc.bufferedPageRange();
  for (let pagina = 0; pagina < count; pagina++) {
    doc.switchToPage(pagina);
    linhaHorizontal(doc, FIM + 10);
    doc.font(NORMAL).fontSize(8).fillColor(COR.apoio);
    escrever(doc, "Documento gerencial, sem valor fiscal", ESQUERDA, FIM + 16);
    escreverADireita(doc, `Página ${pagina + 1} de ${count}`, DIREITA, FIM + 16);
  }
}

// ========== Tabelas

function alturaDaLinha(linhasDeTexto: number): number {
  return Math.max(LINHA_MINIMA, linhasDeTexto * ENTRELINHA + 7);
}

function desenharCelulas(doc: Doc, colunas: Coluna[], celulas: string[][], y: number) {
  let x = ESQUERDA;
  colunas.forEach((coluna, i) => {
    celulas[i].forEach((linha, n) => {
      const alturaDoTexto = y + 5 + n * ENTRELINHA;
      if (coluna.aDireita) escreverADireita(doc, linha, x + coluna.largura - RECUO, alturaDoTexto);
      else escrever(doc, linha, x + RECUO, alturaDoTexto);
    });
    x += coluna.largura;
  });
}

function cabecalhoDaTabela(doc: Doc, colunas: Coluna[], y: number): number {
  doc.rect(ESQUERDA, y, LARGURA, LINHA_MINIMA).fill(COR.fundo);
  linhaHorizontal(doc, y);
  linhaHorizontal(doc, y + LINHA_MINIMA);
  doc.font(NEGRITO).fontSize(8).fillColor(COR.apoio);
  desenharCelulas(doc, colunas, colunas.map((c) => [c.titulo]), y + 0.5);
  return y + LINHA_MINIMA;
}

async function desenharQuadro(doc: Doc, documento: Documento, quadro: Quadro, inicio: number): Promise<number> {
  const { colunas, total } = quadro;
  const alturaDoTotal = total ? LINHA_MINIMA : 0;
  const medir = (linha: string[]) => {
    doc.font(NORMAL).fontSize(9);
    const celulas = linha.map((texto, i) => quebrar(doc, texto, colunas[i].largura - 2 * RECUO));
    return { celulas, altura: alturaDaLinha(Math.max(...celulas.map((c) => c.length))) };
  };
  const { linhas } = quadro;

  // Titulo, cabecalho e primeira linha ficam juntos, e o total tambem quando ha uma linha so
  const alturaDoTitulo = quadro.nota ? 30 : 17;
  const primeira = (linhas.length > 0 ? medir(linhas[0]).altura : LINHA_MINIMA) + (linhas.length <= 1 ? alturaDoTotal : 0);
  let y = inicio + 20;
  if (y + alturaDoTitulo + LINHA_MINIMA + primeira > FIM) y = novaPagina(doc, documento);

  doc.font(NEGRITO).fontSize(10).fillColor(COR.texto);
  escrever(doc, quadro.titulo, ESQUERDA, y);
  if (quadro.nota) {
    doc.font(NORMAL).fontSize(8).fillColor(COR.apoio);
    escrever(doc, quadro.nota, ESQUERDA, y + 14);
  }
  y = cabecalhoDaTabela(doc, colunas, y + alturaDoTitulo);

  if (linhas.length === 0) {
    doc.font(NORMAL).fontSize(9).fillColor(COR.apoio);
    escrever(doc, quadro.vazio, ESQUERDA + RECUO, y + 5);
    y += LINHA_MINIMA;
    linhaHorizontal(doc, y);
  }

  for (const [indice, linha] of linhas.entries()) {
    if (indice % LINHAS_POR_VEZ === LINHAS_POR_VEZ - 1) await proximaVolta();
    const { celulas, altura } = medir(linha);
    // A ultima linha leva o total junto, para ele nunca abrir uma pagina sozinho
    const precisa = altura + (indice === linhas.length - 1 ? alturaDoTotal : 0);
    if (y + precisa > FIM) y = cabecalhoDaTabela(doc, colunas, novaPagina(doc, documento));
    doc.font(NORMAL).fontSize(9).fillColor(COR.texto);
    desenharCelulas(doc, colunas, celulas, y);
    y += altura;
    linhaHorizontal(doc, y);
  }

  if (total) {
    doc.rect(ESQUERDA, y, LARGURA, LINHA_MINIMA).fill(COR.fundo);
    doc.font(NEGRITO).fontSize(9).fillColor(COR.texto);
    desenharCelulas(doc, colunas, total.map((texto) => [texto]), y);
    y += LINHA_MINIMA;
    linhaHorizontal(doc, y);
  }
  return y;
}

function desenharObservacoes(doc: Doc, documento: Documento, inicio: number) {
  if (documento.observacoes.length === 0) return;
  doc.font(NORMAL).fontSize(8);
  const linhas = documento.observacoes.flatMap((texto) => quebrar(doc, texto, LARGURA));

  let y = inicio + 20;
  if (y + 16 + linhas.length * ENTRELINHA > FIM) y = novaPagina(doc, documento);
  doc.font(NEGRITO).fontSize(10).fillColor(COR.texto);
  escrever(doc, "Observações", ESQUERDA, y);
  doc.font(NORMAL).fontSize(8).fillColor(COR.apoio);
  linhas.forEach((linha, i) => escrever(doc, linha, ESQUERDA, y + 16 + i * ENTRELINHA));
}

/**
 * Gera o PDF na memoria.
 * @param emissao - Texto pronto com data e hora.
 * @param emissor - Nome de quem pediu, ou null quando ele nao e conhecido.
 * @throws RelatorioGrandeDemais quando passa do teto de registros ou de tamanho.
 */
export async function gerarPdf(documento: Documento, emissao: string, emissor: string | null): Promise<Buffer> {
  const registros = documento.quadros.reduce((soma, quadro) => soma + quadro.linhas.length, 0);
  if (registros > MAXIMO_DE_REGISTROS) throw new RelatorioGrandeDemais();

  const doc = new PDFDocument({
    size: "A4",
    // Sem margem para o pdfkit nunca abrir pagina por conta propria no rodape
    margin: 0,
    // Guarda as paginas ate o fim, porque o rodape de cada uma mostra o total de paginas
    bufferPages: true,
    lang: "pt-BR",
    displayTitle: true,
    info: { Title: `${documento.titulo}, ${documento.periodo}`, Author: "Controle Finanças" },
  });
  const partes: Buffer[] = [];
  const pronto = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (parte: Buffer) => partes.push(parte));
    doc.on("end", () => resolve(Buffer.concat(partes)));
    doc.on("error", reject);
  });

  let y = cabecalho(doc, documento, emissao, emissor);
  for (const quadro of documento.quadros) y = await desenharQuadro(doc, documento, quadro, y);
  desenharObservacoes(doc, documento, y);
  rodapes(doc);
  doc.end();

  const pdf = await pronto;
  if (pdf.length > TAMANHO_MAXIMO) throw new RelatorioGrandeDemais();
  return pdf;
}
