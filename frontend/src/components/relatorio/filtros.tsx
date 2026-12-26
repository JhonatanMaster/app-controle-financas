"use client";

import { erroDoPeriodo, periodoDoAtalho, type AtalhoDePeriodo } from "@/lib/periods";
import type { Filtro, TipoDeRelatorio } from "@/lib/relatorios";
import type { Vehicle } from "@/lib/types";
import { nomeDoVeiculo } from "@/lib/veiculos";
import { Card, Input, Select } from "@/components/ui";

const TIPOS: { valor: TipoDeRelatorio; nome: string; descricao: string }[] = [
  { valor: "total", nome: "Custo total", descricao: "Compras, combustível e manutenção" },
  { valor: "manutencao", nome: "Custo de manutenção", descricao: "Todos os veículos ou um deles" },
  { valor: "combustivel", nome: "Custo de combustível", descricao: "Total e por tipo" },
];

const ATALHOS: { valor: AtalhoDePeriodo; nome: string }[] = [
  { valor: "mes_anterior", nome: "Mês anterior" },
  { valor: "este_mes", nome: "Este mês" },
  { valor: "tres_meses", nome: "3 meses" },
];

export function FiltrosDoRelatorio({
  filtro,
  veiculos,
  onMudar,
}: {
  filtro: Filtro;
  veiculos: Vehicle[];
  onMudar: (mudanca: Partial<Filtro>) => void;
}) {
  const erro = erroDoPeriodo(filtro.de, filtro.ate);
  const hoje = new Date();

  return (
    <div className="flex flex-col gap-4">
      <fieldset className="min-w-0">
        <legend className="mb-1.5 text-sm font-medium text-ink">Tipo de relatório</legend>
        <div className="grid gap-2 lg:grid-cols-3">
          {TIPOS.map(({ valor, nome, descricao }) => (
            <label
              key={valor}
              className="flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3 shadow-sm has-checked:border-brand has-checked:bg-brand-soft has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand-ink"
            >
              <input
                type="radio"
                name="tipo"
                value={valor}
                checked={filtro.tipo === valor}
                onChange={() => onMudar({ tipo: valor })}
                className="h-5 w-5 shrink-0 accent-brand outline-none"
              />
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-ink">{nome}</span>
                <span className="block text-xs text-muted">{descricao}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <Card className="flex flex-col gap-3">
        <div role="group" aria-label="Atalhos de período" className="flex flex-wrap gap-2">
          {ATALHOS.map(({ valor, nome }) => {
            const periodo = periodoDoAtalho(valor, hoje);
            const ativo = periodo.de === filtro.de && periodo.ate === filtro.ate;
            return (
              <button
                key={valor}
                type="button"
                aria-pressed={ativo}
                onClick={() => onMudar(periodo)}
                className={`min-h-11 flex-1 rounded-xl border px-2 text-sm font-medium whitespace-nowrap sm:flex-none sm:px-4 ${
                  ativo ? "border-brand bg-brand-soft text-brand-ink" : "border-line text-ink hover:bg-surface-2"
                }`}
              >
                {nome}
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-2 gap-3 lg:max-w-md">
          {(["de", "ate"] as const).map((campo) => (
            <Input
              key={campo}
              label={campo === "de" ? "De" : "Até"}
              name={campo}
              type="date"
              value={filtro[campo]}
              onChange={(e) => onMudar({ [campo]: e.target.value })}
              error={erro?.campo === campo ? erro.mensagem : undefined}
              aria-invalid={erro?.campo === campo}
            />
          ))}
        </div>
        {filtro.tipo === "manutencao" ? (
          <div className="lg:max-w-md">
            <Select
              label="Veículo"
              name="veiculo"
              value={filtro.veiculo ?? ""}
              onChange={(e) => onMudar({ veiculo: e.target.value || null })}
            >
              <option value="">Todos os veículos</option>
              {veiculos.map((v) => (
                <option key={v.id} value={v.id}>
                  {nomeDoVeiculo(v)} {v.model_year}
                  {v.active ? "" : " (arquivado)"}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
      </Card>
    </div>
  );
}
