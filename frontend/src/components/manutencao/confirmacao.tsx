import { Button } from "@/components/ui";

/** Pergunta antes de algo que nao tem volta, na propria tela, no lugar dos botoes que a abriram */
export function Confirmacao({
  children,
  acao,
  cancelar = "Manter",
  carregando,
  onConfirmar,
  onCancelar,
}: {
  children: React.ReactNode;
  acao: string;
  cancelar?: string;
  carregando?: boolean;
  onConfirmar: () => void;
  onCancelar: () => void;
}) {
  return (
    <div role="alert" className="flex w-full flex-col gap-3 rounded-xl border border-signal/30 bg-signal/10 p-3">
      <p className="text-sm text-ink">{children}</p>
      <div className="flex flex-wrap justify-end gap-2">
        {/* Recebe o foco porque o botao que abriu a pergunta sai da tela, e a resposta segura vem primeiro */}
        <Button type="button" size="sm" variant="ghost" onClick={onCancelar} disabled={carregando} autoFocus>
          {cancelar}
        </Button>
        <Button type="button" size="sm" variant="danger" onClick={onConfirmar} loading={carregando}>
          {acao}
        </Button>
      </div>
    </div>
  );
}

export function ConfirmarDescarte({ onDescartar, onContinuar }: { onDescartar: () => void; onContinuar: () => void }) {
  return (
    <Confirmacao acao="Descartar" cancelar="Continuar editando" onConfirmar={onDescartar} onCancelar={onContinuar}>
      Descartar o que você digitou?
    </Confirmacao>
  );
}
