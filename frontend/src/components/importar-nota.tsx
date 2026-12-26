"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { formatBRL } from "@/lib/format";
import { chaveDoQrCode } from "@/lib/nota-fiscal";
import type { NotaEscaneada } from "@/lib/leitor-codigos";
import type { ResultadoDaImportacao } from "@/lib/types";
import { ConferirItens } from "@/components/conferir-itens";
import { LeitorDeCodigo, MODOS_DO_LEITOR, type ModoDoLeitor } from "@/components/leitor-de-codigo";
import { Alert, Button, Input, Segmentado } from "@/components/ui";

type Falha =
  | { tipo: "repetida"; mensagem: string; purchaseId: string }
  | { tipo: "em_manutencao"; mensagem: string; maintenanceId: string }
  | { tipo: "sefaz"; mensagem: string; conteudo: string }
  | { tipo: "erro"; mensagem: string };

type Modo = ModoDoLeitor | "chave";

const MODOS: { valor: Modo; texto: string }[] = [...MODOS_DO_LEITOR, { valor: "chave", texto: "Digitar" }];

/**
 * Registra uma compra a partir da nota fiscal. A pessoa le o QR Code ou o codigo de barras pela camera
 * ou por foto, cola o link do QR Code ou digita os 44 numeros da chave. Com o QR Code a API consulta a
 * SEFAZ e devolve a compra ja com itens, total e forma de pagamento. A chave sozinha nao traz nada disso.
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
  const router = useRouter();
  const [modo, setModo] = useState<Modo>("qrcode");
  const [chave, setChave] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [falha, setFalha] = useState<Falha | null>(null);
  const [concluida, setConcluida] = useState<ResultadoDaImportacao | null>(null);
  // Remonta o leitor para ler de novo depois de uma falha
  const [leitura, setLeitura] = useState(0);
  // Chave de NFCe lida das barras, esperando a pessoa decidir se prefere o QR Code
  const [chaveDoCupom, setChaveDoCupom] = useState<string | null>(null);

  function trocarModo(novo: Modo) {
    setModo(novo);
    setFalha(null);
    setChaveDoCupom(null);
  }

  // No cupom o QR Code esta ali do lado e traz os itens, entao vale oferecer antes de registrar a
  // compra vazia. A NFe em folha costuma vir sem QR Code, e segue direto
  function aoLer(nota: NotaEscaneada) {
    // As barras tambem sao lidas com a moldura do QR Code, e os textos da tela seguem o que foi lido
    if (nota.origem === "barras") setModo("barras");
    if (nota.origem === "barras" && nota.modelo === 65) setChaveDoCupom(nota.conteudo);
    else importar(nota.conteudo);
  }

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
      } else if (err instanceof ApiError && err.status === 409 && typeof err.data?.maintenanceId === "string") {
        setFalha({ tipo: "em_manutencao", mensagem: err.message, maintenanceId: err.data.maintenanceId });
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
            <p className="mt-1 text-sm text-muted">
              {modo === "barras"
                ? "O código de barras traz só a chave. A compra entra sem os itens, e você informa o valor depois."
                : "Os itens, o total e a forma de pagamento vêm direto da SEFAZ."}
            </p>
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
            <Segmentado rotulo="Como informar a nota" opcoes={MODOS} valor={modo} onChange={trocarModo} />

            {falha ? (
              <div className="flex flex-col gap-2">
                <Alert>{falha.mensagem}</Alert>
                {falha.tipo === "repetida" ? (
                  <Button variant="secondary" onClick={() => onImportada(falha.purchaseId)}>
                    Abrir a compra desta nota
                  </Button>
                ) : null}
                {falha.tipo === "em_manutencao" ? (
                  <Button variant="secondary" onClick={() => router.push(`/app/manutencoes/${falha.maintenanceId}`)}>
                    Abrir a manutenção desta nota
                  </Button>
                ) : null}
                {falha.tipo === "sefaz" ? (
                  <Button variant="secondary" loading={enviando} onClick={() => importar(falha.conteudo, true)}>
                    Registrar só com a chave
                  </Button>
                ) : null}
                {modo !== "chave" ? (
                  <Button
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

            {enviando ? (
              <div className="flex flex-col items-center gap-3 py-8 text-center">
                <span className="h-7 w-7 animate-spin rounded-full border-2 border-brand/30 border-t-brand" />
                <p className="text-sm text-muted">{modo === "barras" ? "Registrando a nota…" : "Consultando a nota na SEFAZ…"}</p>
              </div>
            ) : chaveDoCupom ? (
              <div className="flex flex-col gap-2">
                <Alert tone="info">
                  Este é um cupom do caixa, e o QR Code dele traz os itens, o total e a forma de pagamento. Pelo código de barras a
                  compra entra só com a chave, e você informa o valor depois.
                </Alert>
                <Button onClick={() => trocarModo("qrcode")}>Ler o QR Code</Button>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setChaveDoCupom(null);
                    importar(chaveDoCupom);
                  }}
                >
                  Continuar só com a chave
                </Button>
              </div>
            ) : modo !== "chave" ? (
              !falha ? <LeitorDeCodigo key={leitura} modo={modo} onLido={aoLer} /> : null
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
