/**
 * Notas lidas na previa da manutencao, guardadas ate a pessoa salvar.
 *
 * Ao salvar, o aplicativo manda de novo so o conteudo do QR Code, e a API usa o que ela mesma leu.
 * Assim ninguem grava itens ou total diferentes dos da SEFAZ, e a mesma nota nao e consultada duas
 * vezes em seguida. A chave inclui a pessoa e a familia para uma nota nunca servir a outra conta.
 *
 * O estado fica na memoria do processo, como a fila do relay. Perder uma previa num reinicio, ou por
 * causa do teto, so faz a API consultar de novo.
 */
import type { LeituraDaNota } from "./leitura-da-nota.js";

export const VALIDADE_DA_PREVIA_MS = 15 * 60 * 1000;
const MAXIMO_DE_PREVIAS = 50;
// A pagina guardada pode passar de 1 MB, entao o teto em numero sozinho nao protegeria a memoria
const MAXIMO_DE_CARACTERES = 20_000_000;

export type DonoDaPrevia = { userId: string; familyId: string; chave: string };

type Previa = { leitura: LeituraDaNota; tamanho: number; expiraEm: number };

export class PreviasDeNota {
  // O Map mantem a ordem de insercao, entao a primeira entrada e sempre a mais antiga
  private readonly previas = new Map<string, Previa>();
  private tamanhoTotal = 0;

  constructor(
    private readonly maximo = MAXIMO_DE_PREVIAS,
    private readonly maximoDeCaracteres = MAXIMO_DE_CARACTERES,
  ) {}

  guardar(dono: DonoDaPrevia, leitura: LeituraDaNota, agora = Date.now()) {
    const chave = chaveDo(dono);
    this.remover(chave);

    const tamanho = leitura.html?.length ?? 0;
    if (tamanho > this.maximoDeCaracteres) return;
    this.previas.set(chave, { leitura, tamanho, expiraEm: agora + VALIDADE_DA_PREVIA_MS });
    this.tamanhoTotal += tamanho;

    for (const antiga of this.previas.keys()) {
      if (this.previas.size <= this.maximo && this.tamanhoTotal <= this.maximoDeCaracteres) break;
      this.remover(antiga);
    }
  }

  buscar(dono: DonoDaPrevia, agora = Date.now()): LeituraDaNota | null {
    const previa = this.previas.get(chaveDo(dono));
    return previa && previa.expiraEm > agora ? previa.leitura : null;
  }

  descartar(dono: DonoDaPrevia) {
    this.remover(chaveDo(dono));
  }

  limparVencidas(agora = Date.now()) {
    for (const [chave, previa] of this.previas) {
      if (previa.expiraEm <= agora) this.remover(chave);
    }
  }

  get quantidade() {
    return this.previas.size;
  }

  private remover(chave: string) {
    const previa = this.previas.get(chave);
    if (!previa) return;
    this.previas.delete(chave);
    this.tamanhoTotal -= previa.tamanho;
  }
}

function chaveDo({ userId, familyId, chave }: DonoDaPrevia) {
  return `${userId}|${familyId}|${chave}`;
}

export const previasDeNota = new PreviasDeNota();

// O unref deixa o processo encerrar normalmente mesmo com o timer ativo
setInterval(() => previasDeNota.limparVencidas(), 60 * 1000).unref();
