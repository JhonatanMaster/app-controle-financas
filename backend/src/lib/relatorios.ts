/**
 * Preparacao dos relatorios de custo total, manutencao e combustivel.
 *
 * O banco entrega o relatorio ja somado, dentro do que o RLS deixa a pessoa ver. Aqui ele ganha as
 * porcentagens, os avisos e a descricao do documento, que o PDF so desenha.
 */
import { z } from "zod";

export const TITULOS = {
  total: "Custo total",
  manutencao: "Manutenção de veículos",
  combustivel: "Combustível",
} as const;

export type TipoDeRelatorio = keyof typeof TITULOS;

export const tipoSchema = z.enum(["total", "manutencao", "combustivel"]);

const PREFIXO_DO_ARQUIVO: Record<TipoDeRelatorio, string> = {
  total: "custo-total",
  manutencao: "manutencao",
  combustivel: "combustivel",
};

export type Periodo = { de: string; ate: string };

/** Primeiro dia que ja nao cabe em cinco anos contados a partir de de. Mesma regra do banco */
function limiteDoPeriodo(de: string): string {
  const fim = new Date(`${de}T00:00:00Z`);
  const mes = fim.getUTCMonth();
  fim.setUTCFullYear(fim.getUTCFullYear() + 5);
  // De 29 de fevereiro o JavaScript pula para 1 de marco, e o Postgres fica em 28 de fevereiro
  if (fim.getUTCMonth() !== mes) fim.setUTCDate(0);
  return fim.toISOString().slice(0, 10);
}

const dia = z
  .string()
  .date()
  .refine((valor) => valor >= "1900-01-01" && valor <= "2100-12-31", { message: "Informe datas entre 1900 e 2100" });

const camposDoFiltro = z.object({
  from: dia,
  to: dia,
  vehicleId: z.string().uuid().optional(),
});

type CamposDoFiltro = z.infer<typeof camposDoFiltro>;

function conferirPeriodo({ from, to }: CamposDoFiltro, ctx: z.RefinementCtx) {
  if (from > to) {
    ctx.addIssue({ code: "custom", message: "A data inicial precisa vir antes da final" });
  } else if (to >= limiteDoPeriodo(from)) {
    ctx.addIssue({ code: "custom", message: "O período do relatório pode ter até 5 anos" });
  }
}

export const filtroSchema = camposDoFiltro.superRefine(conferirPeriodo);

export const envioSchema = camposDoFiltro
  .extend({ email: z.string().trim().max(254).email() })
  .superRefine(conferirPeriodo);

// ========== O que o banco devolve

type Categoria = "compras" | "combustivel" | "manutencao";
type TipoDeCombustivel = "gasolina" | "alcool";

export type DadosDoCustoTotal = {
  total: number;
  categorias: { categoria: Categoria; quantidade: number; valor: number }[];
  meses: { mes: string; compras: number; combustivel: number; manutencao: number; total: number }[];
  lancamentos: { data: string; categoria: Categoria; descricao: string; valor: number }[];
  comprasSemValor: number;
  combustivelIndividual: boolean;
  manutencaoIndividual: boolean;
};

export type DadosDaManutencao = {
  total: number;
  quantidade: number;
  veiculo: { id: string; nome: string; cor: string } | null;
  veiculos: { id: string; nome: string; cor: string; quantidade: number; valor: number }[];
  manutencoes: {
    id: string;
    data: string;
    veiculo: string;
    servicos: string[];
    nota: { numero: number | null; emitente: string | null } | null;
    valor: number;
  }[];
  itens: {
    manutencaoId: string;
    data: string;
    veiculo: string;
    nome: string;
    quantidade: number;
    unidade: string | null;
    valorUnitario: number | null;
    valorTotal: number | null;
  }[];
  individual: boolean;
};

export type DadosDoCombustivel = {
  total: number;
  quantidade: number;
  tipos: { tipo: TipoDeCombustivel; quantidade: number; valor: number }[];
  abastecimentos: { data: string; tipo: TipoDeCombustivel; posto: string | null; autor: string | null; valor: number }[];
  individual: boolean;
};

export type DadosDoRelatorio =
  | { tipo: "total"; dados: DadosDoCustoTotal }
  | { tipo: "manutencao"; dados: DadosDaManutencao }
  | { tipo: "combustivel"; dados: DadosDoCombustivel };

// ========== Formatos

const NOME_DA_CATEGORIA: Record<Categoria, string> = {
  compras: "Compras",
  combustivel: "Combustível",
  manutencao: "Manutenção",
};
const NOME_DO_COMBUSTIVEL: Record<TipoDeCombustivel, string> = { gasolina: "Gasolina", alcool: "Álcool" };

const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const decimal = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 });
const porcento = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const mesPorExtenso = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });

/** Valor em reais. O Intl separa o simbolo com espaco rigido, que nem todo leitor de PDF copia bem */
export function dinheiro(valor: number): string {
  return moeda.format(valor).replace(/\u00a0/g, " ");
}

export function dataBr(data: string): string {
  return data.split("-").reverse().join("/");
}

export function periodoBr({ de, ate }: Periodo): string {
  return `${dataBr(de)} a ${dataBr(ate)}`;
}

function mesBr(mes: string): string {
  return mesPorExtenso.format(new Date(`${mes}-01T00:00:00Z`));
}

/** Data e hora de Brasilia, qualquer que seja o fuso do servidor */
export function emissaoBr(agora: Date): string {
  const partes = { timeZone: "America/Sao_Paulo" } as const;
  const data = agora.toLocaleDateString("pt-BR", { ...partes, day: "2-digit", month: "2-digit", year: "numeric" });
  const hora = agora.toLocaleTimeString("pt-BR", { ...partes, hour: "2-digit", minute: "2-digit" });
  return `Emitido em ${data} às ${hora}`;
}

export function nomeDoArquivo(tipo: TipoDeRelatorio, { de, ate }: Periodo): string {
  return `${PREFIXO_DO_ARQUIVO[tipo]}_${de}_a_${ate}.pdf`;
}

/**
 * Participacao de cada valor com uma casa decimal, fechando 100,0. O arredondamento comum daria 99,9
 * ou 100,1, entao os decimos que faltam vao para as maiores sobras.
 */
export function participacoes(valores: number[]): number[] {
  const total = valores.reduce((soma, valor) => soma + valor, 0);
  if (total <= 0) return valores.map(() => 0);

  const decimos = valores.map((valor) => (valor / total) * 1000);
  const inteiros = decimos.map(Math.floor);
  const faltam = 1000 - inteiros.reduce((soma, parte) => soma + parte, 0);
  const porSobra = decimos
    .map((valor, indice) => ({ indice, sobra: valor - inteiros[indice] }))
    .sort((a, b) => b.sobra - a.sobra || a.indice - b.indice);
  for (const { indice } of porSobra.slice(0, faltam)) inteiros[indice] += 1;
  return inteiros.map((parte) => parte / 10);
}

function comParticipacao<T extends { valor: number }>(linhas: T[]): (T & { participacao: number })[] {
  const partes = participacoes(linhas.map((linha) => linha.valor));
  return linhas.map((linha, indice) => ({ ...linha, participacao: partes[indice] }));
}

// ========== Resposta da API

function avisosDo(relatorio: DadosDoRelatorio): string[] {
  const visiveis = "Entram só os lançamentos visíveis para quem emitiu este relatório.";
  if (relatorio.tipo === "manutencao") {
    return relatorio.dados.individual ? [`As manutenções estão no modo individual. ${visiveis}`] : [];
  }
  if (relatorio.tipo === "combustivel") {
    return relatorio.dados.individual ? [`O combustível está no modo individual. ${visiveis}`] : [];
  }

  const { comprasSemValor, combustivelIndividual, manutencaoIndividual } = relatorio.dados;
  const avisos: string[] = [];
  if (comprasSemValor === 1) avisos.push("1 compra finalizada sem valor informado ficou fora da soma.");
  if (comprasSemValor > 1) avisos.push(`${comprasSemValor} compras finalizadas sem valor informado ficaram fora da soma.`);
  if (combustivelIndividual && manutencaoIndividual) {
    avisos.push(`O combustível e as manutenções estão no modo individual. ${visiveis}`);
  } else if (combustivelIndividual) {
    avisos.push(`O combustível está no modo individual. ${visiveis}`);
  } else if (manutencaoIndividual) {
    avisos.push(`As manutenções estão no modo individual. ${visiveis}`);
  }
  return avisos;
}

/** Relatorio no formato da API, com nomes para mostrar, participacoes e avisos */
export function prepararRelatorio(relatorio: DadosDoRelatorio, familia: string, periodo: Periodo) {
  const comum = { titulo: TITULOS[relatorio.tipo], familia, periodo, avisos: avisosDo(relatorio) };

  switch (relatorio.tipo) {
    case "total": {
      const categorias = comParticipacao(relatorio.dados.categorias).map((linha) => ({
        ...linha,
        nome: NOME_DA_CATEGORIA[linha.categoria],
      }));
      return { tipo: relatorio.tipo, ...comum, ...relatorio.dados, categorias };
    }
    case "manutencao":
      return {
        tipo: relatorio.tipo,
        ...comum,
        ...relatorio.dados,
        veiculos: comParticipacao(relatorio.dados.veiculos),
      };
    case "combustivel": {
      const tipos = comParticipacao(relatorio.dados.tipos).map((linha) => ({
        ...linha,
        nome: NOME_DO_COMBUSTIVEL[linha.tipo],
      }));
      return { tipo: relatorio.tipo, ...comum, ...relatorio.dados, tipos };
    }
  }
}

export type Relatorio = ReturnType<typeof prepararRelatorio>;

// ========== Descricao do documento

export type Coluna = { titulo: string; largura: number; aDireita?: boolean };

export type Quadro = {
  titulo: string;
  nota?: string;
  colunas: Coluna[];
  linhas: string[][];
  total?: string[];
  /** Texto no lugar das linhas quando nao ha nenhuma */
  vazio: string;
};

export type Documento = {
  titulo: string;
  periodo: string;
  identificacao: [rotulo: string, valor: string][];
  total: string;
  quadros: Quadro[];
  observacoes: string[];
};

// As larguras de cada quadro somam 511 pontos, a area util da pagina

const contagem = (linhas: { quantidade: number }[]) => String(linhas.reduce((soma, l) => soma + l.quantidade, 0));

/** Quadro de resumo, igual nos tres relatorios, com participacao e valor de cada linha */
function quadroDeResumo(
  titulo: string,
  primeiraColuna: string,
  linhas: { nome: string; quantidade: number; participacao: number; valor: number }[],
  total: number,
): Quadro {
  return {
    titulo,
    colunas: [
      { titulo: primeiraColuna, largura: 241 },
      { titulo: "Registros", largura: 80, aDireita: true },
      { titulo: "Part.", largura: 80, aDireita: true },
      { titulo: "Valor", largura: 110, aDireita: true },
    ],
    linhas: linhas.map((l) => [l.nome, String(l.quantidade), `${porcento.format(l.participacao)}%`, dinheiro(l.valor)]),
    total: ["TOTAL", contagem(linhas), total > 0 ? "100,0%" : "0,0%", dinheiro(total)],
    vazio: "Nenhum registro no período.",
  };
}

function quadrosDoRelatorio(relatorio: Relatorio): Quadro[] {
  const { total } = relatorio;
  const totalEm = (colunas: number) => ["TOTAL", ...Array<string>(colunas - 2).fill(""), dinheiro(total)];

  if (relatorio.tipo === "total") {
    const quadros = [quadroDeResumo("Composição do custo", "Categoria", relatorio.categorias, total)];
    if (relatorio.meses.length > 1) {
      const valorDa = (categoria: Categoria) =>
        dinheiro(relatorio.categorias.find((c) => c.categoria === categoria)?.valor ?? 0);
      quadros.push({
        titulo: "Evolução mensal",
        colunas: [
          { titulo: "Mês", largura: 131 },
          { titulo: "Compras", largura: 95, aDireita: true },
          { titulo: "Combustível", largura: 95, aDireita: true },
          { titulo: "Manutenção", largura: 95, aDireita: true },
          { titulo: "Total", largura: 95, aDireita: true },
        ],
        linhas: relatorio.meses.map((m) => [
          mesBr(m.mes),
          ...[m.compras, m.combustivel, m.manutencao, m.total].map(dinheiro),
        ]),
        total: ["TOTAL", valorDa("compras"), valorDa("combustivel"), valorDa("manutencao"), dinheiro(total)],
        vazio: "Nenhum mês no período.",
      });
    }
    quadros.push({
      titulo: "Lançamentos",
      colunas: [
        { titulo: "Data", largura: 60 },
        { titulo: "Categoria", largura: 75 },
        { titulo: "Descrição", largura: 286 },
        { titulo: "Valor", largura: 90, aDireita: true },
      ],
      linhas: relatorio.lancamentos.map((l) => [
        dataBr(l.data),
        NOME_DA_CATEGORIA[l.categoria],
        l.descricao,
        dinheiro(l.valor),
      ]),
      total: totalEm(4),
      vazio: "Nenhum lançamento no período.",
    });
    return quadros;
  }

  if (relatorio.tipo === "manutencao") {
    const quadros: Quadro[] = [];
    if (!relatorio.veiculo) {
      const veiculos = relatorio.veiculos.map((v) => ({ ...v, nome: `${v.nome}, ${v.cor}` }));
      quadros.push(quadroDeResumo("Resumo por veículo", "Veículo", veiculos, total));
    }
    quadros.push({
      titulo: "Manutenções do período",
      colunas: [
        { titulo: "Data", largura: 60 },
        { titulo: "Veículo", largura: 110 },
        { titulo: "Serviços", largura: 186 },
        { titulo: "Nota", largura: 70 },
        { titulo: "Valor", largura: 85, aDireita: true },
      ],
      linhas: relatorio.manutencoes.map((m) => [
        dataBr(m.data),
        m.veiculo,
        m.servicos.join(", "),
        m.nota ? (m.nota.numero === null ? "Sim" : `Nº ${m.nota.numero}`) : "Sem nota",
        dinheiro(m.valor),
      ]),
      total: totalEm(5),
      vazio: "Nenhuma manutenção no período.",
    });
    if (relatorio.itens.length > 0) {
      quadros.push({
        titulo: "Itens das notas",
        nota: "Informativo. Os itens não somam ao total, que usa o valor de cada manutenção.",
        colunas: [
          { titulo: "Data", largura: 60 },
          { titulo: "Veículo", largura: 90 },
          { titulo: "Item", largura: 151 },
          { titulo: "Qtd.", largura: 60, aDireita: true },
          { titulo: "Unitário", largura: 75, aDireita: true },
          { titulo: "Total", largura: 75, aDireita: true },
        ],
        linhas: relatorio.itens.map((i) => [
          dataBr(i.data),
          i.veiculo,
          i.nome,
          [decimal.format(i.quantidade), i.unidade].filter(Boolean).join(" "),
          i.valorUnitario === null ? "" : dinheiro(i.valorUnitario),
          i.valorTotal === null ? "" : dinheiro(i.valorTotal),
        ]),
        vazio: "",
      });
    }
    return quadros;
  }

  return [
    quadroDeResumo("Resumo por tipo", "Combustível", relatorio.tipos, total),
    {
      titulo: "Abastecimentos do período",
      colunas: [
        { titulo: "Data", largura: 60 },
        { titulo: "Combustível", largura: 75 },
        { titulo: "Posto", largura: 166 },
        { titulo: "Por", largura: 120 },
        { titulo: "Valor", largura: 90, aDireita: true },
      ],
      linhas: relatorio.abastecimentos.map((a) => [
        dataBr(a.data),
        NOME_DO_COMBUSTIVEL[a.tipo],
        a.posto ?? "",
        a.autor ?? "",
        dinheiro(a.valor),
      ]),
      total: totalEm(5),
      vazio: "Nenhum abastecimento no período.",
    },
  ];
}

/** Tudo o que o PDF mostra, ja em texto. Quem desenha so decide posicao e quebra de pagina */
export function descreverDocumento(relatorio: Relatorio): Documento {
  const periodo = periodoBr(relatorio.periodo);
  const identificacao: Documento["identificacao"] = [
    ["Família", relatorio.familia],
    ["Período", periodo],
  ];
  const observacoes = [...relatorio.avisos];
  if (relatorio.tipo === "manutencao") {
    const { veiculo } = relatorio;
    identificacao.push(["Veículo", veiculo ? `${veiculo.nome}, ${veiculo.cor}` : "Todos os veículos"]);
    observacoes.unshift("O valor é único por manutenção, mesmo com vários serviços.");
  }

  return {
    titulo: relatorio.titulo,
    periodo,
    identificacao,
    total: dinheiro(relatorio.total),
    quadros: quadrosDoRelatorio(relatorio).map((quadro, indice) => ({
      ...quadro,
      titulo: `${indice + 1}. ${quadro.titulo}`,
    })),
    observacoes,
  };
}
