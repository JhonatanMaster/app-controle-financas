"use client";

import { useEffect, useState } from "react";
import { AVISO_DO_CUPOM, qrCodeDoCupom, type Cupom } from "@/lib/danfe";

/**
 * Cupom na tela, no leiaute do DANFE NFCe e com o mesmo conteudo do PDF. Fica em papel branco e
 * fonte de bobina mesmo no tema escuro, para parecer com o cupom impresso que a pessoa conhece.
 */
export function CupomDanfe({ cupom }: { cupom: Cupom }) {
  const [qrCode, setQrCode] = useState<string | null>(null);

  useEffect(() => {
    let ignorar = false;
    qrCodeDoCupom(cupom)
      .then((url) => !ignorar && setQrCode(url))
      // Sem o QR Code o cupom continua legivel, com a chave para consulta logo acima
      .catch(() => undefined);
    return () => {
      ignorar = true;
    };
  }, [cupom]);

  return (
    <div className="bg-surface-2 px-3 py-4">
      <article className="mx-auto max-w-[340px] bg-white px-4 py-5 font-mono text-[11px] leading-snug text-neutral-900 shadow-sm">
        <header className="text-center">
          <p className="text-xs font-bold uppercase">{cupom.emitente}</p>
          {cupom.cnpj ? <p>CNPJ: {cupom.cnpj}</p> : null}
          {cupom.endereco ? <p>{cupom.endereco}</p> : null}
        </header>

        <Separador />
        <p className="text-center font-bold">Documento Auxiliar da Nota Fiscal de Consumidor Eletrônica</p>
        <Separador />

        <div className="flex justify-between text-[10px] font-bold">
          <span>CÓDIGO DESCRIÇÃO / QTDE UN x VL UNIT</span>
          <span>VL TOTAL</span>
        </div>
        <ol className="mt-1 flex flex-col gap-1">
          {cupom.itens.map((item, i) => (
            <li key={i}>
              <p className="break-words">
                {String(i + 1).padStart(3, "0")} {item.codigo ? `${item.codigo} ` : ""}
                {item.descricao}
              </p>
              <p className="flex justify-between gap-2 pl-4">
                <span>
                  {item.quantidade} {item.unidade}
                  {item.valorUnitario ? ` x ${item.valorUnitario}` : ""}
                </span>
                <span className="tabular-nums">{item.valorTotal}</span>
              </p>
            </li>
          ))}
        </ol>

        <Separador />
        <dl className="flex flex-col">
          <Linha rotulo="Qtd. total de itens" valor={String(cupom.quantidadeDeItens)} />
          <Linha rotulo="Valor total R$" valor={cupom.valorTotal} />
          {cupom.descontos ? <Linha rotulo="Descontos R$" valor={cupom.descontos} /> : null}
          <Linha rotulo="Valor a pagar R$" valor={cupom.valorAPagar} destaque />
        </dl>
        {cupom.pagamentos.length > 0 ? (
          <dl className="mt-1.5 flex flex-col">
            <div className="flex justify-between text-[10px] font-bold">
              <dt>FORMA DE PAGAMENTO</dt>
              <dd>VALOR PAGO R$</dd>
            </div>
            {cupom.pagamentos.map((p, i) => (
              <Linha key={i} rotulo={p.forma} valor={p.valor} />
            ))}
          </dl>
        ) : null}

        <Separador />
        <div className="text-center">
          {cupom.enderecoDeConsulta ? (
            <>
              <p className="font-bold">Consulte pela Chave de Acesso em</p>
              <p className="break-all text-[10px]">{cupom.enderecoDeConsulta}</p>
            </>
          ) : null}
          {cupom.chave ? <p className="mt-1 break-words">{cupom.chave}</p> : null}
        </div>

        <Separador />
        <div className="text-center">
          <p className="font-bold">{cupom.identificacao}</p>
          {cupom.protocolo ? <p>Protocolo de autorização: {cupom.protocolo}</p> : null}
          {/* Imagem comum porque o QR Code e uma data URL gerada no navegador, que o next/image nao otimiza */}
          {qrCode ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={qrCode} alt="QR Code de consulta da nota" className="mx-auto mt-3 h-36 w-36" />
          ) : null}
        </div>

        <Separador />
        <p className="text-center text-[9px] text-neutral-500">{AVISO_DO_CUPOM}</p>
      </article>
    </div>
  );
}

function Separador() {
  return <hr className="my-2 border-0 border-t border-dashed border-neutral-400" />;
}

function Linha({ rotulo, valor, destaque }: { rotulo: string; valor: string; destaque?: boolean }) {
  return (
    <div className={`flex justify-between gap-2 ${destaque ? "text-xs font-bold" : ""}`}>
      <dt>{rotulo}</dt>
      <dd className="tabular-nums">{valor}</dd>
    </div>
  );
}
