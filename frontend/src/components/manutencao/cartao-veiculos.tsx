"use client";

import { useState } from "react";
import type { Vehicle, VehiclesResponse } from "@/lib/types";
import { nomeDoVeiculo } from "@/lib/veiculos";
import { Dialogo } from "@/components/dialogo";
import { Badge, Button, Card } from "@/components/ui";

const VISIVEIS_NO_CARTAO = 3;

export function CartaoVeiculos({
  dados,
  onNovo,
  onEditar,
}: {
  dados: VehiclesResponse;
  onNovo: () => void;
  onEditar: (veiculo: Vehicle) => void;
}) {
  const [vendoTodos, setVendoTodos] = useState(false);
  const { vehicles: todos } = dados;
  const ativos = todos.filter((v) => v.active);
  const arquivados = todos.filter((v) => !v.active);
  const noCartao = ativos.slice(0, VISIVEIS_NO_CARTAO);

  const linha = (veiculo: Vehicle) => <LinhaDoVeiculo key={veiculo.id} veiculo={veiculo} dados={dados} onEditar={onEditar} />;

  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-ink">Veículos</h2>
        <Button size="sm" variant="secondary" onClick={onNovo}>
          + Veículo
        </Button>
      </div>

      {noCartao.length > 0 ? (
        <ul className="mt-2 divide-y divide-line">{noCartao.map(linha)}</ul>
      ) : (
        <p className="mt-2 text-sm text-muted">
          {arquivados.length > 0 ? "Todos os veículos estão arquivados." : "Cadastre o carro ou a moto para registrar as manutenções."}
        </p>
      )}

      {todos.length > noCartao.length ? (
        <Button size="sm" variant="ghost" className="mt-1 -ml-3 text-brand-ink" onClick={() => setVendoTodos(true)}>
          Ver todos ({todos.length})
        </Button>
      ) : null}

      {vendoTodos ? (
        <Dialogo titulo="Veículos" onClose={() => setVendoTodos(false)}>
          <ul className="divide-y divide-line">{ativos.map(linha)}</ul>
          {arquivados.length > 0 ? (
            <>
              <h3 className="mt-4 text-sm font-semibold text-muted">Arquivados</h3>
              <ul className="divide-y divide-line">{arquivados.map(linha)}</ul>
            </>
          ) : null}
        </Dialogo>
      ) : null}
    </Card>
  );
}

function LinhaDoVeiculo({
  veiculo,
  dados,
  onEditar,
}: {
  veiculo: Vehicle;
  dados: VehiclesResponse;
  onEditar: (veiculo: Vehicle) => void;
}) {
  const meu = veiculo.created_by === dados.userId;
  const conteudo = (
    <>
      <span className="min-w-0">
        <span className="block truncate font-medium text-ink">{nomeDoVeiculo(veiculo)}</span>
        <span className="block truncate text-xs text-muted">
          {veiculo.model_year} · {veiculo.color}
          {meu ? null : ` · ${veiculo.author_name ?? "Sem nome"}`}
        </span>
      </span>
      {veiculo.active ? null : <Badge>arquivado</Badge>}
    </>
  );

  // So quem cadastrou altera o veiculo, entao o do outro aparece sem parecer tocavel
  if (!meu) return <li className="flex min-h-14 items-center justify-between gap-3 py-2">{conteudo}</li>;
  return (
    <li>
      <button
        type="button"
        onClick={() => onEditar(veiculo)}
        className="flex min-h-14 w-full items-center justify-between gap-3 rounded-lg py-2 text-left hover:bg-surface-2"
      >
        {conteudo}
        <span className="ml-auto shrink-0 text-sm font-medium text-brand-ink">Editar</span>
      </button>
    </li>
  );
}
