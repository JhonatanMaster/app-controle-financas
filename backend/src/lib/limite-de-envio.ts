/**
 * Limite de relatorios enviados por email, por pessoa.
 *
 * O destinatario pode ser qualquer endereco, entao sem limite uma conta usaria o remetente do app para
 * encher a caixa de alguem e queimar a reputacao do dominio.
 *
 * O envio e contado antes de acontecer, para varios pedidos ao mesmo tempo nao passarem juntos. Quando
 * ele falha a vaga volta, porque a pessoa nao tem culpa de o Resend estar fora. A tentativa, porem,
 * continua contada num teto proprio e maior, senao quem provoca falhas de proposito insistiria sem fim.
 *
 * O estado mora na memoria do processo, como o bloqueio de login, e reiniciar a API zera a contagem.
 */

const HORA_MS = 60 * 60 * 1000;
const DIA_MS = 24 * HORA_MS;

export const MAXIMO_POR_HORA = 10;
export const MAXIMO_POR_DIA = 30;
export const MAXIMO_DE_TENTATIVAS_POR_HORA = 20;

export type Envio = { em: number; falhou: boolean };

const enviosPorUsuario = new Map<string, Envio[]>();

/** Quando o mais antigo dos que ocupam o limite sai da janela, ou null se ainda ha vaga */
function liberaEm(envios: Envio[], maximo: number, janelaMs: number, agora: number): number | null {
  const naJanela = envios.filter((envio) => envio.em > agora - janelaMs);
  return naJanela.length < maximo ? null : naJanela[naJanela.length - maximo].em + janelaMs;
}

function espera(ms: number): string {
  const minutos = Math.max(1, Math.ceil(ms / 60_000));
  if (minutos < 60) return minutos === 1 ? "1 minuto" : `${minutos} minutos`;
  const horas = Math.ceil(minutos / 60);
  return horas === 1 ? "1 hora" : `${horas} horas`;
}

/** Ocupa uma vaga de envio, ou devolve a mensagem para a pessoa quando nao ha nenhuma */
export function reservarEnvio(
  userId: string,
  agora = Date.now(),
): { ok: true; envio: Envio } | { ok: false; erro: string } {
  const envios = (enviosPorUsuario.get(userId) ?? []).filter((envio) => envio.em > agora - DIA_MS);
  const feitos = envios.filter((envio) => !envio.falhou);

  const limites: [liberaEm: number | null, motivo: string][] = [
    [liberaEm(feitos, MAXIMO_POR_DIA, DIA_MS, agora), `Você já enviou ${MAXIMO_POR_DIA} relatórios nas últimas 24 horas`],
    [liberaEm(feitos, MAXIMO_POR_HORA, HORA_MS, agora), `Você já enviou ${MAXIMO_POR_HORA} relatórios na última hora`],
    [liberaEm(envios, MAXIMO_DE_TENTATIVAS_POR_HORA, HORA_MS, agora), "Muitas tentativas de envio na última hora"],
  ];
  for (const [quando, motivo] of limites) {
    if (quando !== null) return { ok: false, erro: `${motivo}. Tente de novo em ${espera(quando - agora)}.` };
  }

  const envio = { em: agora, falhou: false };
  enviosPorUsuario.set(userId, [...envios, envio]);
  return { ok: true, envio };
}

/** Devolve a vaga de um envio que nao aconteceu. A tentativa continua contada */
export function devolverEnvio(envio: Envio) {
  envio.falhou = true;
}

// O unref deixa o processo encerrar normalmente mesmo com o timer ativo
setInterval(() => {
  const limite = Date.now() - DIA_MS;
  for (const [userId, envios] of enviosPorUsuario) {
    if (envios.every((envio) => envio.em <= limite)) enviosPorUsuario.delete(userId);
  }
}, HORA_MS).unref();
