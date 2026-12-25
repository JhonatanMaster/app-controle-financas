"use client";

import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { formatBRL, formatDateTime } from "@/lib/format";
import { gerarPdfDoCupom, montarCupom, nomeDoPdf } from "@/lib/danfe";
import {
  baixarArquivo,
  baixarHtml,
  copiarTexto,
  erroDaNotaInformada,
  formatarChave,
  formatarCnpj,
  nomeDoModelo,
  portalDeConsulta,
  quantidadeLegivel,
  siglaDaUf,
  unidadeLegivel,
} from "@/lib/nota-fiscal";
import { useEhTitular } from "@/lib/session";
import type { FiscalNote, PurchaseItem } from "@/lib/types";
import { CampoNotaFiscal } from "@/components/campo-nota-fiscal";
import { ConferirItensDialog } from "@/components/conferir-itens";
import { CupomDanfe } from "@/components/cupom-danfe";
import { Alert, Badge, Button, Card } from "@/components/ui";

/**
 * Nota fiscal no detalhe da compra. A lida pelo QR Code traz itens e a pagina da SEFAZ; a informada a
 * mao tem so a chave ou o numero, e pode ser corrigida.
 */
export function NotaFiscalCard({
  familyId,
  purchaseId,
  nota,
  itens,
  bloqueado = false,
  onAlterada,
  onExcluida,
}: {
  familyId: string;
  purchaseId: string;
  nota: FiscalNote | null;
  itens: PurchaseItem[];
  /** Com alteracoes da compra ainda na fila offline, excluir ou tirar a nota espera a sincronizacao */
  bloqueado?: boolean;
  onAlterada: () => void;
  onExcluida: () => void;
}) {
  if (nota?.status === "importada") {
    return (
      <NotaImportadaCard familyId={familyId} nota={nota} itens={itens} bloqueado={bloqueado} onAlterada={onAlterada} onExcluida={onExcluida} />
    );
  }
  return <NotaInformadaCard familyId={familyId} purchaseId={purchaseId} nota={nota} onAlterada={onAlterada} />;
}

/**
 * Nota lida pelo QR Code, com os itens, a pagina original da SEFAZ, o download, a conferencia dos
 * itens com o estoque e, para o titular, a exclusao e a retirada da nota da compra
 */
function NotaImportadaCard({
  familyId,
  nota,
  itens,
  bloqueado,
  onAlterada,
  onExcluida,
}: {
  familyId: string;
  nota: FiscalNote;
  itens: PurchaseItem[];
  bloqueado: boolean;
  onAlterada: () => void;
  onExcluida: () => void;
}) {
  const ehTitular = useEhTitular();
  const [aberta, setAberta] = useState(false);
  const [baixando, setBaixando] = useState(false);
  const [gerandoPdf, setGerandoPdf] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState<"excluir" | "tirar" | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [conferindo, setConferindo] = useState(false);

  const pendentes = itens.filter((i) => !i.stock_item_id && !i.stock_ignored).length;
  const conferidos = itens.length - pendentes;
  const somouNoEstoque = itens.some((i) => i.stock_item_id && (i.stock_added ?? i.stock_factor));

  async function excluir() {
    setErro(null);
    setEnviando(true);
    try {
      await api(`/families/${familyId}/fiscal-notes/${nota.id}`, { method: "DELETE" });
      onExcluida();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Sem conexão. Excluir a nota precisa de internet.");
      setEnviando(false);
    }
  }

  // A compra fica, entao o card volta a ser o de nota informada depois de recarregar
  async function tirarDaCompra() {
    setErro(null);
    setEnviando(true);
    try {
      await api(`/families/${familyId}/fiscal-notes/${nota.id}/detach`, { method: "POST" });
      setConfirmando(null);
      onAlterada();
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Sem conexão. Corrigir a compra precisa de internet.");
    } finally {
      setEnviando(false);
    }
  }

  async function baixar() {
    setErro(null);
    setBaixando(true);
    try {
      const res = await api<{ accessKey: string; html: string }>(`/families/${familyId}/fiscal-notes/${nota.id}/html`);
      baixarHtml(`${nomeDoModelo(nota.model)}-${res.accessKey}.html`, res.html);
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Sem conexão para baixar a nota agora");
    } finally {
      setBaixando(false);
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

  return (
    <Card className="mb-5">
      <button type="button" onClick={() => setAberta(true)} className="block w-full text-left" aria-label="Ver a nota fiscal completa">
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
          <span className="shrink-0 text-sm font-medium text-brand-dark">Ver nota ›</span>
        </div>
        {nota.payments.length > 0 ? (
          <p className="mt-2 text-sm text-ink">
            <span className="text-muted">Pagamento: </span>
            {nota.payments.map((p) => p.method).join(" + ")}
          </p>
        ) : null}
      </button>

      {erro ? <div className="mt-3"><Alert>{erro}</Alert></div> : null}

      {confirmando === "excluir" ? (
        // Confirmacao no proprio card, porque excluir leva a compra junto e nao tem como desfazer
        <div className="mt-3 flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50 p-3">
          <p className="text-sm text-red-800">
            Excluir esta nota? A compra registrada por ela também será excluída
            {itens.length > 0 ? `, com ${itens.length === 1 ? "o item" : `os ${itens.length} itens`} e o valor` : ""}.
            {somouNoEstoque ? " O que ela somou no estoque será retirado." : ""} Não dá para desfazer.
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setConfirmando(null)} disabled={enviando}>
              Manter
            </Button>
            <Button size="sm" variant="danger" onClick={excluir} loading={enviando}>
              Excluir nota e compra
            </Button>
          </div>
        </div>
      ) : confirmando === "tirar" ? (
        <div className="mt-3 flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50 p-3">
          <p className="text-sm text-red-800">
            Tirar esta nota da compra? {itens.length === 1 ? "O item que veio dela sai" : `Os ${itens.length} itens que vieram dela saem`} da compra
            {somouNoEstoque ? ", e o que eles somaram no estoque será retirado" : ""}. A compra continua com a data e o valor atuais, que você
            pode corrigir depois. A forma de pagamento e o nome da loja, que vieram da nota, serão apagados.
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setConfirmando(null)} disabled={enviando}>
              Manter
            </Button>
            <Button size="sm" variant="danger" onClick={tirarDaCompra} loading={enviando}>
              Tirar a nota
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
          <Button size="sm" variant="secondary" onClick={() => setAberta(true)}>
            Ver nota completa
          </Button>
          <Button size="sm" variant="ghost" onClick={baixarPdf} loading={gerandoPdf}>
            Baixar PDF
          </Button>
          {pendentes > 0 ? (
            <Button size="sm" variant="secondary" onClick={() => setConferindo(true)}>
              Ligar itens ao estoque ({pendentes})
            </Button>
          ) : conferidos > 0 ? (
            <Button size="sm" variant="ghost" onClick={() => setConferindo(true)}>
              Itens no estoque
            </Button>
          ) : null}
          {/* So o titular, que responde pelo estoque, desfaz o que a nota trouxe */}
          {ehTitular ? (
            <>
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto text-red-700 hover:bg-red-50"
                onClick={() => setConfirmando("tirar")}
                disabled={bloqueado}
                title={bloqueado ? "Espere a sincronização terminar" : undefined}
              >
                Esta nota não é desta compra
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="text-red-700 hover:bg-red-50"
                onClick={() => setConfirmando("excluir")}
                disabled={bloqueado}
                title={bloqueado ? "Espere a sincronização terminar" : undefined}
              >
                Excluir
              </Button>
            </>
          ) : (
            <span className="ml-auto self-center text-xs text-muted">Só o titular da família corrige compras finalizadas.</span>
          )}
        </div>
      )}

      {conferindo ? (
        <ConferirItensDialog
          familyId={familyId}
          noteId={nota.id}
          onClose={() => {
            // Um Desfazer na conferencia ja mudou o estoque mesmo sem confirmar nada
            setConferindo(false);
            onAlterada();
          }}
          onConcluida={() => {
            setConferindo(false);
            onAlterada();
          }}
        />
      ) : null}

      {aberta ? (
        <NotaFiscalDialog
          familyId={familyId}
          nota={nota}
          itens={itens}
          onClose={() => setAberta(false)}
          onBaixar={baixar}
          baixando={baixando}
          onBaixarPdf={baixarPdf}
          gerandoPdf={gerandoPdf}
        />
      ) : null}
    </Card>
  );
}

/**
 * A nota inteira em tres vistas. O cupom no leiaute do DANFE NFCe e o resumo sao montados com os
 * dados guardados e funcionam sem rede. A pagina original e a que a SEFAZ devolveu, exibida num
 * iframe sem permissao de script.
 */
function NotaFiscalDialog({
  familyId,
  nota,
  itens,
  onClose,
  onBaixar,
  baixando,
  onBaixarPdf,
  gerandoPdf,
}: {
  familyId: string;
  nota: FiscalNote;
  itens: PurchaseItem[];
  onClose: () => void;
  onBaixar: () => void;
  baixando: boolean;
  onBaixarPdf: () => void;
  gerandoPdf: boolean;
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
                disabled={v === "original" && nota.status !== "importada"}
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
            <Button size="sm" variant="ghost" onClick={onBaixar} loading={baixando} title="Baixa a página da SEFAZ como arquivo HTML">
              Baixar página original
            </Button>
            <Button size="sm" onClick={onBaixarPdf} loading={gerandoPdf}>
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
 * Nota informada a mao, pela chave ou pelo numero. Mostra o que foi informado, abre a consulta no portal
 * da SEFAZ e permite informar, corrigir ou remover a nota depois.
 */
function NotaInformadaCard({
  familyId,
  purchaseId,
  nota,
  onAlterada,
}: {
  familyId: string;
  purchaseId: string;
  nota: FiscalNote | null;
  onAlterada: () => void;
}) {
  const [editando, setEditando] = useState(false);
  const [valor, setValor] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  function abrirEdicao() {
    setValor(nota?.access_key ? formatarChave(nota.access_key) : nota?.number ? String(nota.number) : "");
    setErro(null);
    setEditando(true);
  }

  async function salvar(notaFiscal: string | null) {
    if (notaFiscal && erroDaNotaInformada(notaFiscal)) return;
    setErro(null);
    setSalvando(true);
    try {
      await api(`/families/${familyId}/purchases/${purchaseId}/fiscal-note`, { method: "PUT", body: { notaFiscal } });
      setEditando(false);
      onAlterada();
    } catch (err) {
      // Como o valor, a nota nao entra na fila offline, porque a chave pode estar em outra compra e
      // a pessoa precisa saber na hora
      setErro(err instanceof ApiError ? err.message : "Sem conexão. Salvar a nota precisa de internet.");
    } finally {
      setSalvando(false);
    }
  }

  // A consulta da SEFAZ pede captcha e nao aceita a chave pela URL, entao a chave vai para a area de
  // transferencia e a pessoa so cola no portal
  async function verNaSefaz() {
    if (!nota?.access_key) return;
    // Aberta antes do await para contar como gesto do usuario e nao cair no bloqueio de pop-up. Sem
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

  if (editando) {
    return (
      <Card className="mb-5">
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            salvar(valor.trim() || null);
          }}
        >
          <CampoNotaFiscal value={valor} onChange={setValor} autoFocus />
          {erro ? <Alert>{erro}</Alert> : null}
          <div className="flex flex-wrap justify-end gap-2">
            {nota ? (
              <Button type="button" variant="ghost" className="mr-auto text-red-700 hover:bg-red-50" onClick={() => salvar(null)} disabled={salvando}>
                Remover nota
              </Button>
            ) : null}
            <Button type="button" variant="ghost" onClick={() => setEditando(false)} disabled={salvando}>
              Cancelar
            </Button>
            <Button type="submit" loading={salvando} disabled={!valor.trim() || !!erroDaNotaInformada(valor)}>
              Salvar
            </Button>
          </div>
        </form>
      </Card>
    );
  }

  if (!nota) {
    return (
      <div className="mb-5">
        <Button variant="secondary" size="sm" onClick={abrirEdicao}>
          + Informar nota fiscal
        </Button>
      </div>
    );
  }

  const uf = siglaDaUf(nota.uf_code);

  return (
    <Card className="mb-5">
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

      <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
        {nota.access_key ? (
          <>
            <Button size="sm" variant="secondary" onClick={verNaSefaz}>
              Ver na SEFAZ
            </Button>
            <BotaoCopiarChave chave={nota.access_key} />
          </>
        ) : null}
        <Button size="sm" variant="ghost" onClick={abrirEdicao}>
          Editar
        </Button>
      </div>
    </Card>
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
