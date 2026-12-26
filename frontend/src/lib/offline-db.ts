/**
 * Acesso cru ao IndexedDB do navegador, com tres stores, cache para leituras guardadas, outbox para
 * escritas feitas sem sinal e avisos para o que o servidor recusou. Tudo tem dono, porque pessoas da
 * mesma familia usam o mesmo aparelho e nem tudo e compartilhado entre elas. Quem chama deve tratar
 * falhas, porque o storage pode estar indisponivel em janelas privadas ou com dados do site bloqueados.
 */

import { idDoUsuarioSalvo } from "./usuario-salvo";

const NOME_BANCO = "controle-financas";
const VERSAO_BANCO = 2;
const STORE_CACHE = "cache";
const STORE_OUTBOX = "outbox";
const STORE_AVISOS = "avisos";

export type Operacao = {
  seq?: number;
  /** Quem fez. So falta no que ficou de uma versao antiga do app sem dar para saber de quem era */
  userId?: string;
  familyId: string;
  purchaseId: string | null;
  method: "PATCH" | "POST" | "DELETE";
  path: string;
  body: unknown;
  criadoEm: string;
  /** Como a operacao aparece na tela antes de chegar ao servidor */
  previa?: unknown;
};

/** O que a pessoa precisa saber depois do envio. Fica guardado ate ela dizer que entendeu */
export type AvisoDaFila = {
  seq?: number;
  userId: string;
  /** recusada quando nada foi gravado, e nota quando a compra entrou e so a nota ficou de fora */
  tipo: "recusada" | "nota";
  mensagem: string;
  purchaseId: string | null;
  /** O que foi recusado, com a previa, para a pessoa saber o que lancar de novo */
  operacao?: Operacao;
};

/**
 * A primeira versao nao separava pessoas. O dono e quem estava na conta ao abrir a versao nova. Sem
 * ninguem, o cache e apagado, e a fila fica guardada ate alguem dizer que e sua.
 */
function darDonoAoQueExiste(tx: IDBTransaction, dono: string | null) {
  const cache = tx.objectStore(STORE_CACHE);
  const chaves = cache.getAllKeys();
  const valores = cache.getAll();
  valores.onsuccess = () => {
    cache.clear();
    if (dono) chaves.result.forEach((chave, i) => cache.put(valores.result[i], `${dono}:${chave}`));
  };
  if (!dono) return;
  const outbox = tx.objectStore(STORE_OUTBOX);
  const operacoes = outbox.getAll() as IDBRequest<Operacao[]>;
  operacoes.onsuccess = () => operacoes.result.forEach((op) => outbox.put({ ...op, userId: dono }));
}

let bancoPromise: Promise<IDBDatabase> | null = null;

function abrirBanco(): Promise<IDBDatabase> {
  if (!bancoPromise) {
    // Lido ja, porque a resposta da API pode trocar o perfil salvo antes de o banco abrir
    const dono = idDoUsuarioSalvo();
    bancoPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(NOME_BANCO, VERSAO_BANCO);
      req.onupgradeneeded = (e) => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_CACHE)) db.createObjectStore(STORE_CACHE);
        if (!db.objectStoreNames.contains(STORE_OUTBOX)) db.createObjectStore(STORE_OUTBOX, { keyPath: "seq", autoIncrement: true });
        db.createObjectStore(STORE_AVISOS, { keyPath: "seq", autoIncrement: true });
        if (e.oldVersion === 1 && req.transaction) darDonoAoQueExiste(req.transaction, dono);
      };
      req.onsuccess = () => {
        // Deixa outra aba atualizar o banco, em vez de travar a abertura dela
        req.result.onversionchange = () => {
          req.result.close();
          bancoPromise = null;
        };
        resolve(req.result);
      };
      req.onerror = () => reject(req.error);
      // Outra aba ainda usa a versao antiga. Sem isto quem chamou esperaria para sempre
      req.onblocked = () => reject(new Error("Banco do aparelho em uso por outra aba"));
    });
    // Sem isso uma falha pontual ficaria presa para sempre na promise rejeitada
    bancoPromise.catch(() => {
      bancoPromise = null;
    });
  }
  return bancoPromise;
}

function executar<T>(store: string, modo: IDBTransactionMode, operacao: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return abrirBanco().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(store, modo);
        const req = operacao(tx.objectStore(store));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      }),
  );
}

export function lerCache<T>(chave: string): Promise<T | null> {
  return executar<T | undefined>(STORE_CACHE, "readonly", (s) => s.get(chave)).then((valor) => valor ?? null);
}

export function gravarCache(chave: string, valor: unknown): Promise<void> {
  return executar(STORE_CACHE, "readwrite", (s) => s.put(valor, chave)).then(() => undefined);
}

export function adicionarOperacao(operacao: Operacao): Promise<number> {
  return executar<IDBValidKey>(STORE_OUTBOX, "readwrite", (s) => s.add(operacao)).then((seq) => Number(seq));
}

/**
 * @returns As operacoes pendentes de todas as pessoas, na ordem em que foram feitas.
 */
export function listarOperacoes(): Promise<Operacao[]> {
  return executar<Operacao[]>(STORE_OUTBOX, "readonly", (s) => s.getAll());
}

export function removerOperacao(seq: number): Promise<void> {
  return executar(STORE_OUTBOX, "readwrite", (s) => s.delete(seq)).then(() => undefined);
}

/** Tira a operacao da fila e guarda o aviso de uma vez so, para um fechamento no meio nao perder nenhum dos dois */
export async function trocarPorAviso(seq: number, aviso: AvisoDaFila): Promise<void> {
  const db = await abrirBanco();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_OUTBOX, STORE_AVISOS], "readwrite");
    tx.objectStore(STORE_AVISOS).add(aviso);
    tx.objectStore(STORE_OUTBOX).delete(seq);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export function adicionarAviso(aviso: AvisoDaFila): Promise<void> {
  return executar(STORE_AVISOS, "readwrite", (s) => s.add(aviso)).then(() => undefined);
}

export function listarAvisos(): Promise<AvisoDaFila[]> {
  return executar<AvisoDaFila[]>(STORE_AVISOS, "readonly", (s) => s.getAll());
}

export function removerAviso(seq: number): Promise<void> {
  return executar(STORE_AVISOS, "readwrite", (s) => s.delete(seq)).then(() => undefined);
}

/** Entrega a pessoa as operacoes que ficaram sem dono na atualizacao do app, depois que ela confirmou */
export async function assumirOperacoes(operacoes: Operacao[], userId: string): Promise<void> {
  for (const op of operacoes) await executar(STORE_OUTBOX, "readwrite", (s) => s.put({ ...op, userId }));
}

/**
 * Apaga o que e desta pessoa. Usado ao sair da conta para nenhum dado dela ficar no aparelho. O de quem
 * teve a sessao expirada continua, porque a fila dela ainda precisa ser enviada quando voltar.
 */
export async function limparDadosOffline(userId: string): Promise<void> {
  const [operacoes, avisos] = await Promise.all([listarOperacoes(), listarAvisos()]);
  await Promise.all([
    executar(STORE_CACHE, "readwrite", (s) => s.delete(IDBKeyRange.bound(`${userId}:`, `${userId}:\uffff`))),
    ...operacoes.filter((op) => op.userId === userId).map((op) => removerOperacao(op.seq as number)),
    ...avisos.filter((aviso) => aviso.userId === userId).map((aviso) => removerAviso(aviso.seq as number)),
  ]);
}
