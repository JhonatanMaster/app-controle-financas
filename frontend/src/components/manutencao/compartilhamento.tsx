"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import type { VehiclesResponse } from "@/lib/types";
import { Alert, Badge, Button, Card } from "@/components/ui";

/** Escolha entre cada um ver so o proprio carro ou a familia inteira ver tudo, como no combustivel */
export function CartaoCompartilhamento({
  familyId,
  dados,
  offline,
  onAlterado,
}: {
  familyId: string;
  dados: VehiclesResponse;
  offline: boolean;
  onAlterado: () => void;
}) {
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  async function alterar() {
    setErro(null);
    setEnviando(true);
    try {
      await api(`/families/${familyId}/maintenances/settings`, { method: "PATCH", body: { shared: !dados.shared } });
      onAlterado();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Sem conexão. Mudar o compartilhamento precisa de internet.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-ink">Compartilhar com a família</p>
          <p className="text-xs text-muted">
            {dados.shared
              ? "Todos da família veem os veículos e as manutenções de todos."
              : "Individual: cada um vê somente os próprios veículos e manutenções."}
          </p>
        </div>
        {dados.isTitular ? (
          <Button size="sm" variant="secondary" className="shrink-0" onClick={alterar} loading={enviando} disabled={offline}>
            {dados.shared ? "Tornar individual" : "Compartilhar"}
          </Button>
        ) : (
          <Badge tone={dados.shared ? "brand" : "neutral"}>{dados.shared ? "Compartilhado" : "Individual"}</Badge>
        )}
      </div>
      <p className="mt-2 text-xs text-muted">
        {!dados.isTitular
          ? "Somente o titular da conta pode alterar essa opção."
          : offline
            ? "Sem internet. Mudar essa opção precisa de sinal."
            : dados.shared
              ? "Ao tornar individual, cada um volta a ver só o que é seu."
              : "Ao compartilhar, a família vê também o que já foi registrado antes."}
      </p>
      {erro ? <div role="alert" className="mt-3"><Alert>{erro}</Alert></div> : null}
    </Card>
  );
}
