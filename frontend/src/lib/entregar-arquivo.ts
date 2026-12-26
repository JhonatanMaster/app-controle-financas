import { baixarArquivo } from "./nota-fiscal";

/**
 * No iPhone com o app instalado na tela de inicio, o download por link pode nao fazer nada, entao no
 * aparelho de toque o arquivo sai pela folha de compartilhar, que tambem salva.
 */
function preferemCompartilhar(arquivo: File) {
  return window.matchMedia("(pointer: coarse)").matches && !!navigator.canShare?.({ files: [arquivo] });
}

/**
 * Entrega o arquivo pela folha de compartilhar ou por download.
 *
 * O navegador so abre a folha logo depois de um toque. Se a espera pela rede consumiu esse prazo, o
 * retorno e precisa_de_toque, e quem chamou mostra um botao para tentar de novo com o arquivo pronto.
 */
export async function entregarArquivo(arquivo: File): Promise<"entregue" | "precisa_de_toque"> {
  if (preferemCompartilhar(arquivo)) {
    try {
      // Sem titulo nem texto, porque alguns aplicativos mandariam os dois no lugar do arquivo
      await navigator.share({ files: [arquivo] });
      return "entregue";
    } catch (err) {
      const nome = err instanceof DOMException ? err.name : "";
      // A pessoa fechou a folha sem escolher
      if (nome === "AbortError") return "entregue";
      if (nome === "NotAllowedError") return "precisa_de_toque";
    }
  }
  baixarArquivo(arquivo.name, arquivo);
  return "entregue";
}
