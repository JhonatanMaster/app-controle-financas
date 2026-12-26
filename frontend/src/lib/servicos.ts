import type { MaintenanceService } from "./types";

export const MAXIMO_DE_SERVICOS = 30;
const TAMANHO_DO_NOME = 80;
const MAXIMO_DE_SUGESTOES = 5;

/** Mesma chave que o banco usa para reconhecer o servico escrito com outra acentuacao ou maiusculas */
export function chaveDoServico(nome: string) {
  return nome
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Sugestoes para o que a pessoa esta digitando, sem as que ela ja escolheu. A lista chega do mais usado
 * para o menos, e quem comeca com o texto vem antes de quem so o contem.
 */
export function sugerirServicos(conhecidos: MaintenanceService[], texto: string, escolhidos: string[]): string[] {
  const jaEscolhidos = new Set(escolhidos.map(chaveDoServico));
  const busca = chaveDoServico(texto);
  const livres = conhecidos.filter((s) => !jaEscolhidos.has(s.name_key) && s.name_key.includes(busca));
  const comecam = livres.filter((s) => s.name_key.startsWith(busca));
  const contem = livres.filter((s) => !s.name_key.startsWith(busca));
  return [...comecam, ...contem].slice(0, MAXIMO_DE_SUGESTOES).map((s) => s.name);
}

/** Se vale oferecer o texto como servico novo, ou seja, se nao ha nenhum igual conhecido ou escolhido */
export function ehServicoNovo(conhecidos: MaintenanceService[], texto: string, escolhidos: string[]) {
  const chave = chaveDoServico(texto);
  if (!chave) return false;
  return !conhecidos.some((s) => s.name_key === chave) && !escolhidos.some((nome) => chaveDoServico(nome) === chave);
}

/**
 * Acrescenta os nomes a lista. Um nome ja conhecido entra como foi escrito antes, para o mesmo servico
 * nao aparecer de dois jeitos.
 */
export function juntarServicos(escolhidos: string[], novos: string[], conhecidos: MaintenanceService[]) {
  const servicos = [...escolhidos];
  let repetido = false;
  for (const novo of novos) {
    const nome = novo.replace(/\s+/g, " ").trim().slice(0, TAMANHO_DO_NOME).trim();
    const chave = chaveDoServico(nome);
    if (!chave) continue;
    if (servicos.some((s) => chaveDoServico(s) === chave)) repetido = true;
    else servicos.push(conhecidos.find((s) => s.name_key === chave)?.name ?? nome);
  }
  return { servicos, repetido };
}
