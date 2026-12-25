"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { formatBRL } from "@/lib/format";
import { quantidadeLegivel, unidadeLegivel, vendidoAPeso } from "@/lib/nota-fiscal";
import { LISTA_GRUPOS } from "@/lib/offline-cache";
import type { ConferenciaDaNota, ItemDaConferencia, StockGroup } from "@/lib/types";
import { useFamilyData } from "@/lib/use-family-data";
import { Alert, Badge, Button, Input, Select, Spinner } from "@/components/ui";

// O fator fica em texto porque a pessoa digita com virgula, e so vira numero no envio
type Escolha =
  | { tipo: "ligar"; stockItemId: string; fator: string }
  | { tipo: "criar"; nome: string; unidade: string; grupoId: string; fator: string }
  | { tipo: "ignorar" }
  | { tipo: "depois" };

type Estado =
  | { fase: "carregando" }
  | { fase: "erro"; mensagem: string }
  | { fase: "pronto" | "enviando"; conferencia: ConferenciaDaNota }
  | { fase: "concluida"; ligados: number };

const CRIAR = "__criar";
const IGNORAR = "__ignorar";
const DEPOIS = "__depois";

// Mesmo teto da API e do banco
const FATOR_MAXIMO = 10000;

function textoDoFator(fator: number) {
  return String(fator).replace(".", ",");
}

function lerFator(texto: string): number | null {
  const n = Number(texto.trim().replace(",", "."));
  return Number.isFinite(n) && n > 0 && n <= FATOR_MAXIMO ? n : null;
}

/** Nome para o item novo, sem tamanho e unidade, que mudam de embalagem para embalagem */
function nomeSugerido(descricao: string) {
  const texto = descricao
    .split(/\s+/)
    .filter((p) => p && !/\d/.test(p) && !/^(kg|g|l|lt|ml|un)$/i.test(p))
    .join(" ")
    .toLowerCase();
  const nome = texto.charAt(0).toUpperCase() + texto.slice(1);
  return (nome || descricao).slice(0, 120);
}

function escolhaInicial(item: ItemDaConferencia): Escolha {
  const s = item.sugestao;
  if (!s) return { tipo: "depois" };
  if (s.acao === "ignorar") return { tipo: "ignorar" };
  return { tipo: "ligar", stockItemId: s.stockItemId, fator: textoDoFator(s.factor) };
}

/**
 * Liga cada item da nota a um item do estoque. Os itens confirmados somam no estoque, e o app
 * lembra a escolha para a proxima nota da mesma loja entrar ligada sem perguntar. Sem moldura,
 * para caber dentro do dialogo da importacao; o ConferirItensDialog e a versao com overlay.
 */
export function ConferirItens({
  familyId,
  noteId,
  onConcluida,
  onPular,
}: {
  familyId: string;
  noteId: string;
  onConcluida: (ligados: number) => void;
  onPular: () => void;
}) {
  const [estado, setEstado] = useState<Estado>({ fase: "carregando" });
  const [escolhas, setEscolhas] = useState<Record<string, Escolha>>({});
  const [erro, setErro] = useState<string | null>(null);
  const [desfazendo, setDesfazendo] = useState<string | null>(null);
  const [verConferidos, setVerConferidos] = useState(false);
  const grupos = useFamilyData(LISTA_GRUPOS, (raw) => (raw as { groups: StockGroup[] }).groups);

  // Guarda o que a pessoa ja escolheu e so preenche os itens que voltaram a ficar pendentes
  const aplicarConferencia = useCallback((conferencia: ConferenciaDaNota) => {
    setEscolhas((atuais) => {
      const novas: Record<string, Escolha> = {};
      for (const item of conferencia.itens) {
        if (item.situacao === "pendente") novas[item.id] = atuais[item.id] ?? escolhaInicial(item);
      }
      return novas;
    });
    setEstado({ fase: "pronto", conferencia });
  }, []);

  // Tentar de novo depois de uma falha so troca a tentativa, e o efeito busca outra vez
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    let ignorar = false;
    api<ConferenciaDaNota>(`/families/${familyId}/fiscal-notes/${noteId}/links`)
      .then((conferencia) => !ignorar && aplicarConferencia(conferencia))
      .catch(
        (err) =>
          !ignorar &&
          setEstado({
            fase: "erro",
            mensagem: err instanceof ApiError ? err.message : "Sem conexão. Ligar os itens ao estoque precisa de internet.",
          }),
      );
    return () => {
      ignorar = true;
    };
  }, [familyId, noteId, tentativa, aplicarConferencia]);

  function tentarDeNovo() {
    setEstado({ fase: "carregando" });
    setTentativa((n) => n + 1);
  }

  if (estado.fase === "carregando") return <Spinner />;

  if (estado.fase === "erro") {
    return (
      <div className="flex flex-col gap-3">
        <Alert>{estado.mensagem}</Alert>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onPular}>
            Pular por agora
          </Button>
          <Button variant="secondary" onClick={tentarDeNovo}>
            Tentar de novo
          </Button>
        </div>
      </div>
    );
  }

  if (estado.fase === "concluida") {
    return (
      <Alert tone="info">
        {estado.ligados === 1 ? "1 item entrou no estoque." : `${estado.ligados} itens entraram no estoque.`}
      </Alert>
    );
  }

  const { conferencia } = estado;
  const enviando = estado.fase === "enviando";
  const pendentes = conferencia.itens.filter((i) => i.situacao === "pendente");
  const conferidos = conferencia.itens.filter((i) => i.situacao !== "pendente");
  const doEstoque = new Map(conferencia.estoque.map((s) => [s.id, s]));

  const unidadeDoDestino = (escolha: Escolha) =>
    escolha.tipo === "ligar" ? (doEstoque.get(escolha.stockItemId)?.unit ?? "un") : escolha.tipo === "criar" ? escolha.unidade.trim() || "un" : "un";

  // O fator de um vinculo aprendido ja foi confirmado antes, entao so e perguntado para item a peso
  // indo para um destino novo
  const pedeFator = (item: ItemDaConferencia, escolha: Escolha) => {
    if (!vendidoAPeso(item.unit) || (escolha.tipo !== "ligar" && escolha.tipo !== "criar")) return false;
    const s = item.sugestao;
    return !(s?.origem === "vinculo" && s.acao === "ligar" && escolha.tipo === "ligar" && escolha.stockItemId === s.stockItemId);
  };

  const invalida = (escolha: Escolha) =>
    (escolha.tipo === "ligar" && lerFator(escolha.fator) === null) ||
    (escolha.tipo === "criar" && (lerFator(escolha.fator) === null || !escolha.nome.trim() || !escolha.unidade.trim()));

  const aEnviar = pendentes.filter((i) => escolhas[i.id] && escolhas[i.id].tipo !== "depois");
  const algumaInvalida = aEnviar.some((i) => invalida(escolhas[i.id]));

  // O banco liga o item novo ao que ja tem o mesmo nome em vez de duplicar. Trocar aqui para ligar
  // nele faz a pergunta do fator usar a unidade do item que existe, e nao a digitada
  const itemDeMesmoNome = (nome: string) => {
    const chave = nome.trim().toLowerCase();
    return chave ? conferencia.estoque.find((s) => s.name.trim().toLowerCase() === chave) : undefined;
  };

  function trocar(item: ItemDaConferencia, valor: string) {
    const s = item.sugestao;
    let nova: Escolha;
    if (valor === CRIAR) {
      const existente = itemDeMesmoNome(nomeSugerido(item.itemName));
      if (existente) {
        trocar(item, existente.id);
        return;
      }
      nova = {
        tipo: "criar",
        nome: nomeSugerido(item.itemName),
        unidade: vendidoAPeso(item.unit) ? unidadeLegivel(item.unit) : "un",
        grupoId: "",
        fator: "1",
      };
    } else if (valor === IGNORAR) {
      nova = { tipo: "ignorar" };
    } else if (valor === DEPOIS) {
      nova = { tipo: "depois" };
    } else {
      // Voltar ao destino do vinculo aprendido recupera o fator dele; outro destino comeca em 1
      const doVinculo = s?.origem === "vinculo" && s.acao === "ligar" && s.stockItemId === valor;
      nova = { tipo: "ligar", stockItemId: valor, fator: doVinculo ? textoDoFator(s.factor) : "1" };
    }
    setEscolhas((atuais) => ({ ...atuais, [item.id]: nova }));
  }

  function alterar(itemId: string, campos: Partial<Escolha>) {
    setEscolhas((atuais) => ({ ...atuais, [itemId]: { ...atuais[itemId], ...campos } as Escolha }));
  }

  async function confirmar() {
    if (aEnviar.length === 0) {
      onPular();
      return;
    }
    setErro(null);
    setEstado({ fase: "enviando", conferencia });
    const vinculos = aEnviar.map((item) => {
      const escolha = escolhas[item.id];
      if (escolha.tipo === "ligar") {
        return { action: "ligar", itemId: item.id, stockItemId: escolha.stockItemId, factor: lerFator(escolha.fator) };
      }
      if (escolha.tipo === "criar") {
        return {
          action: "criar",
          itemId: item.id,
          factor: lerFator(escolha.fator),
          newItem: { name: escolha.nome.trim(), unit: escolha.unidade.trim(), groupId: escolha.grupoId || null },
        };
      }
      return { action: "ignorar", itemId: item.id };
    });
    try {
      const res = await api<{ ligados: number }>(`/families/${familyId}/fiscal-notes/${noteId}/links`, {
        method: "POST",
        body: { vinculos },
      });
      setEstado({ fase: "concluida", ligados: res.ligados });
      onConcluida(res.ligados);
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Sem conexão. Ligar os itens ao estoque precisa de internet.");
      setEstado({ fase: "pronto", conferencia });
    }
  }

  async function desfazer(item: ItemDaConferencia) {
    setErro(null);
    setDesfazendo(item.id);
    try {
      aplicarConferencia(
        await api<ConferenciaDaNota>(`/families/${familyId}/fiscal-notes/${noteId}/links/${item.id}`, { method: "DELETE" }),
      );
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : "Sem conexão. Desfazer precisa de internet.");
    } finally {
      setDesfazendo(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {pendentes.length === 0 ? (
        <Alert tone="info">Todos os itens desta nota já foram conferidos.</Alert>
      ) : (
        <ul className="flex flex-col divide-y divide-line border-y border-line">
          {pendentes.map((item) => {
            const escolha = escolhas[item.id] ?? { tipo: "depois" };
            const valor =
              escolha.tipo === "ligar" ? escolha.stockItemId : escolha.tipo === "criar" ? CRIAR : escolha.tipo === "ignorar" ? IGNORAR : DEPOIS;
            const palpite = item.sugestao?.origem === "nome" && escolha.tipo === "ligar" && escolha.stockItemId === item.sugestao.stockItemId;
            const unidade = unidadeDoDestino(escolha);
            const fator = escolha.tipo === "ligar" || escolha.tipo === "criar" ? lerFator(escolha.fator) : null;

            return (
              <li key={item.id} className="flex flex-col gap-2 py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink">{item.itemName}</p>
                    <p className="text-xs text-muted">
                      {quantidadeLegivel(item)} {unidadeLegivel(item.unit)}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm tabular-nums text-ink">{formatBRL(item.totalPrice)}</span>
                </div>

                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <Select
                      aria-label={`Destino de ${item.itemName}`}
                      value={valor}
                      onChange={(e) => trocar(item, e.target.value)}
                      disabled={enviando}
                    >
                      <option value={DEPOIS}>Decidir depois</option>
                      <option value={CRIAR}>Criar novo item</option>
                      <option value={IGNORAR}>Ignorar sempre</option>
                      <optgroup label="Itens do estoque">
                        {conferencia.estoque.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </optgroup>
                    </Select>
                  </div>
                  {palpite ? <Badge tone="warn">sugestão</Badge> : null}
                </div>

                {escolha.tipo === "criar" ? (
                  <div className="grid grid-cols-[1fr_6rem] gap-2">
                    <Input
                      label="Nome no estoque"
                      name={`nome-${item.id}`}
                      maxLength={120}
                      value={escolha.nome}
                      onChange={(e) => alterar(item.id, { nome: e.target.value })}
                      // Ao sair do campo, e nao a cada letra, senao "Arroz" viraria ligar antes de a
                      // pessoa terminar de digitar "Arroz integral"
                      onBlur={() => {
                        const existente = itemDeMesmoNome(escolha.nome);
                        if (existente) trocar(item, existente.id);
                      }}
                      error={escolha.nome.trim() ? undefined : "Informe o nome"}
                      disabled={enviando}
                    />
                    <Input
                      label="Unidade"
                      name={`unidade-${item.id}`}
                      maxLength={10}
                      value={escolha.unidade}
                      onChange={(e) => alterar(item.id, { unidade: e.target.value })}
                      error={escolha.unidade.trim() ? undefined : "Informe"}
                      disabled={enviando}
                    />
                    <div className="col-span-2">
                      <Select
                        label="Grupo"
                        name={`grupo-${item.id}`}
                        value={escolha.grupoId}
                        onChange={(e) => alterar(item.id, { grupoId: e.target.value })}
                        disabled={enviando}
                      >
                        <option value="">Sem grupo</option>
                        {(grupos.data ?? []).map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>
                ) : null}

                {(escolha.tipo === "ligar" || escolha.tipo === "criar") && pedeFator(item, escolha) ? (
                  <Input
                    label={`1 ${unidadeLegivel(item.unit)} da nota vale quantos ${unidade}?`}
                    name={`fator-${item.id}`}
                    inputMode="decimal"
                    autoComplete="off"
                    value={escolha.fator}
                    onChange={(e) => alterar(item.id, { fator: e.target.value })}
                    error={fator === null ? "Informe um número maior que zero" : undefined}
                    hint={
                      fator !== null
                        ? `Entra no estoque ${(Math.round(item.quantity * fator * 1000) / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 3 })} ${unidade}`
                        : undefined
                    }
                    disabled={enviando}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {conferidos.length > 0 ? (
        <div className="rounded-xl border border-line">
          <button
            type="button"
            onClick={() => setVerConferidos((v) => !v)}
            className="flex w-full items-center justify-between px-3 py-2.5 text-left text-sm font-medium text-ink"
            aria-expanded={verConferidos}
          >
            Já conferidos ({conferidos.length})
            <span className="text-muted">{verConferidos ? "▴" : "▾"}</span>
          </button>
          {verConferidos ? (
            <ul className="divide-y divide-line border-t border-line">
              {conferidos.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm text-ink">{item.itemName}</p>
                    <p className="text-xs text-muted">
                      {item.situacao === "ligado" ? `no estoque como ${item.stockItemName ?? "item removido"}` : "ignorado sempre"}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => desfazer(item)}
                    loading={desfazendo === item.id}
                    disabled={enviando || (desfazendo !== null && desfazendo !== item.id)}
                  >
                    Desfazer
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {erro ? <Alert>{erro}</Alert> : null}

      <div className="flex flex-wrap justify-end gap-2">
        {pendentes.length === 0 ? (
          <Button onClick={() => onConcluida(0)}>Concluir</Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onPular} disabled={enviando}>
              Pular por agora
            </Button>
            <Button onClick={confirmar} loading={enviando} disabled={algumaInvalida}>
              Confirmar
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

/** A conferencia aberta pelo detalhe da compra, para nota antiga ou conferencia pulada */
export function ConferirItensDialog({
  familyId,
  noteId,
  onClose,
  onConcluida,
}: {
  familyId: string;
  noteId: string;
  onClose: () => void;
  onConcluida: (ligados: number) => void;
}) {
  useEffect(() => {
    const fechar = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", fechar);
    return () => window.removeEventListener("keydown", fechar);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="conferir-itens-titulo"
        className="flex max-h-[94vh] w-full max-w-lg flex-col rounded-t-2xl bg-surface shadow-xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-3">
          <div>
            <h2 id="conferir-itens-titulo" className="text-lg font-semibold text-ink">
              Ligar itens ao estoque
            </h2>
            <p className="mt-0.5 text-sm text-muted">Cada item ligado soma no estoque, e a próxima nota da loja já entra ligada.</p>
          </div>
          <Button size="sm" variant="ghost" onClick={onClose} aria-label="Fechar">
            ✕
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <ConferirItens familyId={familyId} noteId={noteId} onConcluida={onConcluida} onPular={onClose} />
        </div>
      </div>
    </div>
  );
}
