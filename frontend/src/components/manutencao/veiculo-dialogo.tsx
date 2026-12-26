"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { focarCampo } from "@/lib/focar-campo";
import { useEstadoSincronizacao } from "@/lib/sync";
import type { Vehicle } from "@/lib/types";
import { nomeDoVeiculo } from "@/lib/veiculos";
import { Dialogo } from "@/components/dialogo";
import { Confirmacao, ConfirmarDescarte } from "@/components/manutencao/confirmacao";
import { Alert, Button, Input } from "@/components/ui";

const CAMPOS = ["marca", "modelo", "ano", "anoDeCompra", "cor"] as const;
type Campos = Record<(typeof CAMPOS)[number], string>;

const ERRO_SEM_REDE = "Sem conexão. Cadastrar e alterar veículos precisa de internet.";

function validar(campos: Campos) {
  const erros: Partial<Campos> = {};
  if (!campos.marca.trim()) erros.marca = "Informe a marca.";
  if (!campos.modelo.trim()) erros.modelo = "Informe o modelo.";
  for (const campo of ["ano", "anoDeCompra"] as const) {
    if (!/^(19|20)\d{2}$/.test(campos[campo])) erros[campo] = "Informe o ano com 4 números.";
  }
  if (!erros.anoDeCompra) {
    if (Number(campos.anoDeCompra) > new Date().getFullYear()) erros.anoDeCompra = "O ano de compra não pode passar do atual.";
    // O carro novo costuma ser vendido no ano anterior ao do modelo
    else if (!erros.ano && Number(campos.anoDeCompra) < Number(campos.ano) - 1) {
      erros.anoDeCompra = "Pode ser no máximo um ano antes do ano do modelo.";
    }
  }
  if (!campos.cor.trim()) erros.cor = "Informe a cor.";
  return erros;
}

/** Cadastro e edicao do veiculo. Na edicao tambem arquiva, reativa e exclui */
export function VeiculoDialogo({
  familyId,
  veiculo,
  onClose,
  onSalvo,
}: {
  familyId: string;
  veiculo?: Vehicle;
  onClose: () => void;
  /** Recebe o veiculo gravado, ou nada quando ele foi excluido */
  onSalvo: (veiculo?: Omit<Vehicle, "author_name" | "has_maintenances">) => void;
}) {
  const { offline } = useEstadoSincronizacao();
  const [campos, setCampos] = useState<Campos>({
    marca: veiculo?.brand ?? "",
    modelo: veiculo?.model ?? "",
    ano: veiculo ? String(veiculo.model_year) : "",
    anoDeCompra: veiculo ? String(veiculo.purchase_year) : "",
    cor: veiculo?.color ?? "",
  });
  const [mexeu, setMexeu] = useState(false);
  const [erros, setErros] = useState<Partial<Campos>>({});
  const [falha, setFalha] = useState<string | null>(null);
  const [enviando, setEnviando] = useState<"salvar" | "arquivar" | "excluir" | null>(null);
  const [confirmando, setConfirmando] = useState<"descartar" | "excluir" | null>(null);

  function mudar(campo: keyof Campos, valor: string) {
    setCampos((atual) => ({ ...atual, [campo]: valor }));
    setErros((atual) => ({ ...atual, [campo]: undefined }));
    setMexeu(true);
  }

  async function enviar(tipo: "salvar" | "arquivar" | "excluir", chamada: () => Promise<{ vehicle?: Vehicle }>) {
    setFalha(null);
    setEnviando(tipo);
    try {
      onSalvo((await chamada()).vehicle);
    } catch (err) {
      setFalha(err instanceof ApiError ? err.message : ERRO_SEM_REDE);
      setEnviando(null);
    }
  }

  const caminho = `/families/${familyId}/vehicles${veiculo ? `/${veiculo.id}` : ""}`;

  function salvar(e: React.FormEvent) {
    e.preventDefault();
    const encontrados = validar(campos);
    setErros(encontrados);
    const primeiro = CAMPOS.find((campo) => encontrados[campo]);
    if (primeiro) return focarCampo(primeiro);
    enviar("salvar", () =>
      api(caminho, {
        method: veiculo ? "PATCH" : "POST",
        body: {
          brand: campos.marca.trim(),
          model: campos.modelo.trim(),
          modelYear: Number(campos.ano),
          purchaseYear: Number(campos.anoDeCompra),
          color: campos.cor.trim(),
        },
      }),
    );
  }

  const campo = (nome: keyof Campos) => ({
    name: nome,
    value: campos[nome],
    error: erros[nome],
    "aria-invalid": !!erros[nome],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => mudar(nome, e.target.value),
  });

  return (
    <Dialogo
      titulo={veiculo ? "Editar veículo" : "Novo veículo"}
      descricao={veiculo ? nomeDoVeiculo(veiculo) : undefined}
      // Fechar no meio do envio esconderia se ele deu certo
      onClose={() => {
        if (enviando) return;
        if (mexeu) setConfirmando("descartar");
        else onClose();
      }}
      rodape={
        confirmando === "descartar" ? (
          <ConfirmarDescarte onDescartar={onClose} onContinuar={() => setConfirmando(null)} />
        ) : (
          <>
            {falha ? <div role="alert" className="w-full"><Alert>{falha}</Alert></div> : null}
            {offline ? <p className="w-full text-sm text-muted">{ERRO_SEM_REDE}</p> : null}
            <Button type="submit" form="form-veiculo" loading={enviando === "salvar"} disabled={offline || enviando !== null}>
              Salvar veículo
            </Button>
          </>
        )
      }
    >
      <form id="form-veiculo" noValidate onSubmit={salvar} className="flex flex-col gap-3">
        <Input label="Marca" id="marca" placeholder="Ex.: Fiat" maxLength={60} {...campo("marca")} />
        <Input label="Modelo" id="modelo" placeholder="Ex.: Argo 1.0" maxLength={80} {...campo("modelo")} />
        <div className="grid grid-cols-2 gap-3">
          <Input label="Ano" id="ano" inputMode="numeric" maxLength={4} placeholder="Ex.: 2020" {...campo("ano")} />
          <Input label="Ano de compra" id="anoDeCompra" inputMode="numeric" maxLength={4} placeholder="Ex.: 2021" {...campo("anoDeCompra")} />
        </div>
        <Input label="Cor" id="cor" placeholder="Ex.: Prata" maxLength={40} {...campo("cor")} />
      </form>

      {veiculo ? (
        <div className="mt-5 border-t border-line pt-4">
          {confirmando === "excluir" ? (
            <Confirmacao
              acao="Excluir veículo"
              carregando={enviando === "excluir"}
              onCancelar={() => setConfirmando(null)}
              onConfirmar={() => enviar("excluir", () => api(caminho, { method: "DELETE" }))}
            >
              Excluir {nomeDoVeiculo(veiculo)}? Não dá para desfazer.
            </Confirmacao>
          ) : (
            <>
              <p className="text-sm text-muted">
                {!veiculo.active
                  ? "Arquivado. Reative para lançar manutenção nele de novo."
                  : veiculo.has_maintenances
                    ? "Vendeu o carro? Arquive. Ele sai das listas, e o histórico de manutenções continua no calendário e nos relatórios."
                    : "Arquivar tira o veículo das listas sem apagar o cadastro."}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  loading={enviando === "arquivar"}
                  disabled={offline || enviando !== null}
                  onClick={() => enviar("arquivar", () => api(caminho, { method: "PATCH", body: { active: !veiculo.active } }))}
                >
                  {veiculo.active ? "Arquivar" : "Reativar"}
                </Button>
                {!veiculo.has_maintenances ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-signal hover:bg-signal/10"
                    disabled={offline || enviando !== null}
                    onClick={() => setConfirmando("excluir")}
                  >
                    Excluir
                  </Button>
                ) : null}
              </div>
            </>
          )}
        </div>
      ) : null}
    </Dialogo>
  );
}
