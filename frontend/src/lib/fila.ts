import { ApiError } from "./api";
import { formatBRL, formatDate, formatQty } from "./format";
import type { AvisoDaFila, Operacao } from "./offline-db";
import type { FuelFill, Maintenance, PurchaseItem } from "./types";

export function operacoesDe(operacoes: Operacao[], userId: string | null): Operacao[] {
  return userId ? operacoes.filter((op) => op.userId === userId) : [];
}

/**
 * O que fazer com a operacao depois de uma falha no envio.
 *
 * O 409 conta como aplicada. Nos casos usados aqui ele so aparece quando a operacao ja entrou numa
 * tentativa anterior, cuja resposta se perdeu, por exemplo finalizar duas vezes. O 404 ao excluir diz o
 * mesmo, que o registro ja nao existe.
 */
export function destinoDaFalha(method: Operacao["method"], err: unknown): "aplicada" | "recusada" | "tentar_depois" {
  // Quando o erro nao vem da API, a requisicao nem chegou a uma resposta, ou seja, nao ha rede
  if (!(err instanceof ApiError)) return "tentar_depois";
  if (err.status === 409 || (method === "DELETE" && err.status === 404)) return "aplicada";
  // Sessao expirada, excesso de pedidos e erro do servidor passam. O resto nao muda ao reenviar
  if (err.status === 401 || err.status === 429 || err.status >= 500) return "tentar_depois";
  return "recusada";
}

/** Aviso de que a compra foi gravada sem a nota, quando a resposta traz um */
export function avisoDaNota(resposta: unknown): string | null {
  const aviso = (resposta as { avisoNota?: unknown } | null | undefined)?.avisoNota;
  return typeof aviso === "string" ? aviso : null;
}

/** Acesso ao aparelho e a rede, separado para a ordem de envio poder ser testada sem navegador */
export type PortasDaFila = {
  usuarioDoAparelho: () => string | null;
  /** Quem a API reconhece pelos cookies */
  usuarioDaSessao: () => Promise<string>;
  listar: () => Promise<Operacao[]>;
  enviar: (op: Operacao) => Promise<unknown>;
  remover: (op: Operacao) => Promise<void>;
  /** Tira da fila e deixa o aviso no lugar */
  trocarPorAviso: (op: Operacao, aviso: AvisoDaFila) => Promise<void>;
  aoAvancar: () => void;
};

/**
 * Envia a fila de quem esta na conta, na ordem, ate acabar ou faltar rede. O que e de outra pessoa nao
 * sai, e antes do primeiro envio a API confirma de quem e a sessao, porque outra aba pode ter trocado.
 */
export async function esvaziarFila(portas: PortasDaFila): Promise<void> {
  let confirmado: string | null = null;

  for (;;) {
    const operacoes = await portas.listar();
    const usuario = portas.usuarioDoAparelho();
    const proxima = operacoesDe(operacoes, usuario)[0];
    if (!usuario || !proxima) return;
    if (confirmado !== usuario) {
      if ((await portas.usuarioDaSessao().catch(() => null)) !== usuario) return;
      confirmado = usuario;
      continue;
    }

    const avisar = (tipo: AvisoDaFila["tipo"], mensagem: string) =>
      portas.trocarPorAviso(proxima, { userId: usuario, tipo, mensagem, purchaseId: proxima.purchaseId, operacao: proxima });
    let semNota: string | null = null;
    try {
      semNota = avisoDaNota(await portas.enviar(proxima));
    } catch (err) {
      const destino = destinoDaFalha(proxima.method, err);
      if (destino === "tentar_depois") return;
      if (destino === "recusada") {
        await avisar("recusada", (err as ApiError).message);
        portas.aoAvancar();
        continue;
      }
    }
    if (semNota) await avisar("nota", semNota);
    else await portas.remover(proxima);
    portas.aoAvancar();
  }
}

/** Resumo do que a pessoa tinha feito, para ela reconhecer e lancar de novo */
export function descreverOperacao(op: Operacao): string {
  const juntar = (...partes: (string | null | undefined)[]) => partes.filter(Boolean).join(" · ");
  const excluindo = op.method === "DELETE";

  if (op.path.includes("/maintenances")) {
    const m = op.previa as Maintenance | undefined;
    const nome = excluindo ? "Exclusão de manutenção" : "Manutenção";
    return m ? juntar(`${nome}: ${m.services.join(", ")}`, formatDate(m.maintenance_date), formatBRL(m.value)) : nome;
  }
  if (op.path.includes("/fuel")) {
    const f = op.previa as FuelFill | undefined;
    const nome = excluindo ? "Exclusão de abastecimento" : "Abastecimento";
    return f
      ? juntar(`${nome}: ${f.fuel_type === "alcool" ? "Álcool" : "Gasolina"}`, f.station_name, formatDate(f.fill_date), formatBRL(f.value))
      : nome;
  }
  if (op.path.endsWith("/finalize")) {
    const { totalValue, notaFiscal } = (op.body ?? {}) as { totalValue?: number; notaFiscal?: string };
    return juntar("Finalização da compra", totalValue === undefined ? null : formatBRL(totalValue), notaFiscal ? `nota ${notaFiscal}` : null);
  }
  const item = op.previa as PurchaseItem | undefined;
  return item ? `Item da compra: ${item.item_name}, quantidade ${formatQty(item.quantity)}` : "Alteração em item da compra";
}
