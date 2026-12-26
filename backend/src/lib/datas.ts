/**
 * Dia de hoje em Brasilia, para quando o app nao manda a data. O servidor e o banco rodam em UTC, e
 * depois das 21 horas o dia deles ja e o de amanha.
 */
export function hojeEmBrasilia(agora = new Date()): string {
  // O locale en CA escreve ano, mes e dia no mesmo formato do banco
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(agora);
}
