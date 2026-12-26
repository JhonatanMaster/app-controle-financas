import { test } from "node:test";
import assert from "node:assert/strict";
import { ErroDeConsulta, interpretarQrCode } from "./nfce.js";
import {
  importSchema,
  interpretarConteudoDaNota,
  lerNota,
  notaDaManutencaoSchema,
  paraGravacao,
  resumirLeitura,
  resumirNumero,
} from "./leitura-da-nota.js";

const CHAVE = "35261101157555002239651100000796451632356135";
const URL_DO_QR = `https://www.nfce.fazenda.sp.gov.br/qrcode?p=${CHAVE}|2|1|1|ABCDEF`;

function pagina({ chave = CHAVE, comItens = true } = {}) {
  const itens = comItens
    ? `<tr id="Item + 1"><td><span class="txtTit">OLEO 5W30</span><span class="RCod">(Código: 9 )</span>
       <span class="Rqtd"><strong>Qtde.:</strong>4</span><span class="RUN"><strong>UN: </strong>L</span>
       <span class="RvlUnit"><strong>Vl. Unit.:</strong>50,00</span></td><td><span class="valor">200,00</span></td></tr>`
    : "";
  return `<html><head><script>alert(1)</script></head><body><div id="u20">OFICINA LTDA</div>
    <div class="text">CNPJ: 01.157.555/0022-39</div><table>${itens}</table>
    <label>Qtd. total de itens:</label> 1 <label>Valor a pagar R$:</label> 200,00
    <label>Forma de pagamento:</label> Valor pago R$: <label>Dinheiro</label> 50,00 <label>Pix</label> 150,00 Troco
    Número: 79645 Série: 110 Emissão: 09/11/2026 18:58:48
    <strong>Chave de acesso:</strong> ${chave}</body></html>`;
}

function doQr() {
  const lido = interpretarQrCode(URL_DO_QR);
  assert.ok(lido);
  return lido;
}

const devolver = (html: string) => async () => ({ html, urlFinal: "https://www.nfce.fazenda.sp.gov.br/final" });
const naoConsultar = async (): Promise<never> => {
  throw new Error("não devia consultar a SEFAZ");
};

test("interpretarConteudoDaNota separa URL, chave e numero", () => {
  const tipo = (texto: string) => {
    const lido = interpretarConteudoDaNota(texto);
    return "erro" in lido ? "erro" : lido.tipo;
  };
  assert.equal(tipo(URL_DO_QR), "url");
  assert.equal(tipo(CHAVE), "chave");
  assert.equal(tipo("79.645"), "numero");
  assert.equal(tipo(CHAVE.slice(0, 43) + "0"), "erro");
  assert.equal(tipo("https://exemplo.com/x"), "erro");
  assert.equal(tipo("abc"), "erro");
});

test("so o schema da manutencao aceita o numero da nota", () => {
  assert.equal(importSchema.safeParse({ conteudo: "79645" }).success, false);
  assert.deepEqual(notaDaManutencaoSchema.parse({ conteudo: " 79645 " }), { conteudo: "79645", apenasChave: false });
  assert.equal(notaDaManutencaoSchema.safeParse({ conteudo: " " }).success, false);
});

test("lerNota pelo QR Code traz itens, total e pagina limpa", async () => {
  const resultado = await lerNota(doQr(), false, devolver(pagina()));
  assert.ok(resultado.ok);
  const { p_nota: nota, p_itens: itens } = paraGravacao(resultado.leitura);

  assert.equal(nota.status, "importada");
  assert.equal(nota.access_key, CHAVE);
  assert.equal(nota.total_value, 200);
  assert.equal(nota.purchase_date, "2026-11-09");
  assert.equal(nota.payment_method, "Dinheiro + Pix");
  assert.equal(nota.consultation_url, "https://www.nfce.fazenda.sp.gov.br/final");
  assert.doesNotMatch(nota.source_html ?? "", /<script/);
  assert.deepEqual(itens, [
    { name: "OLEO 5W30", quantity: 4, unit: "L", unit_price: 50, total_price: 200, product_code: "9" },
  ]);

  const resumo = resumirLeitura(resultado.leitura);
  assert.equal(resumo.date, "2026-11-09");
  assert.equal(resumo.items.length, 1);
  assert.equal("source_html" in resumo, false);
});

test("lerNota so pela chave nao consulta e fica sem valor nem itens", async () => {
  const digitada = interpretarQrCode(CHAVE);
  assert.ok(digitada);
  for (const [lido, apenasChave] of [[digitada, false], [doQr(), true]] as const) {
    const resultado = await lerNota(lido, apenasChave, naoConsultar);
    assert.ok(resultado.ok);
    const { p_nota: nota, p_itens: itens } = paraGravacao(resultado.leitura);
    assert.equal(nota.status, "so_chave");
    assert.equal(nota.number, 79645);
    assert.equal(nota.total_value, null);
    assert.equal(nota.items_count, null);
    assert.deepEqual(itens, []);
  }
});

test("lerNota nao consulta nem guarda endereco fora da SEFAZ", async () => {
  for (const base of ["http://192.168.0.1/admin", "https://nfce.gov.br.atacante.com/qrcode"]) {
    const forjado = interpretarQrCode(`${base}?p=${CHAVE}|2|1|1|ABCDEF`);
    assert.ok(forjado);

    const consulta = await lerNota(forjado, false, naoConsultar);
    assert.ok(!consulta.ok);
    assert.equal(consulta.status, 422);
    assert.equal(consulta.podeRegistrarSoChave, true);

    const soChave = await lerNota(forjado, true, naoConsultar);
    assert.ok(soChave.ok);
    assert.equal(soChave.leitura.urlDaConsulta, null);
  }
});

test("lerNota recusa pagina de outra nota e pagina sem itens", async () => {
  const outra = await lerNota(doQr(), false, devolver(pagina({ chave: CHAVE.replace("3526", "3525") })));
  assert.deepEqual(outra, { ok: false, status: 422, erro: "A SEFAZ devolveu uma nota diferente da lida no QR Code" });

  const vazia = await lerNota(doQr(), false, devolver(pagina({ comItens: false })));
  assert.ok(!vazia.ok);
  assert.equal(vazia.status, 422);
  assert.equal(vazia.podeRegistrarSoChave, true);
});

test("lerNota devolve 502 quando a consulta falha e repassa erro inesperado", async () => {
  const falha = await lerNota(doQr(), false, async () => {
    throw new ErroDeConsulta("A SEFAZ não respondeu.", { cause: "timeout" });
  });
  assert.deepEqual(falha, {
    ok: false,
    status: 502,
    erro: "A SEFAZ não respondeu.",
    podeRegistrarSoChave: true,
    causa: "timeout",
  });
  await assert.rejects(lerNota(doQr(), false, naoConsultar), /não devia consultar/);
});

test("resumirNumero nao oferece registrar pela chave", () => {
  const resumo = resumirNumero(77);
  assert.equal(resumo.status, "so_numero");
  assert.equal(resumo.number, 77);
  assert.equal(resumo.podeRegistrarSoChave, false);
});
