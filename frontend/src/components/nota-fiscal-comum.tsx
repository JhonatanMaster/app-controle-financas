"use client";

import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { formatBRL, formatDateTime } from "@/lib/format";
import { gerarPdfDoCupom, montarCupom, nomeDoPdf } from "@/lib/danfe";
import {
  baixarArquivo,
  baixarHtml,
  copiarTexto,
  formatarChave,
  formatarCnpj,
  nomeDoModelo,
  portalDeConsulta,
  quantidadeLegivel,
  siglaDaUf,
  unidadeLegivel,
} from "@/lib/nota-fiscal";
import type { FiscalNote, ItemDaNota } from "@/lib/types";
import { CupomDanfe } from "@/components/cupom-danfe";
import { Alert, Badge, Button } from "@/components/ui";

// O que a nota da compra e a da manutencao mostram igual. O que so existe na compra, como a conferencia
// com o estoque, fica no componente NotaFiscalCard

export type DownloadsDaNota = ReturnType<typeof useDownloadsDaNota>;

/** Downloads do PDF e da pagina da SEFAZ. A falha vai para o aviso de quem usa */
export function useDownloadsDaNota(
  familyId: string,
  nota: FiscalNote,
  itens: ItemDaNota[],
  setErro: (erro: string | null) => void,
) {
  const [baixandoPagina, setBaixandoPagina] = useState(false);
  const [gerandoPdf, setGerandoPdf] = useState(false);

  async function baixarPagina() {
    setErro(null);
    setBaixandoPagina(true);
    try {
      const res = await api<{ accessKey: string; html: string }>(`/families/${familyId}/fiscal-notes/${nota.id}/html`);
      baixarHtml(`${nomeDoModelo(nota.model)}-${res.accessKey}.html`, res.html);
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Sem conexão para baixar a nota agora");
    } finally {
      setBaixandoPagina(false);
    }
  }

  // Gerado no navegador com os dados ja carregados, entao funciona sem rede
  async function baixarPdf() {
    setErro(null);
    setGerandoPdf(true);
    try {
      baixarArquivo(nomeDoPdf(nota), await gerarPdfDoCupom(montarCupom(nota, itens)));
    } catch {
      setErro("Não foi possível gerar o PDF da nota. Tente de novo.");
    } finally {
      setGerandoPdf(false);
    }
  }

  return { baixarPagina, baixandoPagina, baixarPdf, gerandoPdf };
}

/** Topo do cartao da nota lida, que abre a nota completa */
export function ResumoDaNotaImportada({ nota, onAbrir }: { nota: FiscalNote; onAbrir: () => void }) {
  return (
    <button type="button" onClick={onAbrir} className="block w-full text-left" aria-label="Ver a nota fiscal completa">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Badge tone="brand">{nomeDoModelo(nota.model)}</Badge>
            {nota.status === "so_chave" ? <Badge tone="warn">só a chave</Badge> : null}
          </div>
          <p className="mt-2 truncate font-medium text-ink">{nota.issuer_name ?? (nota.issuer_cnpj ? `CNPJ ${formatarCnpj(nota.issuer_cnpj)}` : "Emitente")}</p>
          <p className="text-xs text-muted">
            {nota.number ? `Nº ${nota.number}` : null}
            {nota.series ? ` · série ${nota.series}` : null}
            {nota.issued_at ? ` · ${formatDateTime(nota.issued_at)}` : null}
          </p>
        </div>
        <span className="shrink-0 text-sm font-medium text-brand-ink">Ver nota ›</span>
      </div>
      {nota.payments.length > 0 ? (
        <p className="mt-2 text-sm text-ink">
          <span className="text-muted">Pagamento: </span>
          {nota.payments.map((p) => p.method).join(" + ")}
        </p>
      ) : null}
    </button>
  );
}

/** Dados da nota sem os itens, informada pela chave ou pelo numero, com a consulta no portal da SEFAZ */
export function DadosDaNotaInformada({ nota, children }: { nota: FiscalNote; children?: React.ReactNode }) {
  const [aviso, setAviso] = useState<string | null>(null);
  const uf = siglaDaUf(nota.uf_code);

  // A consulta da SEFAZ pede captcha e nao aceita a chave pela URL, entao a chave vai para a area de
  // transferencia e a pessoa so cola no portal
  async function verNaSefaz() {
    if (!nota.access_key) return;
    // Aberta antes do await para contar como gesto do usuario e nao cair no bloqueio de janelas. Sem
    // a opcao noopener, que faria o retorno ser sempre nulo, e cortando o opener a mao
    const janela = window.open(portalDeConsulta(nota), "_blank");
    if (janela) janela.opener = null;
    setAviso(
      (await copiarTexto(nota.access_key))
        ? "Chave copiada. Cole no campo da chave de acesso no portal da SEFAZ."
        : `Copie a chave e cole no portal da SEFAZ: ${formatarChave(nota.access_key)}`,
    );
    if (!janela) setAviso("O navegador bloqueou a nova aba. Libere pop-ups para este site e toque de novo.");
  }

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="brand">{nota.access_key ? nomeDoModelo(nota.model) : "Nota fiscal"}</Badge>
            {nota.number ? <span className="text-sm font-medium text-ink">Nº {nota.number}</span> : null}
            {nota.series ? <span className="text-xs text-muted">série {nota.series}</span> : null}
          </div>
          {nota.issuer_name || nota.issuer_cnpj ? (
            <p className="mt-1.5 truncate text-sm text-ink">
              {nota.issuer_name ?? `CNPJ ${formatarCnpj(nota.issuer_cnpj ?? "")}`}
              {uf ? <span className="text-muted"> · {uf}</span> : null}
            </p>
          ) : null}
          {nota.access_key ? (
            <p className="mt-1 break-all font-mono text-xs text-muted">{formatarChave(nota.access_key)}</p>
          ) : (
            <p className="mt-1 text-xs text-muted">Sem a chave de acesso não dá para consultar na SEFAZ.</p>
          )}
        </div>
      </div>

      {aviso ? <div className="mt-3"><Alert tone="info">{aviso}</Alert></div> : null}

      {nota.access_key || children ? (
        <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
          {nota.access_key ? (
            <>
              <Button size="sm" variant="secondary" onClick={verNaSefaz}>
                Ver na SEFAZ
              </Button>
              <BotaoCopiarChave chave={nota.access_key} />
            </>
          ) : null}
          {children}
        </div>
      ) : null}
    </>
  );
}

/**
 * A nota inteira em tres vistas. O cupom no leiaute do DANFE NFCe e o resumo sao montados com os
 * dados guardados e funcionam sem rede. A pagina original e a que a SEFAZ devolveu, exibida num
 * iframe sem permissao de script.
 */
export function NotaFiscalDialog({
  familyId,
  nota,
  itens,
  temPagina = nota.status === "importada",
  downloads,
  onClose,
}: {
  familyId: string;
  nota: FiscalNote;
  itens: ItemDaNota[];
  /** Se a pagina da SEFAZ foi guardada */
  temPagina?: boolean;
  downloads: DownloadsDaNota;
  onClose: () => void;
}) {
  const [vista, setVista] = useState<"cupom" | "resumo" | "original">("cupom");
  const cupom = useMemo(() => montarCupom(nota, itens), [nota, itens]);
  const [html, setHtml] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (vista !== "original" || html !== null) return;
    let ignorar = false;
    api<{ html: string }>(`/families/${familyId}/fiscal-notes/${nota.id}/html`)
      .then((res) => !ignorar && setHtml(res.html))
      .catch((err) => !ignorar && setErro(err instanceof ApiError ? err.message : "Sem conexão para abrir a página original"));
    return () => {
      ignorar = true;
    };
  }, [vista, html, familyId, nota.id]);

  useEffect(() => {
    const fechar = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", fechar);
    return () => window.removeEventListener("keydown", fechar);
  }, [onClose]);

  const somaDosItens = itens.reduce((acc, it) => acc + (it.total_price ?? 0), 0);

  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Nota fiscal"
        className="flex max-h-[94vh] w-full max-w-lg flex-col rounded-t-2xl bg-surface shadow-xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
          <div className="flex gap-1 rounded-xl bg-surface-2 p-1 text-sm">
            {(["cupom", "resumo", "original"] as const).map((v) => (
              <button
                key={v}
                type="button"
                disabled={v === "original" && !temPagina}
                onClick={() => setVista(v)}
                className={`rounded-lg px-3 py-1.5 font-medium transition disabled:opacity-40 ${vista === v ? "bg-surface text-ink shadow-sm" : "text-muted"}`}
              >
                {v === "cupom" ? "Cupom" : v === "resumo" ? "Resumo" : "Página da SEFAZ"}
              </button>
            ))}
          </div>
          <Button size="sm" variant="ghost" onClick={onClose} aria-label="Fechar">
            ✕
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {vista === "cupom" ? (
            <CupomDanfe cupom={cupom} />
          ) : vista === "original" ? (
            erro ? (
              <div className="p-5"><Alert>{erro}</Alert></div>
            ) : html === null ? (
              <div className="flex justify-center py-16">
                <span className="h-6 w-6 animate-spin rounded-full border-2 border-brand/30 border-t-brand" />
              </div>
            ) : (
              // sandbox vazio bloqueia script, formulario e navegacao; o HTML ja foi guardado limpo,
              // e esta e a segunda barreira
              <iframe title="Nota fiscal na SEFAZ" sandbox="" srcDoc={html} className="h-[75vh] w-full bg-white" />
            )
          ) : (
            <div className="px-5 py-4 text-sm">
              <div className="text-center">
                <p className="font-semibold text-ink">{nota.issuer_name ?? "Emitente não informado"}</p>
                {nota.issuer_cnpj ? <p className="text-xs text-muted">CNPJ {formatarCnpj(nota.issuer_cnpj)}</p> : null}
                {nota.issuer_address ? <p className="text-xs text-muted">{nota.issuer_address}</p> : null}
              </div>

              {nota.status === "so_chave" ? (
                <div className="mt-4">
                  <Alert tone="info">
                    Esta nota foi registrada só pela chave, então os itens não vieram da SEFAZ. Para ver o cupom completo, consulte a chave
                    no portal da SEFAZ do estado ({siglaDaUf(nota.uf_code)}).
                  </Alert>
                </div>
              ) : (
                <ul className="mt-4 divide-y divide-line border-y border-line">
                  {itens.map((item) => (
                    <li key={item.id} className="flex items-start justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="font-medium text-ink">{item.item_name}</p>
                        <p className="text-xs text-muted">
                          {quantidadeLegivel(item)} {unidadeLegivel(item.unit)}
                          {item.unit_price !== null ? ` × ${formatBRL(item.unit_price)}` : null}
                          {item.product_code ? ` · cód. ${item.product_code}` : null}
                        </p>
                      </div>
                      <span className="shrink-0 font-semibold tabular-nums text-ink">{formatBRL(item.total_price ?? null)}</span>
                    </li>
                  ))}
                </ul>
              )}

              <dl className="mt-4 flex flex-col gap-1.5">
                {nota.items_count !== null ? <Linha rotulo="Quantidade de itens" valor={String(nota.items_count)} /> : null}
                {nota.discount_value ? <Linha rotulo="Descontos" valor={formatBRL(nota.discount_value)} /> : null}
                <Linha rotulo="Valor a pagar" valor={formatBRL(nota.total_value)} destaque />
                {nota.payments.map((p, i) => (
                  <Linha key={i} rotulo={p.method} valor={formatBRL(p.value)} />
                ))}
              </dl>
              {nota.status === "importada" && nota.total_value !== null && Math.abs(somaDosItens - nota.total_value - (nota.discount_value ?? 0)) > 0.02 ? (
                <p className="mt-2 text-xs text-muted">A soma dos itens ({formatBRL(somaDosItens)}) difere do total por descontos ou acréscimos da nota.</p>
              ) : null}

              <dl className="mt-5 flex flex-col gap-1.5 border-t border-line pt-4 text-xs">
                <Linha rotulo="Modelo" valor={`${nomeDoModelo(nota.model)} · ${siglaDaUf(nota.uf_code)}`} />
                {nota.number ? <Linha rotulo="Número e série" valor={`${nota.number} / ${nota.series ?? "?"}`} /> : null}
                {nota.issued_at ? <Linha rotulo="Emissão" valor={formatDateTime(nota.issued_at)} /> : null}
                {nota.authorization_protocol ? <Linha rotulo="Protocolo" valor={nota.authorization_protocol} /> : null}
              </dl>
              {nota.access_key ? (
                <div className="mt-3 flex items-end justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs text-muted">Chave de acesso</p>
                    <p className="font-mono text-xs tracking-tight text-ink">{formatarChave(nota.access_key)}</p>
                  </div>
                  <BotaoCopiarChave chave={nota.access_key} />
                </div>
              ) : null}
            </div>
          )}
        </div>

        {nota.status === "importada" ? (
          <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3">
            {temPagina ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={downloads.baixarPagina}
                loading={downloads.baixandoPagina}
                title="Baixa a página da SEFAZ como arquivo HTML"
              >
                Baixar página original
              </Button>
            ) : null}
            <Button size="sm" className="ml-auto" onClick={downloads.baixarPdf} loading={downloads.gerandoPdf}>
              Baixar PDF
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Linha({ rotulo, valor, destaque }: { rotulo: string; valor: string; destaque?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className={destaque ? "font-semibold text-ink" : "text-muted"}>{rotulo}</dt>
      <dd className={`tabular-nums ${destaque ? "text-lg font-semibold text-ink" : "text-ink"}`}>{valor}</dd>
    </div>
  );
}

/**
 * Copia a chave sem espacos, do jeito que o campo do portal da SEFAZ aceita, e confirma no proprio
 * botao por alguns segundos para nao empurrar o resto da tela.
 */
function BotaoCopiarChave({ chave }: { chave: string }) {
  const [estado, setEstado] = useState<"parado" | "copiada" | "falhou">("parado");

  useEffect(() => {
    if (estado === "parado") return;
    const t = setTimeout(() => setEstado("parado"), 2500);
    return () => clearTimeout(t);
  }, [estado]);

  return (
    <Button
      size="sm"
      variant="ghost"
      className="shrink-0"
      onClick={async () => setEstado((await copiarTexto(chave)) ? "copiada" : "falhou")}
      aria-live="polite"
    >
      {estado === "copiada" ? "Chave copiada ✓" : estado === "falhou" ? "Não deu para copiar" : "Copiar chave"}
    </Button>
  );
}
