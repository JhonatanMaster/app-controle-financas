"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { focarCampo } from "@/lib/focar-campo";
import { formatBRL } from "@/lib/format";
import { LISTA_SERVICOS } from "@/lib/offline-cache";
import { lerFalhaDaNota, type FalhaDaNota, type NotaLida } from "@/lib/nota-da-manutencao";
import { toIsoDate } from "@/lib/periods";
import { juntarServicos, MAXIMO_DE_SERVICOS } from "@/lib/servicos";
import { executarOuEnfileirar, useEstadoSincronizacao } from "@/lib/sync";
import type { Maintenance, MaintenanceService, VehiclesResponse } from "@/lib/types";
import { useFamilyData } from "@/lib/use-family-data";
import { guardarUltimoVeiculo, lerUltimoVeiculo, nomeDoVeiculo, veiculosParaLancar } from "@/lib/veiculos";
import { Dialogo } from "@/components/dialogo";
import { CampoServicos } from "@/components/manutencao/campo-servicos";
import { ConfirmarDescarte } from "@/components/manutencao/confirmacao";
import { AvisoDaFalha, LeituraDaNota, ResumoDaNota } from "@/components/manutencao/nota-da-manutencao";
import { Alert, Button, Input, InputMoeda, Select } from "@/components/ui";

// Mesmo teto da API
const VALOR_MAXIMO = 1_000_000;

type Erros = { veiculo?: string; servicos?: string; data?: string; valor?: string };

// O id de cada campo na tela, na ordem em que aparecem, para o foco ir ao primeiro com erro
const CAMPOS: Record<keyof Erros, string> = {
  veiculo: "manutencao-veiculo",
  servicos: "manutencao-servicos",
  data: "manutencao-data",
  valor: "manutencao-valor",
};

/** Registro e edicao da manutencao. A nota so entra aqui no registro, e depois ela e tratada no detalhe */
export function ManutencaoDialogo({
  familyId,
  dados,
  manutencao,
  dataInicial,
  veiculoInicial,
  onClose,
  onSalva,
}: {
  familyId: string;
  dados: VehiclesResponse;
  /** Presente na edicao */
  manutencao?: Pick<Maintenance, "id" | "maintenance_date" | "value" | "vehicle" | "services">;
  dataInicial?: string;
  veiculoInicial?: string;
  onClose: () => void;
  onSalva: (data: string, destino: "enviada" | "na_fila") => void;
}) {
  const hoje = toIsoDate(new Date());
  const { offline } = useEstadoSincronizacao();
  const servicosUsados = useFamilyData(LISTA_SERVICOS, (raw) => (raw as { services: MaintenanceService[] }).services);
  const conhecidos = servicosUsados.data ?? [];

  // O veiculo da manutencao antiga continua escolhido mesmo arquivado
  const doVeiculo = manutencao ? dados.vehicles.find((v) => v.id === manutencao.vehicle.id) : undefined;
  const disponiveis = veiculosParaLancar(dados);
  const veiculos = doVeiculo && !disponiveis.includes(doVeiculo) ? [doVeiculo, ...disponiveis] : disponiveis;

  const [veiculoId, setVeiculoId] = useState(() => {
    if (manutencao) return manutencao.vehicle.id;
    if (veiculoInicial) return veiculoInicial;
    if (veiculos.length === 1) return veiculos[0].id;
    const ultimo = lerUltimoVeiculo();
    return veiculos.some((v) => v.id === ultimo) ? (ultimo as string) : "";
  });
  const [servicos, setServicos] = useState<string[]>(manutencao?.services ?? []);
  const [textoDoServico, setTextoDoServico] = useState("");
  const [data, setData] = useState(manutencao?.maintenance_date ?? dataInicial ?? hoje);
  const [valor, setValor] = useState<number | null>(manutencao?.value ?? null);
  const [nota, setNota] = useState<NotaLida | null>(null);
  // O que a pessoa informou de proposito nao e trocado pelo que vem na nota
  const [escolheuData, setEscolheuData] = useState(!!dataInicial);
  const [digitouValor, setDigitouValor] = useState(false);

  // Gerado uma vez so, para a segunda tentativa depois de uma queda de sinal nao duplicar o registro
  const [idNovo] = useState(() => crypto.randomUUID());
  const [tela, setTela] = useState<"formulario" | "nota">("formulario");
  const [mexeu, setMexeu] = useState(false);
  const [descartando, setDescartando] = useState(false);
  const [erros, setErros] = useState<Erros>({});
  const [falha, setFalha] = useState<string | null>(null);
  const [falhaDaNota, setFalhaDaNota] = useState<FalhaDaNota | null>(null);
  const [salvando, setSalvando] = useState(false);

  function mudou(campo: keyof Erros) {
    setMexeu(true);
    setErros((atual) => ({ ...atual, [campo]: undefined }));
  }

  function usarNota(lida: NotaLida) {
    const { totalValue, date } = lida.previa;
    setNota(lida);
    setMexeu(true);
    setFalhaDaNota(null);
    if (totalValue !== null && !digitouValor) {
      setValor(totalValue);
      setErros((atual) => ({ ...atual, valor: undefined }));
    }
    if (date && date <= hoje && !escolheuData) {
      setData(date);
      setErros((atual) => ({ ...atual, data: undefined }));
    }
    setTela("formulario");
    if (totalValue === null) focarCampo(CAMPOS.valor);
  }

  function tirarNota() {
    setNota(null);
    setFalhaDaNota(null);
    if (!digitouValor) setValor(null);
    if (!escolheuData) setData(hoje);
  }

  async function salvar(apenasChave = false) {
    // O texto que ficou no campo sem Enter tambem conta como servico
    const { servicos: lista } = juntarServicos(servicos, [textoDoServico], conhecidos);
    const encontrados: Erros = {
      veiculo: veiculos.some((v) => v.id === veiculoId) ? undefined : "Escolha o veículo.",
      servicos:
        lista.length === 0
          ? "Informe pelo menos um serviço."
          : lista.length > MAXIMO_DE_SERVICOS
            ? `São no máximo ${MAXIMO_DE_SERVICOS} serviços por manutenção.`
            : undefined,
      data: !data ? "Informe a data." : data > hoje ? "A data não pode ser futura." : undefined,
      valor:
        valor === null || valor <= 0
          ? "Informe um valor maior que zero."
          : valor > VALOR_MAXIMO
            ? `O valor pode ser de até ${formatBRL(VALOR_MAXIMO)}.`
            : undefined,
    };
    setErros(encontrados);
    const primeiro = (Object.keys(CAMPOS) as (keyof Erros)[]).find((campo) => encontrados[campo]);
    if (primeiro) return focarCampo(CAMPOS[primeiro]);

    setServicos(lista);
    setTextoDoServico("");
    setFalha(null);
    setFalhaDaNota(null);
    setSalvando(true);
    const caminho = `/families/${familyId}/maintenances`;
    const body = { vehicleId: veiculoId, date: data, value: valor as number, services: lista };
    try {
      let destino: "enviada" | "na_fila" = "enviada";
      if (manutencao) {
        await api(`${caminho}/${manutencao.id}`, { method: "PATCH", body });
      } else if (nota) {
        const envio = { ...nota.envio, apenasChave: nota.envio.apenasChave || apenasChave };
        await api(caminho, { method: "POST", body: { ...body, id: idNovo, nota: envio } });
      } else {
        const veiculo = veiculos.find((v) => v.id === veiculoId)!;
        destino = await executarOuEnfileirar({
          purchaseId: null,
          familyId,
          method: "POST",
          path: caminho,
          body: { ...body, id: idNovo },
          // Como a manutencao aparece no calendario enquanto ainda esta na fila
          previa: {
            id: idNovo,
            maintenance_date: data,
            value: body.value,
            created_by: dados.userId,
            author_name: dados.userName,
            vehicle: veiculo,
            services: lista,
            fiscal_note: null,
          } satisfies Maintenance,
        });
      }
      guardarUltimoVeiculo(veiculoId);
      onSalva(data, destino);
    } catch (err) {
      const detalhe = lerFalhaDaNota(err);
      if (nota || detalhe.jaRegistrada) setFalhaDaNota(detalhe);
      else setFalha(err instanceof ApiError ? err.message : "Sem conexão. Salvar a alteração precisa de internet.");
      setSalvando(false);
    }
  }

  // So o registro sem nota pode esperar o sinal, porque a nota ainda precisa ser lida e conferida
  const motivoOffline = !offline
    ? null
    : manutencao
      ? "Sem internet. Alterar uma manutenção precisa de sinal."
      : nota
        ? "Sem internet. Com a nota, salvar precisa de sinal. Tire a nota para guardar agora."
        : null;

  return (
    <Dialogo
      titulo={tela === "nota" ? "Nota da manutenção" : manutencao ? "Editar manutenção" : "Nova manutenção"}
      // Fechar no meio do envio esconderia se ele deu certo
      onClose={() => {
        if (salvando) return;
        if (mexeu) setDescartando(true);
        else onClose();
      }}
      rodape={
        descartando ? (
          <ConfirmarDescarte onDescartar={onClose} onContinuar={() => setDescartando(false)} />
        ) : tela === "formulario" ? (
          <>
            {falha ? <div role="alert" className="w-full"><Alert>{falha}</Alert></div> : null}
            {falhaDaNota ? <AvisoDaFalha falha={falhaDaNota} onSair={onClose} /> : null}
            {falhaDaNota?.podeSeguirSoComChave ? (
              <Button type="button" variant="secondary" onClick={() => salvar(true)} disabled={salvando}>
                Salvar só com a chave
              </Button>
            ) : null}
            {motivoOffline ? <p className="w-full text-sm text-muted">{motivoOffline}</p> : null}
            <Button type="submit" form="form-manutencao" loading={salvando} disabled={!!motivoOffline}>
              {manutencao ? "Salvar alterações" : "Salvar manutenção"}
            </Button>
          </>
        ) : undefined
      }
    >
      {tela === "nota" ? (
        <LeituraDaNota familyId={familyId} onVoltar={() => setTela("formulario")} onLida={usarNota} onSair={onClose} />
      ) : (
        <form
          id="form-manutencao"
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            salvar();
          }}
        >
          <Select
            label="Veículo"
            id={CAMPOS.veiculo}
            value={veiculoId}
            error={erros.veiculo}
            aria-invalid={!!erros.veiculo}
            onChange={(e) => {
              setVeiculoId(e.target.value);
              mudou("veiculo");
            }}
          >
            {veiculoId ? null : <option value="">Escolha o veículo</option>}
            {veiculos.map((v) => (
              <option key={v.id} value={v.id}>
                {nomeDoVeiculo(v)} {v.model_year} · {v.color}
                {v.created_by === dados.userId ? "" : ` · ${v.author_name ?? "Sem nome"}`}
              </option>
            ))}
          </Select>

          <CampoServicos
            id={CAMPOS.servicos}
            servicos={servicos}
            texto={textoDoServico}
            conhecidos={conhecidos}
            erro={erros.servicos}
            onServicos={(lista) => {
              setServicos(lista);
              mudou("servicos");
            }}
            onTexto={(texto) => {
              setTextoDoServico(texto);
              if (texto) mudou("servicos");
            }}
          />

          {manutencao ? null : nota ? (
            <ResumoDaNota previa={nota.previa} valor={valor} onTirar={tirarNota} />
          ) : (
            <div>
              <Button type="button" variant="secondary" className="w-full" onClick={() => setTela("nota")} disabled={offline}>
                Ler nota fiscal (opcional)
              </Button>
              {offline ? <p className="mt-1 text-xs text-muted">Sem internet para ler a nota. Registre sem ela e anexe depois.</p> : null}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Data"
              id={CAMPOS.data}
              type="date"
              max={hoje}
              value={data}
              error={erros.data}
              aria-invalid={!!erros.data}
              onChange={(e) => {
                setData(e.target.value);
                setEscolheuData(true);
                mudou("data");
              }}
            />
            <InputMoeda
              label="Valor"
              name={CAMPOS.valor}
              value={valor}
              error={erros.valor}
              onValueChange={(novo) => {
                setValor(novo);
                setDigitouValor(novo !== null);
                mudou("valor");
              }}
            />
          </div>
        </form>
      )}
    </Dialogo>
  );
}
