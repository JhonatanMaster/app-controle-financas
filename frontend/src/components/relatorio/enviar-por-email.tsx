"use client";

import { useRef, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { focarCampo } from "@/lib/focar-campo";
import { formatBRL } from "@/lib/format";
import { periodRangeLabel } from "@/lib/periods";
import type { Filtro, Relatorio } from "@/lib/relatorios";
import { useSession } from "@/lib/session";
import { Dialogo } from "@/components/dialogo";
import { Alert, Button, Input } from "@/components/ui";

const CAMPO = "email-do-relatorio";

/** So pega o erro de digitacao. Quem decide se o endereco vale e a API */
const PARECE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function EnviarPorEmail({
  familyId,
  filtro,
  relatorio,
  onClose,
  onEnviado,
}: {
  familyId: string;
  filtro: Filtro;
  relatorio: Relatorio;
  onClose: () => void;
  onEnviado: (email: string) => void;
}) {
  const { me } = useSession();
  const [email, setEmail] = useState(me?.email ?? "");
  const [erroDoCampo, setErroDoCampo] = useState<string>();
  const [falha, setFalha] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  // O botao so desabilita no desenho seguinte, e um segundo toque antes disso mandaria a mensagem duas vezes
  const enviandoRef = useRef(false);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    if (enviandoRef.current) return;
    const destino = email.trim();
    if (!PARECE_EMAIL.test(destino)) {
      setErroDoCampo("Informe um endereço de e-mail válido.");
      focarCampo(CAMPO);
      return;
    }
    enviandoRef.current = true;
    setFalha(null);
    setEnviando(true);
    try {
      await api(`/families/${familyId}/reports/${filtro.tipo}/email`, {
        method: "POST",
        body: {
          email: destino,
          from: filtro.de,
          to: filtro.ate,
          vehicleId: filtro.tipo === "manutencao" && filtro.veiculo ? filtro.veiculo : undefined,
        },
      });
      onEnviado(destino);
    } catch (err) {
      setFalha(
        err instanceof ApiError
          ? err.message
          : "A conexão caiu antes da confirmação. Confira se o e-mail chegou antes de enviar de novo.",
      );
      enviandoRef.current = false;
      setEnviando(false);
    }
  }

  const resumo: [string, string][] = [
    ["Relatório", relatorio.titulo],
    ["Período", periodRangeLabel(filtro.de, filtro.ate)],
    ...(relatorio.tipo === "manutencao" ? [["Veículo", relatorio.veiculo?.nome ?? "Todos os veículos"] as [string, string]] : []),
    ["Total", formatBRL(relatorio.total)],
  ];

  return (
    <Dialogo
      titulo="Enviar por e-mail"
      descricao="O relatório vai em PDF, anexado à mensagem."
      // Fechar no meio do envio esconderia se ele deu certo
      onClose={() => (enviando ? undefined : onClose())}
      rodape={
        <>
          {falha ? <div role="alert" className="w-full"><Alert>{falha}</Alert></div> : null}
          <Button type="button" variant="ghost" onClick={onClose} disabled={enviando}>
            Cancelar
          </Button>
          <Button type="submit" form="form-email" loading={enviando}>
            Enviar
          </Button>
        </>
      }
    >
      <dl className="mb-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-xl bg-surface-2 p-3 text-sm">
        {resumo.map(([rotulo, valor]) => (
          <div key={rotulo} className="contents">
            <dt className="text-muted">{rotulo}</dt>
            <dd className="min-w-0 text-right font-medium break-words tabular-nums text-ink">{valor}</dd>
          </div>
        ))}
      </dl>
      <form id="form-email" noValidate onSubmit={enviar}>
        <Input
          label="E-mail"
          id={CAMPO}
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          maxLength={254}
          value={email}
          readOnly={enviando}
          onChange={(e) => {
            setEmail(e.target.value);
            setErroDoCampo(undefined);
          }}
          error={erroDoCampo}
          aria-invalid={!!erroDoCampo}
        />
        <p className="mt-2 text-sm text-muted">Confira o endereço: o relatório mostra gastos da casa.</p>
      </form>
    </Dialogo>
  );
}
