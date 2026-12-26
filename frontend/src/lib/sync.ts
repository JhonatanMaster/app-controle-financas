import { useEffect, useState } from "react";
import { api, ApiError } from "./api";
import { avisoDaNota, destinoDaFalha, esvaziarFila, operacoesDe } from "./fila";
import {
  adicionarAviso,
  adicionarOperacao,
  assumirOperacoes,
  listarAvisos,
  listarOperacoes,
  removerAviso,
  removerOperacao,
  trocarPorAviso,
  type AvisoDaFila,
  type Operacao,
} from "./offline-db";
import type { Me } from "./types";
import { idDoUsuarioSalvo } from "./usuario-salvo";

/** Disparado quando a fila ou os avisos mudam, para telas e banner atualizarem o que mostram */
export const EVENTO_FILA = "cf:fila";
/** Disparado quando o servidor recebeu uma alteracao, para as telas buscarem os dados de novo */
export const EVENTO_SINCRONIZADO = "cf:sincronizado";

let rodando = false;
let pedidoNovo = false;

function avisar(nome: string) {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(nome));
}

/** Para as telas lerem a fila de novo, por exemplo quando a pessoa da conta muda */
export function avisarFila() {
  avisar(EVENTO_FILA);
}

/** Para as telas buscarem os dados de novo depois de uma alteracao enviada fora da fila */
export function avisarAlteracao() {
  avisar(EVENTO_SINCRONIZADO);
}

async function minhasOperacoes(): Promise<Operacao[]> {
  return operacoesDe(await listarOperacoes(), idDoUsuarioSalvo());
}

/** Guarda o aviso de que a compra foi gravada sem a nota, se a resposta da API trouxer um */
export async function guardarAvisoDaNota(resposta: unknown, purchaseId: string | null): Promise<void> {
  const mensagem = avisoDaNota(resposta);
  const userId = idDoUsuarioSalvo();
  if (!mensagem || !userId) return;
  await adicionarAviso({ userId, tipo: "nota", mensagem, purchaseId }).catch(() => undefined);
  avisarFila();
}

export type NovaOperacao = Omit<Operacao, "seq" | "criadoEm" | "userId">;

/**
 * Executa uma alteracao no servidor. Se nao houver nada pendente e a rede responder, vai direto.
 * Sem rede, ou com a fila ja existente, entra no fim dela para nao furar a ordem.
 *
 * @returns Se a alteracao chegou ao servidor ou ficou na fila do aparelho.
 * @throws ApiError quando o servidor recusa a alteracao com uma regra de negocio.
 */
export async function executarOuEnfileirar(op: NovaOperacao): Promise<"enviada" | "na_fila"> {
  const pendentes = await minhasOperacoes().catch(() => [] as Operacao[]);

  if (pendentes.length === 0) {
    try {
      await guardarAvisoDaNota(await api(op.path, { method: op.method, body: op.body }), op.purchaseId);
      return "enviada";
    } catch (err) {
      if (destinoDaFalha(op.method, err) === "aplicada") return "enviada";
      if (err instanceof ApiError) throw err;
    }
  }

  await adicionarOperacao({ ...op, userId: idDoUsuarioSalvo() ?? undefined, criadoEm: new Date().toISOString() });
  avisar(EVENTO_FILA);
  void sincronizar();
  return "na_fila";
}

/**
 * Envia a fila inteira, na ordem. Chamadas feitas durante um envio viram uma nova passada, para
 * nenhuma operacao ficar parada esperando o proximo gatilho.
 */
export async function sincronizar(): Promise<void> {
  if (rodando) {
    pedidoNovo = true;
    return;
  }
  rodando = true;
  try {
    do {
      pedidoNovo = false;
      // Falha do armazenamento do aparelho para o envio, e o proximo gatilho tenta de novo
      await esvaziarFila({
        usuarioDoAparelho: idDoUsuarioSalvo,
        usuarioDaSessao: async () => (await api<Me>("/auth/me")).id,
        listar: listarOperacoes,
        enviar: (op) => api(op.path, { method: op.method, body: op.body }),
        remover: (op) => removerOperacao(op.seq as number),
        trocarPorAviso: (op, aviso) => trocarPorAviso(op.seq as number, aviso),
        aoAvancar: () => {
          avisar(EVENTO_SINCRONIZADO);
          avisar(EVENTO_FILA);
        },
      }).catch(() => undefined);
    } while (pedidoNovo);
  } finally {
    rodando = false;
    avisar(EVENTO_FILA);
  }
}

export type EstadoSincronizacao = {
  pendentes: number;
  offline: boolean;
  avisos: AvisoDaFila[];
  /** Ficaram de uma versao antiga do app, que nao guardava de quem era cada alteracao */
  semDono: Operacao[];
};

/**
 * Estado da fila para o banner do app. Atualiza sempre que a fila muda ou a rede oscila.
 */
export function useEstadoSincronizacao(): EstadoSincronizacao {
  const [fila, setFila] = useState<Omit<EstadoSincronizacao, "offline">>({ pendentes: 0, avisos: [], semDono: [] });
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    function atualizar() {
      Promise.all([listarOperacoes(), listarAvisos()])
        .then(([operacoes, avisos]) => {
          const usuario = idDoUsuarioSalvo();
          setFila({
            pendentes: operacoesDe(operacoes, usuario).length,
            avisos: avisos.filter((aviso) => aviso.userId === usuario),
            semDono: operacoes.filter((op) => !op.userId),
          });
        })
        .catch(() => undefined);
      setOffline(!navigator.onLine);
    }
    atualizar();
    window.addEventListener(EVENTO_FILA, atualizar);
    window.addEventListener("online", atualizar);
    window.addEventListener("offline", atualizar);
    return () => {
      window.removeEventListener(EVENTO_FILA, atualizar);
      window.removeEventListener("online", atualizar);
      window.removeEventListener("offline", atualizar);
    };
  }, []);

  return { ...fila, offline };
}

/** So os que a pessoa viu, porque outro pode ter chegado enquanto ela lia */
export async function dispensarAvisos(avisos: AvisoDaFila[]) {
  await Promise.all(avisos.map((aviso) => removerAviso(aviso.seq as number)));
  avisarFila();
}

export async function assumirSemDono(operacoes: Operacao[]) {
  const usuario = idDoUsuarioSalvo();
  if (!usuario) return;
  await assumirOperacoes(operacoes, usuario);
  avisarFila();
  void sincronizar();
}

export async function apagarSemDono(operacoes: Operacao[]) {
  await Promise.all(operacoes.map((op) => removerOperacao(op.seq as number)));
  avisarFila();
}

/**
 * Operacoes ainda nao enviadas cujo caminho comeca pelo prefixo informado, na ordem em que foram
 * feitas. Serve a telas de recursos que nao sao compra, como os abastecimentos.
 */
export function useOperacoesPorCaminho(prefixo: string | undefined): Operacao[] {
  const [operacoes, setOperacoes] = useState<Operacao[]>([]);

  useEffect(() => {
    if (!prefixo) return;
    const caminhoBase = prefixo;
    function atualizar() {
      minhasOperacoes()
        .then((lista) => setOperacoes(lista.filter((op) => op.path.startsWith(caminhoBase))))
        .catch(() => undefined);
    }
    atualizar();
    window.addEventListener(EVENTO_FILA, atualizar);
    return () => window.removeEventListener(EVENTO_FILA, atualizar);
  }, [prefixo]);

  return operacoes;
}

/**
 * Operacoes ainda nao enviadas de uma compra, na ordem em que foram feitas.
 */
export function useOperacoesDaCompra(purchaseId: string | undefined): Operacao[] {
  const [operacoes, setOperacoes] = useState<Operacao[]>([]);

  useEffect(() => {
    if (!purchaseId) return;
    function atualizar() {
      minhasOperacoes()
        .then((lista) => setOperacoes(lista.filter((op) => op.purchaseId === purchaseId)))
        .catch(() => undefined);
    }
    atualizar();
    window.addEventListener(EVENTO_FILA, atualizar);
    return () => window.removeEventListener(EVENTO_FILA, atualizar);
  }, [purchaseId]);

  return operacoes;
}
