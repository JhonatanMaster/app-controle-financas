/**
 * Leva a pessoa ao campo, que pode estar fora da area visivel do dialogo. Espera o proximo quadro
 * porque o campo pode estar voltando para a tela na mesma mudanca.
 */
export function focarCampo(id: string) {
  requestAnimationFrame(() => document.getElementById(id)?.focus());
}
