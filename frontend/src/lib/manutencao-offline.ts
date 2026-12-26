import type { Operacao } from "./offline-db";
import type { Maintenance } from "./types";

/** Manutencao como aparece no calendario, que pode ainda estar so neste aparelho */
export type ManutencaoNaTela = Maintenance & { pendente?: boolean };

/**
 * Aplica sobre as manutencoes de um ano as operacoes que ainda estao na fila, para o calendario mostrar
 * o que a pessoa ja registrou ou apagou sem sinal. Quando a fila envia cada operacao, o ano e buscado
 * de novo e a sobreposicao some sozinha.
 *
 * Cada efeito e idempotente, porque a operacao pode ja ter sido aplicada no servidor quando a fila ainda
 * a guarda, por exemplo se a resposta se perdeu. Registro so entra se o id ainda nao existe.
 */
export function aplicarFilaManutencoes(manutencoes: Maintenance[], operacoes: Operacao[], ano: number): ManutencaoNaTela[] {
  let atual: ManutencaoNaTela[] = [...manutencoes];

  for (const op of operacoes) {
    if (op.method === "POST" && op.previa) {
      const previa = op.previa as Maintenance;
      if (previa.maintenance_date.startsWith(`${ano}-`) && !atual.some((m) => m.id === previa.id)) {
        // Na frente, como o registro mais recente do dia, que e a ordem da API
        atual = [{ ...previa, pendente: true }, ...atual];
      }
    } else if (op.method === "DELETE") {
      const id = op.path.split("/").pop();
      atual = atual.filter((m) => m.id !== id);
    }
  }

  return atual.sort((a, b) => b.maintenance_date.localeCompare(a.maintenance_date));
}

/** Anos das manutencoes na fila, para o calendario chegar ate elas */
export function anosNaFila(operacoes: Operacao[]): number[] {
  return operacoes
    .filter((op) => op.method === "POST" && op.previa)
    .map((op) => Number((op.previa as Maintenance).maintenance_date.slice(0, 4)));
}
