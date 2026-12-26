/**
 * Copia o leitor de codigos do pacote zxing-wasm para public, porque por padrao ele viria de um CDN.
 *
 * Roda antes de todo dev e build, inclusive no Docker, e a copia fica fora do Git. Com a versao do
 * pacote no nome, o cache do navegador nunca entrega um wasm antigo para o codigo novo.
 */
import { copyFileSync, mkdirSync, readFileSync, rmSync } from "node:fs";

const raiz = new URL("../", import.meta.url);
const pacote = new URL("node_modules/zxing-wasm/", raiz);
const destino = new URL("public/wasm/", raiz);

const { version } = JSON.parse(readFileSync(new URL("package.json", pacote), "utf8"));

rmSync(destino, { recursive: true, force: true });
mkdirSync(destino, { recursive: true });
copyFileSync(new URL("dist/reader/zxing_reader.wasm", pacote), new URL(`zxing_reader-${version}.wasm`, destino));
