import { ApiError } from "./api";
import type { PreviaDaNota } from "./types";

/** O que vai para a API ao salvar. Ela usa a leitura que ja fez na previa, e nunca itens vindos daqui */
export type NotaParaEnviar = { conteudo: string; apenasChave: boolean };

export type NotaLida = { previa: PreviaDaNota; envio: NotaParaEnviar };

export type FalhaDaNota = {
  mensagem: string;
  /** Presentes quando a nota ja esta registrada e a pessoa pode ver onde */
  purchaseId?: string;
  maintenanceId?: string;
  podeSeguirSoComChave: boolean;
  /** O registro que a pessoa tentava salvar ja tinha entrado numa tentativa cuja resposta se perdeu */
  jaRegistrada?: boolean;
};

export function lerFalhaDaNota(err: unknown): FalhaDaNota {
  if (!(err instanceof ApiError)) {
    return { mensagem: "Sem conexão. A nota precisa de internet, porque os dados vêm da SEFAZ.", podeSeguirSoComChave: false };
  }
  const texto = (campo: string) => (typeof err.data?.[campo] === "string" ? (err.data[campo] as string) : undefined);
  if (err.status === 422 && err.data?.jaRegistrada === true) {
    return { mensagem: err.message, maintenanceId: texto("id"), podeSeguirSoComChave: false, jaRegistrada: true };
  }
  return {
    mensagem: err.message,
    purchaseId: err.status === 409 ? texto("purchaseId") : undefined,
    maintenanceId: err.status === 409 ? texto("maintenanceId") : undefined,
    podeSeguirSoComChave: err.data?.podeRegistrarSoChave === true,
  };
}
