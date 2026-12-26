/**
 * Leitura de uma nota fiscal a partir do que a pessoa escaneou ou digitou, usada pela importacao de
 * compra e pela nota de manutencao.
 *
 * Quem consulta a SEFAZ chega por parametro. Assim a leitura pode ser testada com uma pagina de
 * exemplo, sem o servico comunica sefaz e sem a configuracao do servidor.
 */
import { z } from "zod";
import {
  ErroDeConsulta,
  interpretarNotaInformada,
  interpretarPaginaDaNota,
  interpretarQrCode,
  limparHtmlParaGuardar,
  urlDeConsultaPermitida,
  type ConteudoDoQrCode,
  type DadosDaChave,
  type NotaLida,
} from "./nfce.js";

export const importSchema = z.object({
  // O texto lido do QR Code, a URL colada ou a chave de 44 digitos digitada
  conteudo: z.string().trim().min(44).max(2000),
  // Quando a SEFAZ esta fora do ar a pessoa pode registrar a nota so com o que a chave traz e
  // informar o valor depois
  apenasChave: z.boolean().default(false),
});

/** Nota de manutencao. Aceita tambem so o numero impresso no cupom, que e menor que a chave */
export const notaDaManutencaoSchema = importSchema.extend({
  conteudo: z.string().trim().min(1).max(2000),
});

// Cada importacao com QR Code vira uma consulta a SEFAZ pela internet de casa do servico comunica
// sefaz, entao o limite protege o portal do estado e a conexao de quem hospeda o servico
export const LIMITE_IMPORTACAO = { max: 15, timeWindow: "1 minute" };

export type ConteudoDaNota = ConteudoDoQrCode | { tipo: "numero"; numero: number };

/**
 * Interpreta a URL do QR Code, a chave de acesso, digitada ou lida do codigo de barras, ou o numero
 * da nota.
 * @returns O conteudo, ou uma mensagem de erro pronta para o usuario.
 */
export function interpretarConteudoDaNota(texto: string): ConteudoDaNota | { erro: string } {
  const lido = interpretarQrCode(texto);
  if (lido) return lido;
  const informada = interpretarNotaInformada(texto);
  if ("erro" in informada || informada.tipo === "numero") return informada;
  return { tipo: "chave", chave: informada.dados };
}

export type LeituraDaNota = {
  chave: DadosDaChave;
  /** Nula quando a nota entra so com o que a chave traz */
  nota: NotaLida | null;
  /** Pagina da SEFAZ sem scripts, para guardar */
  html: string | null;
  urlDaConsulta: string | null;
};

export type ResultadoDaLeitura =
  | { ok: true; leitura: LeituraDaNota }
  | {
      ok: false;
      status: 422 | 502;
      erro: string;
      podeRegistrarSoChave?: true;
      /** Detalhe tecnico para o log, presente quando a consulta falhou */
      causa?: string;
    };

type ConsultarPagina = (url: URL) => Promise<{ html: string; urlFinal: string }>;

/**
 * Le a nota. So a URL do QR Code permite consultar a SEFAZ, porque ela traz o hash que dispensa o
 * captcha. A chave sozinha, ou o pedido de apenasChave, volta sem itens nem valor.
 */
export async function lerNota(
  lido: ConteudoDoQrCode,
  apenasChave: boolean,
  consultar: ConsultarPagina,
): Promise<ResultadoDaLeitura> {
  const { chave } = lido;
  // O endereco vem de quem escaneou. Fora da SEFAZ ele nao pode chegar ao servico comunica sefaz, que
  // roda dentro de uma rede de casa, nem ficar guardado como link da nota
  const enderecoPermitido = lido.tipo === "url" && urlDeConsultaPermitida(lido.url);
  if (lido.tipo === "chave" || apenasChave) {
    const urlDaConsulta = lido.tipo === "url" && enderecoPermitido ? lido.url.toString() : null;
    return { ok: true, leitura: { chave, nota: null, html: null, urlDaConsulta } };
  }
  if (!enderecoPermitido) {
    return {
      ok: false,
      status: 422,
      erro: "O endereço deste QR Code não é da SEFAZ. Você pode registrar só com a chave.",
      podeRegistrarSoChave: true,
    };
  }

  try {
    const pagina = await consultar(lido.url);
    const nota = interpretarPaginaDaNota(pagina.html);
    // Uma pagina de outra nota, ou de erro do portal, nunca pode virar este registro
    if (nota.accessKey && nota.accessKey !== chave.chave) {
      return { ok: false, status: 422, erro: "A SEFAZ devolveu uma nota diferente da lida no QR Code" };
    }
    if (nota.items.length === 0) {
      return {
        ok: false,
        status: 422,
        erro: "A SEFAZ respondeu, mas não consegui ler os itens desta nota. Você pode registrar só com a chave.",
        podeRegistrarSoChave: true,
      };
    }
    const html = limparHtmlParaGuardar(pagina.html, pagina.urlFinal);
    return { ok: true, leitura: { chave, nota, html, urlDaConsulta: pagina.urlFinal } };
  } catch (err) {
    if (err instanceof ErroDeConsulta) {
      return {
        ok: false,
        status: 502,
        erro: err.message,
        podeRegistrarSoChave: true,
        causa: String(err.cause ?? err.message),
      };
    }
    throw err;
  }
}

/** Forma de pagamento resumida que vai para a compra; o detalhe de cada uma fica na nota */
function formaPrincipal(pagamentos: NotaLida["payments"]): string | null {
  if (pagamentos.length === 0) return null;
  const nomes = [...new Set(pagamentos.map((p) => p.method))];
  return nomes.join(" + ").slice(0, 60);
}

/** Parametros p_nota e p_itens das funcoes do banco que gravam uma nota */
export function paraGravacao({ chave, nota, html, urlDaConsulta }: LeituraDaNota) {
  return {
    p_nota: {
      access_key: chave.chave,
      model: chave.modelo,
      status: nota ? "importada" : "so_chave",
      uf_code: chave.codigoUf,
      series: nota?.series ?? chave.serie,
      number: nota?.number ?? chave.numero,
      issuer_name: nota?.issuerName ?? null,
      issuer_cnpj: nota?.issuerCnpj ?? chave.cnpjEmitente,
      issuer_address: nota?.issuerAddress ?? null,
      issued_at: nota?.issuedAt ?? null,
      purchase_date: nota?.issuedAt?.slice(0, 10) ?? null,
      total_value: nota?.totalValue ?? null,
      discount_value: nota?.discountValue ?? null,
      items_count: nota ? (nota.itemsCount ?? nota.items.length) : null,
      payments: nota?.payments ?? [],
      payment_method: nota ? formaPrincipal(nota.payments) : null,
      authorization_protocol: nota?.authorizationProtocol ?? null,
      consultation_url: urlDaConsulta?.slice(0, 1000) ?? null,
      source_html: html,
    },
    p_itens: (nota?.items ?? []).map((item) => ({
      name: item.name,
      quantity: item.quantity,
      unit: item.unit,
      unit_price: item.unitPrice,
      total_price: item.totalPrice,
      product_code: item.productCode,
    })),
  };
}

/** O que a pessoa confere na previa. A pagina e os dados do emitente ficam so no servidor */
export function resumirLeitura({ chave, nota }: LeituraDaNota) {
  return {
    status: nota ? "importada" : "so_chave",
    accessKey: chave.chave,
    model: chave.modelo,
    number: nota?.number ?? chave.numero,
    series: nota?.series ?? chave.serie,
    issuerName: nota?.issuerName ?? null,
    date: nota?.issuedAt?.slice(0, 10) ?? null,
    totalValue: nota?.totalValue ?? null,
    items: nota?.items ?? [],
    podeRegistrarSoChave: true,
  };
}

/** Previa da nota informada so pelo numero, que nao tem chave para registrar */
export function resumirNumero(numero: number) {
  return {
    status: "so_numero",
    accessKey: null,
    model: null,
    number: numero,
    series: null,
    issuerName: null,
    date: null,
    totalValue: null,
    items: [],
    podeRegistrarSoChave: false,
  };
}
