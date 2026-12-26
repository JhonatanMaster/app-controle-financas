import { chaveDoQrCode, chaveValida } from "@/lib/nota-fiscal";

/** Codigo achado na imagem, com os nomes de formato do BarcodeDetector */
export type CodigoLido = { formato: string; texto: string };

export type NotaEscaneada =
  /** Texto do QR Code como veio, que na NFCe e a URL da consulta publica da SEFAZ */
  | { origem: "qrcode"; conteudo: string }
  /** Chave de acesso lida do codigo de barras, que nao traz itens nem valor */
  | { origem: "barras"; conteudo: string; modelo: 55 | 65 };

/** Modelo do documento da chave, ou null quando a chave nao e de NFe nem de NFCe */
function modeloDaNota(chave: string): 55 | 65 | null {
  if (!chaveValida(chave)) return null;
  const modelo = Number(chave.slice(20, 22));
  return modelo === 55 || modelo === 65 ? modelo : null;
}

/**
 * Escolhe a nota entre todos os codigos de um quadro. Produtos e etiquetas tambem usam CODE 128, entao
 * so vale o que for uma chave de acesso. O QR Code com a chave vem antes porque libera os itens, e um
 * QR Code qualquer fica por ultimo para um de propaganda nao passar na frente da chave impressa.
 * @returns A nota, se houver, e se algum codigo de barras foi recusado.
 */
export function escolherNota(codigos: CodigoLido[]): { nota: NotaEscaneada | null; recusouBarras: boolean } {
  const qrCodes = codigos.filter((c) => c.formato === "qr_code" && c.texto).map((c) => c.texto);
  const barras = codigos.filter((c) => c.formato === "code_128").map((c) => c.texto.trim());

  const qrDaNota = qrCodes.find((texto) => modeloDaNota(chaveDoQrCode(texto)));
  if (qrDaNota) return { nota: { origem: "qrcode", conteudo: qrDaNota }, recusouBarras: false };

  for (const texto of barras) {
    const modelo = modeloDaNota(texto);
    if (modelo) return { nota: { origem: "barras", conteudo: texto, modelo }, recusouBarras: false };
  }

  if (qrCodes.length > 0) return { nota: { origem: "qrcode", conteudo: qrCodes[0] }, recusouBarras: false };
  return { nota: null, recusouBarras: barras.length > 0 };
}

type Fonte = HTMLVideoElement | HTMLImageElement;

export type LeitorDeCodigos = {
  /** Verdadeiro quando o aparelho so conseguiu carregar o jsQR, que nao le codigo de barras */
  soQrCode: boolean;
  ler: (fonte: Fonte) => Promise<CodigoLido[]>;
};

type BarcodeDetectorLike = {
  detect(source: CanvasImageSource): Promise<{ rawValue: string; format: string }[]>;
};
type BarcodeDetectorCtor = {
  new (options: { formats: string[] }): BarcodeDetectorLike;
  getSupportedFormats(): Promise<string[]>;
};

const FORMATOS = ["qr_code", "code_128"];

// A chave no codigo de barras tem 277 barras finas, que somem se a imagem encolher demais. A camera
// entra inteira, e a foto, lida uma vez so, pode ser maior
const LADO_MAXIMO_VIDEO = 1920;
const LADO_MAXIMO_FOTO = 3200;
const LADO_MAXIMO_JSQR = 1024;

function criarCaptura() {
  const canvas = document.createElement("canvas");
  return (fonte: Fonte, ladoMaximo: number): ImageData | null => {
    const largura = fonte instanceof HTMLVideoElement ? fonte.videoWidth : fonte.naturalWidth;
    const altura = fonte instanceof HTMLVideoElement ? fonte.videoHeight : fonte.naturalHeight;
    if (!largura || !altura) return null;
    const escala = Math.min(1, ladoMaximo / Math.max(largura, altura));
    canvas.width = Math.round(largura * escala);
    canvas.height = Math.round(altura * escala);
    const contexto = canvas.getContext("2d", { willReadFrequently: true });
    if (!contexto) return null;
    contexto.drawImage(fonte, 0, 0, canvas.width, canvas.height);
    return contexto.getImageData(0, 0, canvas.width, canvas.height);
  };
}

/** Detector do proprio navegador, como no Chrome do Android, que le mais rapido e gasta menos bateria */
async function criarNativo(): Promise<LeitorDeCodigos | null> {
  const Nativo = (globalThis as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
  if (!Nativo) return null;
  try {
    // Alguns navegadores expoem a classe sem suportar os dois formatos
    const suportados = await Nativo.getSupportedFormats();
    if (!FORMATOS.every((formato) => suportados.includes(formato))) return null;
    const detector = new Nativo({ formats: FORMATOS });
    return {
      soQrCode: false,
      ler: async (fonte) => (await detector.detect(fonte)).map((c) => ({ formato: c.format, texto: c.rawValue })),
    };
  } catch {
    return null;
  }
}

/** ZXing em WebAssembly, para o Safari e os navegadores sem detector proprio */
async function criarZxing(): Promise<LeitorDeCodigos | null> {
  try {
    const { prepareZXingModule, purgeZXingModule, readBarcodes, ZXING_WASM_VERSION } = await import("zxing-wasm/reader");
    try {
      await prepareZXingModule({
        overrides: {
          // Sem isto o pacote busca o arquivo num CDN. O nome vem de scripts/copiar-wasm.mjs
          locateFile: (arquivo, prefixo) =>
            arquivo.endsWith(".wasm") ? `/wasm/zxing_reader-${ZXING_WASM_VERSION}.wasm` : prefixo + arquivo,
        },
        fireImmediately: true,
      });
    } catch (err) {
      // O pacote guarda a carga que falhou, e sem limpar ele nunca tentaria de novo
      purgeZXingModule();
      throw err;
    }

    const capturar = criarCaptura();
    return {
      soQrCode: false,
      ler: async (fonte) => {
        const imagem = capturar(fonte, fonte instanceof HTMLVideoElement ? LADO_MAXIMO_VIDEO : LADO_MAXIMO_FOTO);
        if (!imagem) return [];
        const achados = await readBarcodes(imagem, { formats: ["QRCode", "Code128"], textMode: "Plain" });
        return achados.map((c) => ({ formato: c.symbology === "Code128" ? "code_128" : "qr_code", texto: c.text }));
      },
    };
  } catch {
    return null;
  }
}

async function criarJsQr(): Promise<LeitorDeCodigos> {
  const { default: jsQR } = await import("jsqr");
  const capturar = criarCaptura();
  return {
    soQrCode: true,
    ler: async (fonte) => {
      const imagem = capturar(fonte, LADO_MAXIMO_JSQR);
      const achado = imagem && jsQR(imagem.data, imagem.width, imagem.height, { inversionAttempts: "attemptBoth" });
      return achado ? [{ formato: "qr_code", texto: achado.data }] : [];
    },
  };
}

let completo: Promise<LeitorDeCodigos | null> | null = null;

/**
 * Prepara o melhor leitor do aparelho. O leitor completo e reaproveitado entre a camera e a foto. Se
 * ele nao carregar, por exemplo sem sinal, a proxima chamada tenta de novo.
 */
export async function prepararLeitor(): Promise<LeitorDeCodigos> {
  completo ??= criarNativo().then((nativo) => nativo ?? criarZxing());
  const leitor = await completo;
  if (leitor) return leitor;
  completo = null;
  return criarJsQr();
}
