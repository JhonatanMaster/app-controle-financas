"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui";
import { escolherNota, prepararLeitor, type NotaEscaneada } from "@/lib/leitor-codigos";

export type ModoDoLeitor = "qrcode" | "barras";

/** Opcoes prontas para o Segmentado que troca a moldura */
export const MODOS_DO_LEITOR: { valor: ModoDoLeitor; texto: string }[] = [
  { valor: "qrcode", texto: "QR Code" },
  { valor: "barras", texto: "Barras" },
];

const AVISO_CODIGO_RECUSADO = "Este código não é de nota fiscal. Procure o que tem 44 números.";

const ERRO_DO_LEITOR = "Não foi possível carregar o leitor. Confira a internet e tente de novo, ou digite a chave.";

const INTERVALO_ENTRE_LEITURAS_MS = 200;
const ESPERA_PARA_DICA_MS = 10_000;
const DURACAO_DO_AVISO_MS = 3_000;

function mensagemDeErroDaCamera(erro: unknown) {
  const nome = erro instanceof DOMException ? erro.name : "";
  if (nome === "NotAllowedError" || nome === "SecurityError") {
    return "O acesso à câmera foi negado. Libere a câmera para este site nas configurações do navegador, ou use uma foto do código.";
  }
  if (nome === "NotFoundError" || nome === "OverconstrainedError") {
    return "Nenhuma câmera encontrada neste aparelho. Use uma foto do código ou digite a chave.";
  }
  return "Não foi possível abrir a câmera. Use uma foto do código ou digite a chave.";
}

/**
 * Le a nota pela camera traseira ou por uma foto, no QR Code ou no codigo de barras. O modo muda so a
 * moldura e os textos, porque os dois formatos sao sempre procurados. Para na primeira nota lida, e
 * para ler outra quem usa remonta o componente trocando a key.
 */
export function LeitorDeCodigo({ modo, onLido }: { modo: ModoDoLeitor; onLido: (nota: NotaEscaneada) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const onLidoRef = useRef(onLido);
  // Vale para a camera e para a foto, que podem terminar juntas ou depois de a tela fechar
  const encerradoRef = useRef(false);
  const lendoFotoRef = useRef(false);
  const [erro, setErro] = useState<string | null>(null);
  const [camera, setCamera] = useState<"abrindo" | "aberta" | "fechada">("abrindo");
  const [lendoFoto, setLendoFoto] = useState(false);
  const [soQrCode, setSoQrCode] = useState(false);
  const [recusado, setRecusado] = useState(false);
  // Guarda o modo em que a leitura demorou, para a dica sumir quando a pessoa troca de modo
  const [demorouEm, setDemorouEm] = useState<ModoDoLeitor | null>(null);

  useEffect(() => {
    onLidoRef.current = onLido;
  }, [onLido]);

  const pararCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const entregar = useCallback(
    (nota: NotaEscaneada) => {
      if (encerradoRef.current) return;
      encerradoRef.current = true;
      pararCamera();
      navigator.vibrate?.(60);
      onLidoRef.current(nota);
    },
    [pararCamera],
  );

  useEffect(() => {
    let parado = false;
    let proxima: ReturnType<typeof setTimeout> | undefined;
    let limparAviso: ReturnType<typeof setTimeout> | undefined;
    encerradoRef.current = false;

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        // Fora de HTTPS o navegador nem expoe a camera
        setErro("Este navegador não liberou a câmera. Ela só funciona em conexão segura (https). Use uma foto do código ou digite a chave.");
        setCamera("fechada");
        return;
      }
      // Carrega enquanto a pessoa responde ao pedido de acesso a camera
      const preparando = prepararLeitor().catch(() => null);
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          // Em resolucao menor as barras finas da chave se juntam e nao dao leitura
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
      } catch (err) {
        if (parado) return;
        setErro(mensagemDeErroDaCamera(err));
        setCamera("fechada");
        return;
      }
      const video = videoRef.current;
      if (parado || !video) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      const leitor = await preparando;
      if (parado) return;
      if (!leitor) {
        pararCamera();
        setErro(ERRO_DO_LEITOR);
        setCamera("fechada");
        return;
      }
      setSoQrCode(leitor.soQrCode);
      setCamera("aberta");

      // A proxima tentativa so e marcada quando a anterior termina, entao num aparelho lento elas
      // ficam mais espacadas em vez de se acumular
      const tentar = async () => {
        if (parado || encerradoRef.current) return;
        try {
          if (video.readyState >= 2 && !lendoFotoRef.current) {
            const { nota, recusouBarras } = escolherNota(await leitor.ler(video));
            if (parado) return;
            if (nota) return entregar(nota);
            if (recusouBarras) {
              setRecusado(true);
              clearTimeout(limparAviso);
              limparAviso = setTimeout(() => setRecusado(false), DURACAO_DO_AVISO_MS);
            }
          }
        } catch {
          // Um quadro ruim nao interrompe a leitura
        }
        proxima = setTimeout(tentar, INTERVALO_ENTRE_LEITURAS_MS);
      };
      tentar();
    })();

    return () => {
      parado = true;
      encerradoRef.current = true;
      clearTimeout(proxima);
      clearTimeout(limparAviso);
      pararCamera();
    };
  }, [entregar, pararCamera]);

  useEffect(() => {
    if (camera !== "aberta") return;
    const espera = setTimeout(() => setDemorouEm(modo), ESPERA_PARA_DICA_MS);
    return () => clearTimeout(espera);
  }, [camera, modo]);

  // Quando a camera nao abre, ou o codigo esta amassado, uma foto com mais resolucao costuma resolver
  async function lerFoto(arquivo: File) {
    lendoFotoRef.current = true;
    setLendoFoto(true);
    setErro(null);
    const url = URL.createObjectURL(arquivo);
    try {
      const imagem = new Image();
      imagem.src = url;
      await imagem.decode();
      const leitor = await prepararLeitor().catch(() => null);
      if (!leitor) {
        setErro(ERRO_DO_LEITOR);
        return;
      }
      setSoQrCode(leitor.soQrCode);
      const { nota, recusouBarras } = escolherNota(await leitor.ler(imagem));
      if (nota) entregar(nota);
      else setErro(recusouBarras ? AVISO_CODIGO_RECUSADO : "Não encontrei um código nesta foto. Tente uma mais nítida e de perto.");
    } catch {
      setErro("Não consegui abrir esta imagem.");
    } finally {
      URL.revokeObjectURL(url);
      lendoFotoRef.current = false;
      setLendoFoto(false);
    }
  }

  const dica = recusado
    ? AVISO_CODIGO_RECUSADO
    : demorouEm === modo
      ? "Não conseguiu ler? Aproxime, evite reflexo ou use uma foto."
      : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-black">
        <video ref={videoRef} className="h-full w-full object-cover" muted playsInline aria-label="Imagem da câmera" />
        {/* Moldura so como guia visual, a leitura acontece no quadro inteiro */}
        <div
          className={`pointer-events-none absolute border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)] ${
            modo === "barras" ? "inset-x-[5%] inset-y-[36%] rounded-xl" : "inset-[18%] rounded-2xl"
          }`}
          aria-hidden
        />
        {/* Fundo proprio porque a nota e branca, e a letra branca sumiria em cima dela */}
        {camera !== "fechada" ? (
          <div className="absolute inset-x-0 bottom-0 bg-black/60 px-3 py-2 text-center text-white">
            {camera === "abrindo" ? (
              <p className="text-sm">Abrindo a câmera…</p>
            ) : modo === "barras" ? (
              <>
                <p className="text-sm">Deixe o código de barras inteiro na faixa</p>
                <p className="mt-0.5 text-xs">Fica no topo da NF-e, a nota em folha. No cupom do caixa, use o QR Code.</p>
              </>
            ) : (
              <p className="text-sm">Aponte para o QR Code do cupom</p>
            )}
          </div>
        ) : null}
      </div>

      {/* Sempre na pagina, porque o leitor de tela so anuncia o que muda dentro de uma area que ja existia */}
      <div role="status" className={dica ? undefined : "sr-only"}>
        {dica ? <Alert tone="info">{dica}</Alert> : null}
      </div>
      {soQrCode ? (
        <p className="text-sm text-muted">Neste navegador a câmera só lê QR Code. Para o código de barras, digite os 44 números da chave.</p>
      ) : null}
      {erro ? <div role="alert"><Alert>{erro}</Alert></div> : null}

      <label className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-line bg-surface px-4 py-2.5 text-sm font-medium text-ink hover:bg-surface-2">
        {lendoFoto ? "Lendo a foto…" : "Usar uma foto do código"}
        <input
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          disabled={lendoFoto}
          onChange={(e) => {
            const arquivo = e.target.files?.[0];
            e.target.value = "";
            if (arquivo) lerFoto(arquivo);
          }}
        />
      </label>
    </div>
  );
}
