"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ehServicoNovo, juntarServicos, MAXIMO_DE_SERVICOS, sugerirServicos } from "@/lib/servicos";
import type { MaintenanceService } from "@/lib/types";

const ERRO_REPETIDO = "Este serviço já está na lista.";
const ERRO_LIMITE = `São no máximo ${MAXIMO_DE_SERVICOS} serviços por manutenção.`;

/**
 * Servicos da manutencao em etiquetas, com sugestao dos nomes ja usados. O texto ainda nao adicionado
 * fica com quem usa, que o aproveita ao salvar.
 */
export function CampoServicos({
  id,
  servicos,
  texto,
  conhecidos,
  erro,
  onServicos,
  onTexto,
}: {
  id: string;
  servicos: string[];
  texto: string;
  conhecidos: MaintenanceService[];
  erro?: string;
  onServicos: (servicos: string[]) => void;
  onTexto: (texto: string) => void;
}) {
  const campoRef = useRef<HTMLInputElement>(null);
  const esperaRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const listaId = useId();
  const apoioId = useId();
  const [aberta, setAberta] = useState(false);
  const [ativa, setAtiva] = useState(-1);
  const [aviso, setAviso] = useState<string | null>(null);
  const [anuncio, setAnuncio] = useState("");

  useEffect(() => () => clearTimeout(esperaRef.current), []);

  const sugestoes = sugerirServicos(conhecidos, texto, servicos);
  const opcoes = [
    ...sugestoes.map((nome) => ({ nome, texto: nome })),
    ...(ehServicoNovo(conhecidos, texto, servicos) ? [{ nome: texto, texto: `Adicionar "${texto.trim()}"` }] : []),
  ];
  const listaVisivel = aberta && opcoes.length > 0;
  const mensagem = aviso ?? erro;

  function adicionar(nomes: string[], sobra = "") {
    const { servicos: lista, repetido } = juntarServicos(servicos, nomes, conhecidos);
    if (lista.length > MAXIMO_DE_SERVICOS) return setAviso(ERRO_LIMITE);
    setAviso(repetido ? ERRO_REPETIDO : null);
    if (lista.length > servicos.length) {
      setAnuncio(`${lista.slice(servicos.length).join(", ")} na lista`);
      onServicos(lista);
    }
    onTexto(sobra);
    setAtiva(-1);
  }

  function remover(nome: string) {
    setAviso(null);
    setAnuncio(`${nome} saiu da lista`);
    onServicos(servicos.filter((s) => s !== nome));
    campoRef.current?.focus();
  }

  function aoDigitar(valor: string) {
    setAberta(true);
    setAtiva(-1);
    setAviso(null);
    // No teclado do celular a virgula so chega por aqui, e um texto colado pode trazer varias
    const partes = valor.split(",");
    if (partes.length > 1) adicionar(partes.slice(0, -1), partes[partes.length - 1].trimStart());
    else onTexto(valor);
  }

  function aoTeclar(e: React.KeyboardEvent) {
    // Enter que confirma a composicao do teclado, em acento ou sugestao, nao e para o campo
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (listaVisivel && ativa >= 0) adicionar([opcoes[ativa].nome]);
      else if (texto.trim()) adicionar([texto]);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!listaVisivel) return setAberta(true);
      const passo = e.key === "ArrowDown" ? 1 : -1;
      setAtiva((atual) => (atual < 0 && passo < 0 ? opcoes.length - 1 : (atual + passo + opcoes.length) % opcoes.length));
    } else if (e.key === "Escape" && listaVisivel) {
      // Sem isto o mesmo Esc fecharia tambem o dialogo
      e.preventDefault();
      setAberta(false);
      setAtiva(-1);
    } else if (e.key === "Backspace" && !texto && servicos.length > 0) {
      remover(servicos[servicos.length - 1]);
    }
  }

  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-ink">
        O que foi feito
      </label>
      <div
        onClick={(e) => e.target === e.currentTarget && campoRef.current?.focus()}
        className={`flex min-h-11 flex-wrap items-center gap-1.5 rounded-xl border bg-surface p-1.5 transition focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20 ${
          mensagem ? "border-red-500" : "border-line"
        }`}
      >
        {servicos.map((nome) => (
          <span key={nome} className="inline-flex max-w-full items-center rounded-lg bg-brand-soft pl-2.5 text-sm font-medium text-brand-ink">
            <span className="min-w-0 break-words py-1">{nome}</span>
            <button
              type="button"
              onClick={() => remover(nome)}
              aria-label={`Remover ${nome}`}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg hover:bg-brand/10"
            >
              ✕
            </button>
          </span>
        ))}
        <input
          ref={campoRef}
          id={id}
          role="combobox"
          aria-expanded={listaVisivel}
          aria-controls={listaId}
          aria-autocomplete="list"
          aria-activedescendant={listaVisivel && ativa >= 0 ? `${listaId}-${ativa}` : undefined}
          aria-describedby={apoioId}
          aria-invalid={!!mensagem}
          autoComplete="off"
          enterKeyHint="done"
          placeholder={servicos.length === 0 ? "Ex.: troca de óleo" : "Mais algum?"}
          value={texto}
          onChange={(e) => aoDigitar(e.target.value)}
          onKeyDown={aoTeclar}
          onFocus={() => {
            clearTimeout(esperaRef.current);
            setAberta(true);
          }}
          onBlur={() => {
            // A lista empurra o resto do formulario. Fechada na hora, o botao tocado logo abaixo sairia
            // do lugar antes de o toque terminar, e nada aconteceria
            esperaRef.current = setTimeout(() => {
              setAberta(false);
              setAtiva(-1);
            }, 200);
          }}
          className="h-8 min-w-32 flex-1 bg-transparent px-2 text-base text-ink outline-none placeholder:text-muted"
        />
      </div>

      <ul
        id={listaId}
        role="listbox"
        aria-label="Sugestões de serviço"
        hidden={!listaVisivel}
        className="mt-1.5 overflow-hidden rounded-xl border border-line bg-surface"
      >
        {opcoes.map((opcao, i) => (
          <li
            key={opcao.texto}
            id={`${listaId}-${i}`}
            role="option"
            aria-selected={i === ativa}
            // Mantem o foco no campo, para a pessoa emendar varios servicos
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => adicionar([opcao.nome])}
            className={`flex min-h-11 cursor-pointer items-center break-words px-3.5 text-sm text-ink hover:bg-surface-2 ${
              i === ativa ? "bg-surface-2" : ""
            }`}
          >
            {opcao.texto}
          </li>
        ))}
      </ul>

      <p id={apoioId} role={mensagem ? "alert" : undefined} className={`mt-1 text-xs ${mensagem ? "text-signal" : "text-muted"}`}>
        {mensagem ?? "Vários serviços, um valor só."}
      </p>
      <p role="status" className="sr-only">
        {anuncio}
      </p>
    </div>
  );
}
