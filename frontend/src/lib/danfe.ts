/**
 * Cupom no leiaute do DANFE NFCe, montado com os dados que o app guardou ao ler a nota pelo QR Code.
 *
 * A SEFAZ nao entrega o XML da NFCe ao consumidor, entao o cupom nao sai do documento fiscal e sim
 * da consulta publica lida na importacao. Segue a ordem das divisoes do manual do DANFE NFCe
 * (emitente, identificacao, itens, totais, consulta, identificacao da nota e QR Code), sem a
 * divisao de tributos e a do consumidor, que a consulta resumida nao traz.
 *
 * O jsPDF e o gerador de QR Code sao carregados so quando o cupom e aberto, para nao pesar no
 * carregamento das demais telas.
 */

import type { FiscalNote, PurchaseItem } from "./types";
import { formatarChave, formatarCnpj, portalDeConsulta, quantidadeLegivel, siglaDaUf, unidadeLegivel } from "./nota-fiscal";

export type ItemDoCupom = {
  codigo: string | null;
  descricao: string;
  quantidade: string;
  unidade: string;
  valorUnitario: string | null;
  valorTotal: string;
};

export type Cupom = {
  emitente: string;
  cnpj: string | null;
  endereco: string | null;
  itens: ItemDoCupom[];
  quantidadeDeItens: number;
  valorTotal: string;
  descontos: string | null;
  valorAPagar: string;
  pagamentos: { forma: string; valor: string }[];
  /** Endereco impresso para consultar pela chave */
  enderecoDeConsulta: string | null;
  chave: string | null;
  /** Linha da identificacao como no cupom impresso, com modelo, numero, serie e data e hora da emissao */
  identificacao: string;
  protocolo: string | null;
  /** Conteudo do QR Code, a URL de consulta que veio no cupom */
  qrCode: string | null;
};

const numero = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// O cupom impresso mostra o horario do emitente, e a nota guarda a emissao com o fuso de Brasilia
const dataHoraDeBrasilia = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function valor(v: number | null | undefined) {
  return v === null || v === undefined ? "0,00" : numero.format(v);
}

/**
 * Endereco de consulta impresso no cupom. SP e NFe tem portal conhecido; nos demais estados vale o
 * endereco do proprio portal que respondeu a leitura do QR Code.
 */
function enderecoDeConsulta(nota: FiscalNote): string | null {
  if (nota.model === 55 || nota.uf_code === 35) return portalDeConsulta(nota);
  if (!nota.consultation_url) return null;
  try {
    return new URL(nota.consultation_url).origin;
  } catch {
    return null;
  }
}

/** Organiza a nota e os itens da compra no conteudo de cada divisao do cupom */
export function montarCupom(nota: FiscalNote, itens: PurchaseItem[]): Cupom {
  const somaDosItens = itens.reduce((acc, it) => acc + (it.total_price ?? it.quantity * (it.unit_price ?? 0)), 0);
  const valorAPagar = nota.total_value ?? somaDosItens - (nota.discount_value ?? 0);

  const partesDaIdentificacao = [
    `${nota.model === 55 ? "NF-e" : "NFC-e"} nº ${nota.number ?? "?"}`,
    nota.series !== null ? `Série ${nota.series}` : null,
    nota.issued_at ? dataHoraDeBrasilia.format(new Date(nota.issued_at)).replace(",", "") : null,
  ];

  return {
    emitente: nota.issuer_name ?? "Emitente não informado",
    cnpj: nota.issuer_cnpj ? formatarCnpj(nota.issuer_cnpj) : null,
    endereco: nota.issuer_address,
    itens: itens.map((it) => ({
      codigo: it.product_code ?? null,
      descricao: it.item_name,
      quantidade: quantidadeLegivel(it),
      unidade: unidadeLegivel(it.unit).toUpperCase(),
      valorUnitario: it.unit_price !== null ? valor(it.unit_price) : null,
      valorTotal: valor(it.total_price ?? it.quantity * (it.unit_price ?? 0)),
    })),
    quantidadeDeItens: nota.items_count ?? itens.length,
    // O valor total e o dos produtos, antes do desconto, como no cupom impresso
    valorTotal: valor(valorAPagar + (nota.discount_value ?? 0)),
    descontos: nota.discount_value ? valor(nota.discount_value) : null,
    valorAPagar: valor(valorAPagar),
    pagamentos: nota.payments.map((p) => ({ forma: p.method, valor: valor(p.value) })),
    enderecoDeConsulta: enderecoDeConsulta(nota),
    chave: nota.access_key ? formatarChave(nota.access_key) : null,
    identificacao: partesDaIdentificacao.filter(Boolean).join(" "),
    protocolo: nota.authorization_protocol,
    qrCode: nota.consultation_url,
  };
}

/** QR Code da consulta como imagem PNG em data URL, ou null se a nota nao guardou a URL */
export async function qrCodeDoCupom(cupom: Cupom): Promise<string | null> {
  if (!cupom.qrCode) return null;
  const QRCode = await import("qrcode");
  // Correcao M, a mesma dos cupons impressos, equilibra tamanho e tolerancia a dano na impressao
  return QRCode.toDataURL(cupom.qrCode, { errorCorrectionLevel: "M", margin: 1, width: 360 });
}

export const AVISO_DO_CUPOM =
  "Representação gerada pelo app a partir da consulta pública da SEFAZ. Não substitui o documento fiscal.";

// ========== PDF

/** Largura da bobina termica mais comum, em milimetros */
const LARGURA = 80;
const MARGEM = 4;
const UTIL = LARGURA - MARGEM * 2;

type Doc = import("jspdf").jsPDF;

/**
 * Desenha o cupom de cima para baixo e devolve a altura usada. Roda duas vezes, a primeira numa
 * pagina provisoria so para medir, porque o jsPDF nao aumenta a pagina depois de criada e o cupom
 * precisa ter a altura exata dos itens, como a bobina.
 */
function desenhar(doc: Doc, cupom: Cupom, qrCode: string | null): number {
  let y = MARGEM + 2;
  const meio = LARGURA / 2;
  const direita = LARGURA - MARGEM;

  const fonte = (tamanho: number, negrito = false) => {
    doc.setFont("helvetica", negrito ? "bold" : "normal");
    doc.setFontSize(tamanho);
  };
  // Altura de uma linha em mm para o tamanho em pontos, com folga de 15%
  const linha = (tamanho: number) => tamanho * 0.3528 * 1.15;

  const centralizado = (texto: string, tamanho: number, negrito = false) => {
    fonte(tamanho, negrito);
    for (const parte of doc.splitTextToSize(texto, UTIL) as string[]) {
      doc.text(parte, meio, y, { align: "center" });
      y += linha(tamanho);
    }
  };
  const separador = () => {
    y += 1;
    doc.setLineDashPattern([0.8, 0.8], 0);
    doc.setLineWidth(0.2);
    doc.line(MARGEM, y, direita, y);
    doc.setLineDashPattern([], 0);
    y += 3;
  };
  const rotuloEValor = (rotulo: string, texto: string, tamanho = 7.5, negrito = false) => {
    fonte(tamanho, negrito);
    doc.text(rotulo, MARGEM, y);
    doc.text(texto, direita, y, { align: "right" });
    y += linha(tamanho);
  };

  // Divisao I, emitente
  centralizado(cupom.emitente, 8.5, true);
  if (cupom.cnpj) centralizado(`CNPJ: ${cupom.cnpj}`, 7);
  if (cupom.endereco) centralizado(cupom.endereco, 7);
  separador();

  // Divisao II, identificacao do DANFE
  centralizado("Documento Auxiliar da Nota Fiscal de Consumidor Eletrônica", 7, true);
  separador();

  // Divisao III, itens. Descricao numa linha e quantidade, preco e total na seguinte
  fonte(6.5, true);
  doc.text("CÓDIGO  DESCRIÇÃO", MARGEM, y);
  y += linha(6.5);
  doc.text("QTDE  UN  x  VL UNIT", MARGEM, y);
  doc.text("VL TOTAL", direita, y, { align: "right" });
  y += linha(6.5) + 1;

  cupom.itens.forEach((item, i) => {
    fonte(7);
    const descricao = `${String(i + 1).padStart(3, "0")} ${item.codigo ? `${item.codigo} ` : ""}${item.descricao}`;
    for (const parte of doc.splitTextToSize(descricao, UTIL) as string[]) {
      doc.text(parte, MARGEM, y);
      y += linha(7);
    }
    const detalhe = `${item.quantidade} ${item.unidade}${item.valorUnitario ? ` x ${item.valorUnitario}` : ""}`;
    doc.text(detalhe, MARGEM + 4, y);
    doc.text(item.valorTotal, direita, y, { align: "right" });
    y += linha(7) + 0.6;
  });
  separador();

  // Divisao IV, totais e pagamento
  rotuloEValor("Qtd. total de itens", String(cupom.quantidadeDeItens));
  rotuloEValor("Valor total R$", cupom.valorTotal);
  if (cupom.descontos) rotuloEValor("Descontos R$", cupom.descontos);
  rotuloEValor("Valor a pagar R$", cupom.valorAPagar, 8.5, true);
  if (cupom.pagamentos.length > 0) {
    y += 1;
    fonte(6.5, true);
    doc.text("FORMA DE PAGAMENTO", MARGEM, y);
    doc.text("VALOR PAGO R$", direita, y, { align: "right" });
    y += linha(6.5);
    for (const p of cupom.pagamentos) rotuloEValor(p.forma, p.valor, 7);
  }
  separador();

  // Divisao VI, consulta pela chave
  if (cupom.enderecoDeConsulta) {
    centralizado("Consulte pela Chave de Acesso em", 7, true);
    centralizado(cupom.enderecoDeConsulta, 6.5);
  }
  if (cupom.chave) centralizado(cupom.chave, 7);
  separador();

  // Divisao VIII, identificacao da nota e protocolo
  centralizado(cupom.identificacao, 7, true);
  if (cupom.protocolo) centralizado(`Protocolo de autorização: ${cupom.protocolo}`, 7);

  // Divisao IX, QR Code
  if (qrCode) {
    const lado = 30;
    y += 2;
    doc.addImage(qrCode, "PNG", meio - lado / 2, y, lado, lado);
    y += lado + 3;
  }

  separador();
  centralizado(AVISO_DO_CUPOM, 6);
  return y + MARGEM;
}

/** Gera o PDF do cupom na largura da bobina e com a altura exata do conteudo */
export async function gerarPdfDoCupom(cupom: Cupom): Promise<Blob> {
  const [{ jsPDF }, qrCode] = await Promise.all([import("jspdf"), qrCodeDoCupom(cupom)]);

  const rascunho = new jsPDF({ unit: "mm", format: [LARGURA, 2000] });
  const altura = desenhar(rascunho, cupom, qrCode);

  const doc = new jsPDF({ unit: "mm", format: [LARGURA, Math.max(altura, 100)], compress: true });
  doc.setProperties({ title: `Cupom ${cupom.identificacao}`, subject: AVISO_DO_CUPOM });
  desenhar(doc, cupom, qrCode);
  return doc.output("blob");
}

/** Nome do arquivo com o modelo, a UF e a chave, para achar depois na pasta de downloads */
export function nomeDoPdf(nota: FiscalNote) {
  const modelo = nota.model === 55 ? "NFe" : "NFCe";
  const uf = siglaDaUf(nota.uf_code);
  const id = nota.access_key ?? `${nota.number ?? "nota"}`;
  return `${modelo}${uf ? `-${uf}` : ""}-${id}.pdf`;
}
