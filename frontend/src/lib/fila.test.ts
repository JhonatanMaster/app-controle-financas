import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "./api";
import { descreverOperacao, destinoDaFalha, esvaziarFila, operacoesDe, type PortasDaFila } from "./fila";
import { chaveDoCache } from "./offline-cache";
import type { AvisoDaFila, Operacao } from "./offline-db";

const op = (seq: number, campos: Partial<Operacao> = {}): Operacao => ({
  seq,
  userId: "ana",
  familyId: "f1",
  purchaseId: null,
  method: "POST",
  path: "/families/f1/fuel",
  body: undefined,
  criadoEm: "2026-10-12T12:00:00Z",
  ...campos,
});

/** Aparelho e API de mentira. A resposta de cada envio e dada pelo seq, e sem resposta ele da certo */
function aparelho(fila: Operacao[], respostas: Record<number, unknown> = {}, sessao = "ana") {
  const estado = { fila: [...fila], avisos: [] as AvisoDaFila[], enviadas: [] as number[], usuario: "ana" as string | null };
  const tirar = (o: Operacao) => {
    estado.fila = estado.fila.filter((x) => x.seq !== o.seq);
  };
  const portas: PortasDaFila = {
    usuarioDoAparelho: () => estado.usuario,
    usuarioDaSessao: async () => sessao,
    listar: async () => estado.fila,
    enviar: async (o) => {
      estado.enviadas.push(o.seq as number);
      const resposta = respostas[o.seq as number];
      if (resposta instanceof Error) throw resposta;
      return resposta;
    },
    remover: async (o) => tirar(o),
    trocarPorAviso: async (o, aviso) => {
      tirar(o);
      estado.avisos.push(aviso);
    },
    aoAvancar: () => undefined,
  };
  return { estado, portas };
}

const seqs = (fila: Operacao[]) => fila.map((o) => o.seq);

test("um envio que da certo nao apaga o aviso do que foi recusado antes, e os avisos se acumulam", async () => {
  const { estado, portas } = aparelho([op(1), op(2), op(3), op(4)], {
    1: new ApiError(400, "Veículo arquivado"),
    3: new ApiError(422, "Esta nota já foi registrada"),
  });
  await esvaziarFila(portas);
  assert.deepEqual(estado.enviadas, [1, 2, 3, 4]);
  assert.deepEqual(estado.fila, []);
  assert.deepEqual(estado.avisos.map((a) => [a.tipo, a.mensagem, a.operacao?.seq]), [
    ["recusada", "Veículo arquivado", 1],
    ["recusada", "Esta nota já foi registrada", 3],
  ]);
});

test("excluir o que ja nao existe conta como feito, e 404 no resto e recusa", () => {
  assert.equal(destinoDaFalha("DELETE", new ApiError(404, "")), "aplicada");
  assert.equal(destinoDaFalha("POST", new ApiError(404, "")), "recusada");
  assert.equal(destinoDaFalha("POST", new ApiError(409, "")), "aplicada");
});

test("falta de rede, sessao expirada, excesso de pedidos e erro do servidor esperam a proxima tentativa", async () => {
  for (const erro of [new TypeError("Failed to fetch"), new ApiError(401, ""), new ApiError(429, ""), new ApiError(503, "")]) {
    const { estado, portas } = aparelho([op(1), op(2)], { 1: erro });
    await esvaziarFila(portas);
    assert.deepEqual(seqs(estado.fila), [1, 2]);
    assert.deepEqual(estado.enviadas, [1]);
    assert.deepEqual(estado.avisos, []);
  }
});

test("a compra gravada sem a nota sai da fila e deixa o aviso", async () => {
  const { estado, portas } = aparelho([op(1, { purchaseId: "c1" })], { 1: { purchase: {}, avisoNota: "A nota não foi salva" } });
  await esvaziarFila(portas);
  assert.deepEqual(estado.fila, []);
  assert.deepEqual(estado.avisos.map((a) => [a.tipo, a.purchaseId]), [["nota", "c1"]]);
});

test("so sai a fila de quem esta na conta, e a dos outros continua guardada", async () => {
  const { estado, portas } = aparelho([op(1, { userId: "bia" }), op(2), op(3, { userId: undefined })]);
  await esvaziarFila(portas);
  assert.deepEqual(estado.enviadas, [2]);
  assert.deepEqual(seqs(estado.fila), [1, 3]);
  assert.deepEqual(operacoesDe(estado.fila, null), []);
});

test("nada sai quando os cookies sao de outra pessoa", async () => {
  const { estado, portas } = aparelho([op(1)], {}, "bia");
  await esvaziarFila(portas);
  assert.deepEqual(estado.enviadas, []);
  assert.deepEqual(seqs(estado.fila), [1]);
});

test("trocar de conta no meio do envio interrompe a fila", async () => {
  const { estado, portas } = aparelho([op(1), op(2), op(3, { userId: "bia" })]);
  const remover = portas.remover;
  portas.remover = async (o) => {
    await remover(o);
    estado.usuario = "bia";
  };
  await esvaziarFila(portas);
  assert.deepEqual(estado.enviadas, [1]);
  assert.deepEqual(seqs(estado.fila), [2, 3]);
});

test("a mesma rota tem um cache para cada pessoa, e nenhum sem pessoa", () => {
  assert.notEqual(chaveDoCache("ana", "f1", "/vehicles"), chaveDoCache("bia", "f1", "/vehicles"));
  assert.equal(chaveDoCache(null, "f1", "/vehicles"), null);
});

test("a descricao traz servico ou posto, data e valor", () => {
  const semEspacoRigido = (texto: string) => texto.replace(/\u00a0/g, " ");
  const manutencao = { services: ["Troca de óleo", "Filtro"], maintenance_date: "2026-10-12", value: 350.5 };
  assert.equal(
    semEspacoRigido(descreverOperacao(op(1, { path: "/families/f1/maintenances", previa: manutencao }))),
    "Manutenção: Troca de óleo, Filtro · 12/10/2026 · R$ 350,50",
  );
  assert.equal(
    semEspacoRigido(descreverOperacao(op(1, { previa: { fuel_type: "alcool", station_name: "Shell", fill_date: "2026-10-12", value: 90 } }))),
    "Abastecimento: Álcool · Shell · 12/10/2026 · R$ 90,00",
  );
  // Operacao guardada por uma versao que ainda nao levava a previa
  assert.equal(descreverOperacao(op(1, { method: "DELETE", path: "/families/f1/maintenances/m1" })), "Exclusão de manutenção");
});
