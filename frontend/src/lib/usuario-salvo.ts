import type { Me } from "./types";

const ME_KEY = "cf.me";

/**
 * Ultimo /auth/me conhecido, usado quando a API nao responde. Nao guarda token nenhum, a sessao
 * continua apenas nos cookies httpOnly, e so e descartado quando a API confirma que a sessao
 * acabou. Assim abrir o app sem rede nao joga o usuario de volta para o login.
 */
export function lerMeSalvo(): Me | null {
  try {
    const bruto = localStorage.getItem(ME_KEY);
    return bruto ? (JSON.parse(bruto) as Me) : null;
  } catch {
    return null;
  }
}

export function salvarMe(me: Me | null) {
  try {
    if (me) localStorage.setItem(ME_KEY, JSON.stringify(me));
    else localStorage.removeItem(ME_KEY);
  } catch {
    // storage indisponivel
  }
}

/** Dono do que e guardado no aparelho agora. Lido a cada uso, porque outra aba pode ter trocado de conta */
export function idDoUsuarioSalvo(): string | null {
  return lerMeSalvo()?.id ?? null;
}
