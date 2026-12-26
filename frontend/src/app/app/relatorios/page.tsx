"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useRef, useState } from "react";
import { LISTA_VEICULOS } from "@/lib/offline-cache";
import { erroDoPeriodo } from "@/lib/periods";
import { buscaDoFiltro, lerFiltro, type Filtro } from "@/lib/relatorios";
import type { VehiclesResponse } from "@/lib/types";
import { useFamilyData } from "@/lib/use-family-data";
import { FiltrosDoRelatorio } from "@/components/relatorio/filtros";
import { ResultadoDoRelatorio } from "@/components/relatorio/resultado";
import { PageTitle, Spinner } from "@/components/ui";

export default function RelatoriosPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Relatorios />
    </Suspense>
  );
}

function Relatorios() {
  const params = useSearchParams();
  // O endereco so da o ponto de partida. Lido a cada tecla, ele chegaria atrasado e desfaria a data que
  // a pessoa ainda esta digitando
  const [escolhido, setEscolhido] = useState(() => lerFiltro(params, new Date()));
  const [alturaMinima, setAlturaMinima] = useState(0);
  const resultadoRef = useRef<HTMLDivElement>(null);
  const veiculos = useFamilyData(LISTA_VEICULOS, (raw) => (raw as VehiclesResponse).vehicles).data;

  // Endereco antigo pode trazer um veiculo que ja foi excluido
  const veiculoSumiu = veiculos !== null && !veiculos.some((v) => v.id === escolhido.veiculo);
  const filtro: Filtro = veiculoSumiu ? { ...escolhido, veiculo: null } : escolhido;

  function mudar(mudanca: Partial<Filtro>) {
    const novo = { ...filtro, ...mudanca };
    setAlturaMinima(resultadoRef.current?.offsetHeight ?? 0);
    setEscolhido(novo);
    window.history.replaceState(null, "", buscaDoFiltro(novo));
  }

  return (
    <>
      <PageTitle title="Relatórios" subtitle="Veja o resumo, baixe em PDF ou envie por e-mail." />
      <div className="flex flex-col gap-4">
        <FiltrosDoRelatorio filtro={filtro} veiculos={veiculos ?? []} onMudar={mudar} />
        <div ref={resultadoRef}>
          {erroDoPeriodo(filtro.de, filtro.ate) ? null : (
            <ResultadoDoRelatorio key={buscaDoFiltro(filtro)} filtro={filtro} alturaMinima={alturaMinima} />
          )}
        </div>
      </div>
    </>
  );
}
