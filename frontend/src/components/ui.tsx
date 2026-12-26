"use client";

import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type SelectHTMLAttributes } from "react";

function cx(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
};

export function Button({ variant = "primary", size = "md", loading, className, children, disabled, ...rest }: ButtonProps) {
  const base = "inline-flex items-center justify-center gap-2 rounded-xl font-medium transition active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none";
  const variants = {
    primary: "bg-brand text-white hover:bg-brand-dark shadow-sm",
    secondary: "bg-brand-soft text-brand-ink hover:bg-brand-soft/70",
    ghost: "bg-transparent text-ink hover:bg-surface-2",
    danger: "bg-red-600 text-white hover:bg-red-700",
  };
  const sizes = {
    sm: "h-9 px-3 text-sm",
    md: "h-11 px-4 text-sm",
    lg: "h-12 px-5 text-base",
  };
  return (
    <button className={cx(base, variants[variant], sizes[size], className)} disabled={disabled || loading} {...rest}>
      {loading ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" /> : null}
      {children}
    </button>
  );
}

type InputProps = InputHTMLAttributes<HTMLInputElement> & { label?: string; error?: string; hint?: string };

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ label, error, hint, className, id, ...rest }, ref) {
  const inputId = id ?? rest.name;
  return (
    // min-w-0 porque item de grid ou flex nao encolhe abaixo do conteudo por padrao, e os campos
    // nativos de data tem largura intrinseca propria no Safari, que vazava por cima do campo ao lado
    <label className="block min-w-0" htmlFor={inputId}>
      {label ? <span className="mb-1.5 block text-sm font-medium text-ink">{label}</span> : null}
      <input
        ref={ref}
        id={inputId}
        className={cx(
          "h-11 w-full min-w-0 appearance-none rounded-xl border bg-surface px-3.5 text-base text-ink outline-none transition placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand/20",
          error ? "border-red-500" : "border-line",
          className,
        )}
        {...rest}
      />
      {error ? <span className="mt-1 block text-xs text-signal">{error}</span> : null}
      {hint && !error ? <span className="mt-1 block text-xs text-muted">{hint}</span> : null}
    </label>
  );
});

const formatoReais = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Teto de digitos, 999.999.999,99, para um toque a mais nao estourar o valor
const DIGITOS_MAXIMOS = 11;

type InputMoedaProps = {
  label?: string;
  name: string;
  /** Valor em reais, ou null quando o campo esta vazio */
  value: number | null;
  onValueChange: (valor: number | null) => void;
  error?: string;
  hint?: string;
  required?: boolean;
  autoFocus?: boolean;
};

/**
 * Campo de valor em reais. Cada digito que a pessoa digita entra pela direita, como em app de
 * banco: 102022 vira R$ 1.020,22. Assim o valor aparece formatado ja na digitacao, e o numero
 * entregue a quem chama ja esta em reais, sem precisar trocar virgula por ponto.
 */
export function InputMoeda({ label, name, value, onValueChange, error, hint, required, autoFocus }: InputMoedaProps) {
  const exibido = value === null ? "" : `R$ ${formatoReais.format(value)}`;

  function aoDigitar(texto: string) {
    const digitos = texto.replace(/\D/g, "").slice(0, DIGITOS_MAXIMOS);
    onValueChange(digitos === "" ? null : Number(digitos) / 100);
  }

  return (
    <label className="block min-w-0" htmlFor={name}>
      {label ? <span className="mb-1.5 block text-sm font-medium text-ink">{label}</span> : null}
      <input
        id={name}
        name={name}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="R$ 0,00"
        required={required}
        autoFocus={autoFocus}
        value={exibido}
        onChange={(e) => aoDigitar(e.target.value)}
        className={`h-11 w-full min-w-0 appearance-none rounded-xl border bg-surface px-3.5 text-base text-ink tabular-nums outline-none transition placeholder:text-muted focus:border-brand focus:ring-2 focus:ring-brand/20 ${
          error ? "border-red-500" : "border-line"
        }`}
      />
      {error ? <span className="mt-1 block text-xs text-signal">{error}</span> : null}
      {hint && !error ? <span className="mt-1 block text-xs text-muted">{hint}</span> : null}
    </label>
  );
}

type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & { label?: string; error?: string; hint?: string };

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select({ label, error, hint, className, id, children, ...rest }, ref) {
  const selectId = id ?? rest.name;
  return (
    <label className="block min-w-0" htmlFor={selectId}>
      {label ? <span className="mb-1.5 block text-sm font-medium text-ink">{label}</span> : null}
      <select
        ref={ref}
        id={selectId}
        className={cx(
          "h-11 w-full min-w-0 rounded-xl border bg-surface px-3 text-base text-ink outline-none transition focus:border-brand focus:ring-2 focus:ring-brand/20",
          error ? "border-red-500" : "border-line",
          className,
        )}
        {...rest}
      >
        {children}
      </select>
      {error ? <span className="mt-1 block text-xs text-signal">{error}</span> : null}
      {hint && !error ? <span className="mt-1 block text-xs text-muted">{hint}</span> : null}
    </label>
  );
});

/**
 * Escolha entre poucas opcoes que trocam o que aparece logo abaixo, como o modo de leitura da nota.
 */
export function Segmentado<T extends string | number>({
  rotulo,
  opcoes,
  valor,
  onChange,
}: {
  /** Nome do grupo para o leitor de tela */
  rotulo: string;
  opcoes: { valor: T; texto: string }[];
  valor: T;
  onChange: (valor: T) => void;
}) {
  return (
    <div role="group" aria-label={rotulo} className="flex gap-2 rounded-xl bg-surface-2 p-1 text-sm">
      {opcoes.map((opcao) => (
        <button
          key={opcao.valor}
          type="button"
          aria-pressed={valor === opcao.valor}
          onClick={() => onChange(opcao.valor)}
          className={cx(
            "min-h-10 flex-1 rounded-lg px-1 font-medium transition",
            valor === opcao.valor ? "bg-surface text-ink shadow-sm" : "text-muted",
          )}
        >
          {opcao.texto}
        </button>
      ))}
    </div>
  );
}

export function SectionHeader({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-surface-2 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-muted">{children}</div>
  );
}

export function Card({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cx("rounded-2xl border border-line bg-surface p-4 shadow-sm", className)}>{children}</div>;
}

export function PageTitle({ title, subtitle, action }: { title: string; subtitle?: string; action?: React.ReactNode }) {
  return (
    <div className="mb-5 flex items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold text-ink">{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-muted">{subtitle}</p> : null}
      </div>
      {/* Sem isto um subtitulo longo espreme a acao, e no celular o botao quebrava em duas linhas */}
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export function Empty({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-line px-6 py-10 text-center">
      <p className="font-medium text-ink">{title}</p>
      {description ? <p className="max-w-sm text-sm text-muted">{description}</p> : null}
      {action}
    </div>
  );
}

export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "warn" | "ok" | "brand"; children: React.ReactNode }) {
  const tones = {
    neutral: "bg-surface-2 text-muted",
    warn: "bg-amber-100 text-amber-800",
    ok: "bg-emerald-100 text-emerald-800",
    brand: "bg-brand-soft text-brand-ink",
  };
  return <span className={cx("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium", tones[tone])}>{children}</span>;
}

export function Alert({ tone = "error", children }: { tone?: "error" | "info"; children: React.ReactNode }) {
  const tones = {
    error: "border-red-200 bg-red-50 text-red-800",
    info: "border-brand/30 bg-brand-soft text-brand-ink",
  };
  return <div className={cx("rounded-xl border px-3.5 py-2.5 text-sm", tones[tone])}>{children}</div>;
}

export function Spinner() {
  return (
    <div className="flex justify-center py-10">
      <span className="h-6 w-6 animate-spin rounded-full border-2 border-brand/30 border-t-brand" />
    </div>
  );
}
