"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { formatBRL } from "@/lib/format";
import { chaveDoQrCode } from "@/lib/nota-fiscal";
import type { ResultadoDaImportacao } from "@/lib/types";
import { ConferirItens } from "@/components/conferir-itens";
import { LeitorQrCode } from "@/components/leitor-qrcode";
import { Alert, Button, Input } from "@/components/ui";

type Falha =
  | { tipo: "repetida"; mensagem: string; purchaseId: string }
  | { tipo: "sefaz"; mensagem: string; conteudo: string }
  | { tipo: "erro"; mensagem: string };

/**
 * Registra uma compra a partir da nota fiscal. A pessoa le o QR Code do cupom pela camera, por foto,
 * cola o link do QR Code ou digita os 44 numeros da chave. A API consulta a SEFAZ e devolve a compra
 * ja com itens, total e forma de pagamento.
 */
export function ImportarNotaDialog({
  familyId,
  onClose,
  onImportada,
}: {
  familyId: string;
  onClose: () => void;
  onImportada: (purchaseId: string) => void;
}) {
  const [modo, setModo] = useState<"camera" | "chave">("camera");
  const [chave, setChave] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [falha, setFalha] = useState<Falha | null>(null);
  const [concluida, setConcluida] = useState<ResultadoDaImportacao | null>(null);
  // Remonta o leitor para ler de novo depois de uma falha
  const [leitura, setLeitura] = useState(0);

  async function importar(conteudo: string, apenasChave = false) {
    setFalha(null);
    setEnviando(true);
    try {
      const res = await api<ResultadoDaImportacao>(`/families/${familyId}/fiscal-notes/import`, {
        method: "POST",
        body: { conteudo, apenasChave },
      });
      setConcluida(res);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && typeof err.data?.purchaseId === "string") {
        setFalha({ tipo: "repetida", mensagem: err.message, purchaseId: err.data.purchaseId });
      } else if (err instanceof ApiError && err.data?.podeRegistrarSoChave) {
        setFalha({ tipo: "sefaz", mensagem: err.message, conteudo });
      } else {
        setFalha({
          tipo: "erro",
          mensagem: err instanceof ApiError ? err.message : "Sem conexão. Ler a nota precisa de internet, porque os dados vêm da SEFAZ.",
        });
      }
    } finally {
      setEnviando(false);
    }
  }

  // O link do QR Code aparece na consulta completa da SEFAZ e em notas enviadas por e-mail. Ele traz
  // o hash da loja que libera a consulta sem captcha, entao vai inteiro para a API, e nao so a chave.
  // O teclado continua numerico porque quem digita no celular digita a chave, e colar funciona igual
  const linkColado = /^https?:\/\//i.test(chave.trim());
  const chaveDigitada = linkColado ? chaveDoQrCode(chave).replace(/\D/g, "") : chave.replace(/\D/g, "");

  // Sobrou item sem vinculo aprendido, entao a conferencia aparece logo, enquanto a pessoa ainda
  // tem o cupom na mao
  const conferindo =
    concluida?.status === "importada" && concluida.noteId && concluida.vinculos && concluida.vinculos.pendentes > 0
      ? { noteId: concluida.noteId, ...concluida.vinculos }
      : null;

  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/50 p-4 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="importar-nota-titulo"
        className={`max-h-[92vh] w-full overflow-y-auto rounded-2xl bg-surface p-5 shadow-xl ${conferindo ? "max-w-lg" : "max-w-md"}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 id="importar-nota-titulo" className="text-lg font-semibold text-ink">
              Registrar pela nota fiscal
            </h2>
            <p className="mt-1 text-sm text-muted">Os itens, o total e a forma de pagamento vêm direto da SEFAZ.</p>
          </div>
          <Button size="sm" variant="ghost" onClick={onClose} aria-label="Fechar">
            ✕
          </Button>
        </div>

        {concluida && conferindo ? (
          <div className="flex flex-col gap-4">
            <Alert tone="info">
              {conferindo.automaticos > 0 ? (
                <>
                  {conferindo.automaticos === 1 ? "1 item entrou" : `${conferindo.automaticos} itens entraram`} no estoque sozinho
                  {conferindo.automaticos === 1 ? "" : "s"}, confira {conferindo.pendentes === 1 ? "o outro" : `os outros ${conferindo.pendentes}`}.
                </>
              ) : (
                <>
                  Nota lida com {concluida.itens} {concluida.itens === 1 ? "item" : "itens"}, total de{" "}
                  <strong>{formatBRL(concluida.totalValue)}</strong>. Escolha onde cada item entra no estoque.
                </>
              )}
            </Alert>
            <ConferirItens
              familyId={familyId}
              noteId={conferindo.noteId}
              onConcluida={() => onImportada(concluida.purchaseId)}
              onPular={() => onImportada(concluida.purchaseId)}
            />
          </div>
        ) : concluida ? (
          <div className="flex flex-col gap-4">
            <Alert tone="info">
              {concluida.status === "importada" ? (
                <>
                  Nota lida com {concluida.itens} {concluida.itens === 1 ? "item" : "itens"}, total de{" "}
                  <strong>{formatBRL(concluida.totalValue)}</strong>.
                  {concluida.vinculos && concluida.vinculos.automaticos > 0
                    ? ` ${concluida.vinculos.automaticos === 1 ? "1 item entrou" : `${concluida.vinculos.automaticos} itens entraram`} no estoque.`
                    : null}
                </>
              ) : (
                <>Nota registrada só pela chave. Informe o valor da compra na próxima tela.</>
              )}
            </Alert>
            <Button size="lg" onClick={() => onImportada(concluida.purchaseId)}>
              Ver a compra
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex gap-2 rounded-xl bg-surface-2 p-1 text-sm">
              {(["camera", "chave"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setModo(m);
                    setFalha(null);
                  }}
                  className={`flex-1 rounded-lg py-2 font-medium transition ${modo === m ? "bg-surface text-ink shadow-sm" : "text-muted"}`}
                >
                  {m === "camera" ? "Ler QR Code" : "Digitar ou colar"}
                </button>
              ))}
            </div>

            {falha ? (
              <div className="flex flex-col gap-2">
                <Alert>{falha.mensagem}</Alert>
                {falha.tipo === "repetida" ? (
                  <Button variant="secondary" onClick={() => onImportada(falha.purchaseId)}>
                    Abrir a compra desta nota
                  </Button>
                ) : null}
                {falha.tipo === "sefaz" ? (
                  <Button variant="secondary" loading={enviando} onClick={() => importar(falha.conteudo, true)}>
                    Registrar só com a chave
                  </Button>
                ) : null}
                {modo === "camera" ? (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setFalha(null);
                      setLeitura((n) => n + 1);
                    }}
                  >
                    Ler outro QR Code
                  </Button>
                ) : null}
              </div>
            ) : null}

            {enviando ? (
              <div className="flex flex-col items-center gap-3 py-8 text-center">
                <span className="h-7 w-7 animate-spin rounded-full border-2 border-brand/30 border-t-brand" />
                <p className="text-sm text-muted">Consultando a nota na SEFAZ…</p>
              </div>
            ) : modo === "camera" ? (
              !falha ? <LeitorQrCode key={leitura} onLido={(texto) => importar(texto)} /> : null
            ) : (
              <form
                className="flex flex-col gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  importar(linkColado ? chave.trim() : chaveDigitada);
                }}
              >
                <Input
                  label="Chave de acesso ou link do QR Code"
                  name="chave"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="44 números, ou cole o link do QR Code"
                  value={chave}
                  onChange={(e) => setChave(e.target.value)}
                  hint={
                    linkColado
                      ? chaveDigitada.length === 44
                        ? "Link do QR Code: a nota vem com os itens"
                        : "Este link não traz uma chave de nota fiscal"
                      : `${chaveDigitada.length} de 44 números`
                  }
                />
                <p className="text-xs text-muted">
                  Só com a chave a SEFAZ não libera os itens sem captcha, então a compra entra com o CNPJ da loja, o
                  número da nota e o mês, e você informa o valor. Com o link do QR Code, que aparece na consulta
                  completa da SEFAZ em Inf. Adicionais, tudo é preenchido sozinho, como na leitura pela câmera.
                </p>
                <Button type="submit" disabled={chaveDigitada.length !== 44}>
                  Registrar nota
                </Button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
