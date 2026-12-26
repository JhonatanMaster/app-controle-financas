"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { formatBRL, formatDate } from "@/lib/format";
import type { NotaEscaneada } from "@/lib/leitor-codigos";
import { lerFalhaDaNota, type FalhaDaNota, type NotaLida, type NotaParaEnviar } from "@/lib/nota-da-manutencao";
import { chaveDoQrCode, chaveValida, erroDaNotaInformada, nomeDoModelo, quantidadeLegivel, unidadeLegivel } from "@/lib/nota-fiscal";
import type { PreviaDaNota } from "@/lib/types";
import { LeitorDeCodigo, MODOS_DO_LEITOR, type ModoDoLeitor } from "@/components/leitor-de-codigo";
import { Alert, Badge, Button, Input, Segmentado } from "@/components/ui";

type Modo = ModoDoLeitor | "digitar";

const MODOS: { valor: Modo; texto: string }[] = [...MODOS_DO_LEITOR, { valor: "digitar", texto: "Digitar" }];

function erroDoTexto(texto: string) {
  if (!/^https?:\/\//i.test(texto.trim())) return erroDaNotaInformada(texto);
  return chaveValida(chaveDoQrCode(texto)) ? null : "Este link não traz uma chave de nota fiscal";
}

/**
 * Leitura da nota da oficina, que ocupa o lugar do formulario dentro do mesmo dialogo. Devolve a nota
 * para conferir, e nada e gravado aqui.
 */
export function LeituraDaNota({
  familyId,
  onVoltar,
  onLida,
  onSair,
}: {
  familyId: string;
  onVoltar: () => void;
  onLida: (nota: NotaLida) => void;
  /** Fecha o dialogo quando a pessoa escolhe abrir o registro que ja tem a nota */
  onSair: () => void;
}) {
  const [modo, setModo] = useState<Modo>("qrcode");
  const [texto, setTexto] = useState("");
  const [consultando, setConsultando] = useState(false);
  const [falha, setFalha] = useState<{ detalhe: FalhaDaNota; conteudo: string } | null>(null);
  // Chave de NFCe lida das barras, esperando a pessoa decidir se prefere o QR Code
  const [chaveDoCupom, setChaveDoCupom] = useState<string | null>(null);
  // Remonta o leitor para ler de novo depois de uma falha
  const [leitura, setLeitura] = useState(0);
  const naTelaRef = useRef(true);

  useEffect(() => {
    naTelaRef.current = true;
    return () => {
      naTelaRef.current = false;
    };
  }, []);

  function trocarModo(novo: Modo) {
    setModo(novo);
    setFalha(null);
    setChaveDoCupom(null);
  }

  async function consultar(envio: NotaParaEnviar) {
    setFalha(null);
    setChaveDoCupom(null);
    setConsultando(true);
    try {
      const previa = await api<PreviaDaNota>(`/families/${familyId}/maintenances/nota/previa`, { method: "POST", body: envio });
      // Quem voltou ao formulario durante a consulta desistiu da nota
      if (naTelaRef.current) onLida({ previa, envio });
    } catch (err) {
      setFalha({ detalhe: lerFalhaDaNota(err), conteudo: envio.conteudo });
    } finally {
      setConsultando(false);
    }
  }

  function aoLer(nota: NotaEscaneada) {
    if (nota.origem === "barras" && nota.modelo === 65) {
      setModo("barras");
      setChaveDoCupom(nota.conteudo);
    } else {
      consultar({ conteudo: nota.conteudo, apenasChave: false });
    }
  }

  const erro = erroDoTexto(texto);

  return (
    <div className="flex flex-col gap-4">
      <Button type="button" size="sm" variant="ghost" className="-ml-3 self-start" onClick={onVoltar}>
        ‹ Voltar
      </Button>
      <Segmentado rotulo="Como informar a nota" opcoes={MODOS} valor={modo} onChange={trocarModo} />

      {falha ? (
        <div className="flex flex-col gap-2">
          <AvisoDaFalha falha={falha.detalhe} onSair={onSair} />
          {falha.detalhe.podeSeguirSoComChave ? (
            <Button type="button" variant="secondary" onClick={() => consultar({ conteudo: falha.conteudo, apenasChave: true })}>
              Seguir só com a chave
            </Button>
          ) : null}
          {modo !== "digitar" ? (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setFalha(null);
                setLeitura((n) => n + 1);
              }}
            >
              Ler outra nota
            </Button>
          ) : null}
        </div>
      ) : null}

      {consultando ? (
        <div role="status" className="flex flex-col items-center gap-3 py-8 text-center">
          <span className="h-7 w-7 animate-spin rounded-full border-2 border-brand/30 border-t-brand" />
          <p className="text-sm text-muted">Lendo a nota…</p>
        </div>
      ) : chaveDoCupom ? (
        <div className="flex flex-col gap-2">
          <Alert tone="info">
            Este é um cupom do caixa, e o QR Code dele traz os itens e o total. Pelo código de barras vem só a chave, e você informa o
            valor.
          </Alert>
          <Button type="button" onClick={() => trocarModo("qrcode")}>
            Ler o QR Code
          </Button>
          <Button type="button" variant="ghost" onClick={() => consultar({ conteudo: chaveDoCupom, apenasChave: true })}>
            Continuar só com a chave
          </Button>
        </div>
      ) : modo !== "digitar" ? (
        falha ? null : <LeitorDeCodigo key={leitura} modo={modo} onLido={aoLer} />
      ) : (
        <form
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (texto.trim() && !erro) consultar({ conteudo: texto.trim(), apenasChave: false });
          }}
        >
          <Input
            label="Chave, link do QR Code ou número da nota"
            name="nota"
            inputMode="numeric"
            autoComplete="off"
            autoFocus
            placeholder="44 números, link ou número da nota"
            value={texto}
            onChange={(e) => {
              setTexto(e.target.value);
              setFalha(null);
            }}
            error={erro ?? undefined}
          />
          <p className="text-sm text-muted">Nota de serviço da oficina (NFS-e)? Informe só o número.</p>
          <Button type="submit" disabled={!texto.trim() || !!erro}>
            Usar esta nota
          </Button>
        </form>
      )}
    </div>
  );
}

/** Por que a nota nao entrou e, quando ela ja esta registrada, o caminho ate o registro */
export function AvisoDaFalha({ falha, onSair }: { falha: FalhaDaNota; onSair: () => void }) {
  const router = useRouter();
  const destino = falha.purchaseId
    ? { rota: `/app/compras/${falha.purchaseId}`, texto: "Abrir a compra desta nota" }
    : falha.maintenanceId
      ? { rota: `/app/manutencoes/${falha.maintenanceId}`, texto: falha.jaRegistrada ? "Abrir a manutenção registrada" : "Abrir a manutenção desta nota" }
      : null;

  return (
    <div role="alert" className="flex w-full flex-col gap-2">
      <Alert>{falha.mensagem}</Alert>
      {falha.purchaseId ? (
        <p className="text-sm text-muted">
          Foi lançada nas compras por engano? O titular da família precisa excluir aquela compra. Só tirar a nota dela manteria o gasto
          nas compras, e ele contaria duas vezes.
        </p>
      ) : null}
      {destino ? (
        <>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              onSair();
              router.push(destino.rota);
            }}
          >
            {destino.texto}
          </Button>
          <p className="text-xs text-muted">Ao abrir, o que você preencheu aqui não fica guardado.</p>
        </>
      ) : null}
    </div>
  );
}

/** Nota lida, para conferir antes de salvar */
export function ResumoDaNota({
  previa,
  valor,
  valorFixo = false,
  onTirar,
}: {
  previa: PreviaDaNota;
  /** Valor da manutencao, para avisar quando ele difere do da nota */
  valor: number | null;
  /** A manutencao ja tem valor e nao ha campo para informar outro */
  valorFixo?: boolean;
  onTirar: () => void;
}) {
  const [abertos, setAbertos] = useState(false);
  const { items: itens, totalValue: total } = previa;

  return (
    <div className="rounded-xl border border-line bg-surface-2/60 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="brand">{previa.model ? nomeDoModelo(previa.model) : "Nota"}</Badge>
            {previa.number ? <span className="text-sm text-ink">Nº {previa.number}</span> : null}
          </div>
          {previa.issuerName ? <p className="mt-1.5 text-sm font-medium break-words text-ink">{previa.issuerName}</p> : null}
          {itens.length > 0 ? (
            <p className="text-xs text-muted">
              {itens.length} {itens.length === 1 ? "item" : "itens"}
              {previa.date ? ` · ${formatDate(previa.date)}` : null}
            </p>
          ) : null}
        </div>
        {total !== null ? <span className="shrink-0 font-semibold tabular-nums text-ink">{formatBRL(total)}</span> : null}
      </div>

      {total === null ? (
        <p className="mt-2 text-sm text-ink">{valorFixo ? "Nota identificada, mas sem valor nem itens." : "Nota identificada, mas sem valor nem itens. Informe o valor."}</p>
      ) : valor !== null && valor !== total ? (
        <p className="mt-2 text-sm text-ink">Diferente do valor da nota, {formatBRL(total)}.</p>
      ) : null}

      {abertos ? (
        <ul className="mt-2 divide-y divide-line border-t border-line">
          {itens.map((item, i) => (
            <li key={i} className="flex items-start justify-between gap-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="block break-words text-ink">{item.name}</span>
                <span className="block text-xs text-muted">
                  {quantidadeLegivel(item)} {unidadeLegivel(item.unit)}
                  {item.unitPrice !== null ? ` × ${formatBRL(item.unitPrice)}` : null}
                </span>
              </span>
              <span className="shrink-0 tabular-nums text-ink">{formatBRL(item.totalPrice)}</span>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-1 -mb-1 -ml-3 flex flex-wrap">
        {itens.length > 0 ? (
          <Button type="button" size="sm" variant="ghost" aria-expanded={abertos} onClick={() => setAbertos((v) => !v)}>
            {abertos ? "Ocultar itens" : "Ver itens"}
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="ghost" className="text-signal hover:bg-signal/10" onClick={onTirar}>
          Tirar nota
        </Button>
      </div>
    </div>
  );
}
