"use client";

import { useMemo } from "react";
import { aplicarFilaManutencoes } from "./manutencao-offline";
import type { Operacao } from "./offline-db";
import type { MaintenancesResponse } from "./types";
import { useFamilyData } from "./use-family-data";

/** Manutencoes de um ano, com as que ainda estao na fila por cima do que veio do servidor */
export function useManutencoesDoAno(ano: number, operacoes: Operacao[]) {
  const { data, error, loading } = useFamilyData(`/maintenances?year=${ano}`, (raw) => (raw as MaintenancesResponse).maintenances);
  const manutencoes = useMemo(() => aplicarFilaManutencoes(data ?? [], operacoes, ano), [data, operacoes, ano]);
  return {
    manutencoes,
    carregando: loading,
    // Com algo guardado no aparelho a falha nao importa. Sem nada, dizer que o ano esta vazio seria mentira
    erro: error && data === null ? `Não foi possível carregar as manutenções de ${ano}.` : null,
  };
}
