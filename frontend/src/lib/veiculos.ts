import type { Vehicle, VehiclesResponse } from "./types";

export function nomeDoVeiculo(veiculo: Pick<Vehicle, "brand" | "model">) {
  return `${veiculo.brand} ${veiculo.model}`;
}

/** Veiculos em que a pessoa pode lancar. No individual o carro do outro pode aparecer, mas so para consulta */
export function veiculosParaLancar(dados: Pick<VehiclesResponse, "shared" | "userId" | "vehicles">) {
  return dados.vehicles.filter((v) => v.active && (dados.shared || v.created_by === dados.userId));
}

const CHAVE_ULTIMO_VEICULO = "cf.ultimoVeiculo";

export function lerUltimoVeiculo(): string | null {
  try {
    return localStorage.getItem(CHAVE_ULTIMO_VEICULO);
  } catch {
    return null;
  }
}

export function guardarUltimoVeiculo(id: string) {
  try {
    localStorage.setItem(CHAVE_ULTIMO_VEICULO, id);
  } catch {
    // storage indisponivel, e a pessoa so escolhe de novo na proxima vez
  }
}
