import { periodoDoAtalho } from "./periods";

// ========== Resposta da API

export type TipoDeRelatorio = "total" | "manutencao" | "combustivel";

type Comum = {
  titulo: string;
  periodo: { de: string; ate: string };
  avisos: string[];
  total: number;
};

/** Linha de resumo. A participacao ja vem em porcentagem e fecha 100 com as outras */
export type LinhaDeResumo = { nome: string; quantidade: number; valor: number; participacao: number };

type Categoria = "compras" | "combustivel" | "manutencao";

export type RelatorioTotal = Comum & {
  tipo: "total";
  categorias: (LinhaDeResumo & { categoria: Categoria })[];
  meses: ({ mes: string; total: number } & Record<Categoria, number>)[];
  lancamentos: { data: string; categoria: Categoria; descricao: string; valor: number }[];
};

export type ItemDaManutencao = {
  manutencaoId: string;
  nome: string;
  quantidade: number;
  unidade: string | null;
  valorUnitario: number | null;
  valorTotal: number | null;
};

export type RelatorioDeManutencao = Comum & {
  tipo: "manutencao";
  quantidade: number;
  /** Preenchido quando o relatorio e de um veiculo so */
  veiculo: { id: string; nome: string; cor: string } | null;
  veiculos: (LinhaDeResumo & { id: string; cor: string })[];
  manutencoes: {
    id: string;
    data: string;
    veiculo: string;
    servicos: string[];
    nota: { numero: number | null; emitente: string | null } | null;
    valor: number;
  }[];
  itens: ItemDaManutencao[];
};

export type RelatorioDeCombustivel = Comum & {
  tipo: "combustivel";
  quantidade: number;
  tipos: (LinhaDeResumo & { tipo: "gasolina" | "alcool" })[];
  abastecimentos: { data: string; tipo: "gasolina" | "alcool"; posto: string | null; autor: string | null; valor: number }[];
};

export type Relatorio = RelatorioTotal | RelatorioDeManutencao | RelatorioDeCombustivel;

export function relatorioVazio(relatorio: Relatorio): boolean {
  return relatorio.tipo === "total" ? relatorio.lancamentos.length === 0 : relatorio.quantidade === 0;
}

// ========== Filtro

export type Filtro = {
  tipo: TipoDeRelatorio;
  de: string;
  ate: string;
  /** Continua guardado ao olhar outro tipo, mas so a manutencao usa */
  veiculo: string | null;
};

const TIPOS: string[] = ["total", "manutencao", "combustivel"] satisfies TipoDeRelatorio[];
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Filtro do endereco da pagina. O que faltar ou vier quebrado cai no padrao, o mes anterior inteiro */
export function lerFiltro(params: { get(nome: string): string | null }, hoje: Date): Filtro {
  const tipo = params.get("tipo") ?? "";
  const de = params.get("de") ?? "";
  const ate = params.get("ate") ?? "";
  const veiculo = params.get("veiculo") ?? "";
  return {
    tipo: TIPOS.includes(tipo) ? (tipo as TipoDeRelatorio) : "total",
    ...(DATA.test(de) && DATA.test(ate) ? { de, ate } : periodoDoAtalho("mes_anterior", hoje)),
    veiculo: UUID.test(veiculo) ? veiculo : null,
  };
}

export function buscaDoFiltro({ tipo, de, ate, veiculo }: Filtro): string {
  const params = new URLSearchParams({ tipo, de, ate });
  if (tipo === "manutencao" && veiculo) params.set("veiculo", veiculo);
  return `?${params}`;
}

/** Consulta que a API espera, igual para ver o relatorio e para baixar o PDF */
export function consultaDoRelatorio({ tipo, de, ate, veiculo }: Filtro): string {
  const params = new URLSearchParams({ from: de, to: ate });
  if (tipo === "manutencao" && veiculo) params.set("vehicleId", veiculo);
  return params.toString();
}
