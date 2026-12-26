import { Resend } from "resend";
import { env } from "../config/env.js";
import { dinheiro, periodoBr, type Periodo } from "./relatorios.js";

const resend = env.RESEND_API_KEY ? new Resend(env.RESEND_API_KEY) : null;

export class EmailDeliveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailDeliveryError";
  }
}

type Mensagem = { to: string; subject: string; html: string };
type Anexo = { nome: string; conteudo: Buffer };

async function send(params: Mensagem & ({ link: string } | { anexo: Anexo })) {
  const { to, subject, html } = params;
  const anexo = "anexo" in params ? params.anexo : null;

  // Rodando local sem Resend o link vai para o log, para convite e senha continuarem testaveis
  if (!resend) {
    const destino = "link" in params
      ? [`  Para     ${to}`, `  Assunto  ${subject}`, `  Link     ${params.link}`]
      : [`  Para     ${mascararEmail(to)}`, `  Assunto  ${subject}`, `  Anexo    ${params.anexo.nome}, ${params.anexo.conteudo.length} bytes`];
    console.info(["", "E-mail nao enviado, modo local sem RESEND_API_KEY", ...destino, ""].join("\n"));
    return "local";
  }

  const { data, error } = await resend.emails.send({
    from: env.RESEND_FROM_EMAIL,
    to,
    subject,
    html,
    // Em base64 porque o SDK transformaria o Buffer numa lista de numeros, varias vezes maior
    ...(anexo ? { attachments: [{ filename: anexo.nome, content: anexo.conteudo.toString("base64") }] } : {}),
  });
  // O SDK do Resend devolve o erro no retorno em vez de lancar
  if (error || !data) {
    throw new EmailDeliveryError(error?.message ?? "Falha desconhecida ao enviar e-mail");
  }
  return data.id;
}

export function sendFamilyInviteEmail(params: { to: string; familyName: string; inviteUrl: string }) {
  const { to, familyName, inviteUrl } = params;
  const family = escapeHtml(familyName);

  return send({
    to,
    link: inviteUrl,
    subject: `Convite para a família ${familyName} no Controle Finanças`,
    html: layout({
      title: "Você foi convidado",
      body: `Você recebeu acesso ao Controle Finanças da família <strong>${family}</strong>. Crie sua senha para ver o estoque da casa, a lista de compras e as despesas compartilhadas.`,
      action: { label: "Criar minha senha", url: inviteUrl },
      footer: "Se você não esperava este convite, basta ignorar este e-mail.",
    }),
  });
}

export function sendSignupConfirmationEmail(params: { to: string; displayName: string; familyName: string; confirmUrl: string }) {
  const { to, displayName, familyName, confirmUrl } = params;

  return send({
    to,
    link: confirmUrl,
    subject: "Conclua seu cadastro no Controle Finanças",
    html: layout({
      title: displayName ? `Olá, ${escapeHtml(displayName)}` : "Olá",
      body: `Falta pouco para ${familyName ? `criar a família <strong>${escapeHtml(familyName)}</strong>` : "concluir seu cadastro"}. Confirme que este e-mail é seu e escolha a senha de acesso. O link expira em pouco tempo e só pode ser usado uma vez.`,
      action: { label: "Criar minha senha", url: confirmUrl },
      footer: "Se você não pediu este cadastro, ignore este e-mail. Nenhuma conta é criada sem a confirmação.",
    }),
  });
}

/**
 * Enviado quando alguem tenta cadastrar um email que ja tem conta. A resposta da API e a mesma de
 * um cadastro novo, para nao revelar quais emails existem, e quem tem a conta fica sabendo pela
 * propria caixa de entrada, ja com o caminho para redefinir a senha.
 */
export function sendAccountExistsEmail(params: { to: string; recoveryUrl: string }) {
  const { to, recoveryUrl } = params;

  return send({
    to,
    link: recoveryUrl,
    subject: "Você já tem conta no Controle Finanças",
    html: layout({
      title: "Você já tem uma conta",
      body: "Recebemos um pedido de cadastro com este e-mail, que já tem conta. Para entrar, use sua senha. Se não lembra dela, escolha uma nova pelo link abaixo, que expira em pouco tempo.",
      action: { label: "Escolher nova senha", url: recoveryUrl },
      footer: "Se não foi você que tentou se cadastrar, ignore este e-mail. Sua senha atual continua valendo.",
    }),
  });
}

export function sendPasswordRecoveryEmail(params: { to: string; recoveryUrl: string }) {
  const { to, recoveryUrl } = params;

  return send({
    to,
    link: recoveryUrl,
    subject: "Redefinição de senha do Controle Finanças",
    html: layout({
      title: "Redefinir senha",
      body: "Recebemos um pedido para redefinir a senha da sua conta. O link abaixo expira em pouco tempo e só pode ser usado uma vez.",
      action: { label: "Escolher nova senha", url: recoveryUrl },
      footer: "Se não foi você que pediu, ignore este e-mail. Sua senha atual continua valendo.",
    }),
  });
}

export type EmailDoRelatorio = {
  to: string;
  titulo: string;
  familia: string;
  /** Nome de quem enviou, ou null quando a pessoa nao tem nome cadastrado */
  autor: string | null;
  periodo: Periodo;
  total: number;
};

/** Assunto e corpo do email com o relatorio. O destinatario pode ser qualquer pessoa fora do app */
export function montarEmailDoRelatorio({ to, titulo, familia, autor, periodo, total }: EmailDoRelatorio): Mensagem {
  const [de, ate] = periodoBr(periodo).split(" a ");
  const quem = escapeHtml(nomeSemLink(autor ?? "") || "Uma pessoa da família");
  const nomeDaFamilia = escapeHtml(nomeSemLink(familia));

  return {
    to,
    subject: `${titulo} de ${de} a ${ate}`,
    html: layout({
      title: "Seu relatório está pronto",
      body: `${quem} enviou o relatório ${titulo}${nomeDaFamilia ? ` da família <strong>${nomeDaFamilia}</strong>` : ""}, de ${de} a ${ate}. O PDF está em anexo.<br><br>Total do período: <strong>${dinheiro(total)}</strong>`,
      footer: "Documento gerencial, sem valor fiscal. Se você não esperava este e-mail, basta ignorar.",
    }),
  };
}

export function sendReportEmail(params: EmailDoRelatorio & { anexo: Anexo }) {
  return send({ ...montarEmailDoRelatorio(params), anexo: params.anexo });
}

/** Endereco com o comeco escondido, para o log dizer para onde foi sem guardar o contato de ninguem */
export function mascararEmail(email: string) {
  return email.replace(/^(.).*@/, "$1***@");
}

/**
 * Nome de pessoa ou familia para o email do relatorio, que vai para qualquer endereco. O nome e texto
 * livre, e sem este cuidado alguem poria nele um endereco que o leitor de email transforma em link,
 * usando o remetente do app para divulgar golpe. Sem os sinais que formam endereco nao ha link.
 */
export function nomeSemLink(nome: string): string {
  // Quem nao cadastrou nome aparece pelo email, e a parte antes do arroba basta para reconhecer
  const semDominio = /^\S+@\S+$/.test(nome.trim()) ? nome.trim().split("@")[0] : nome;
  return semDominio
    .normalize("NFKC")
    .replace(/[\p{C}\p{Z}]+/gu, " ")
    .replace(/[/\\:@]+/g, " ")
    .replace(/[.\u3002](?=\S)/g, " ")
    .replace(/ +/g, " ")
    .trim()
    .slice(0, 60)
    .trim();
}

/**
 * Tabela com estilos inline porque boa parte dos clientes de email, Outlook e Gmail
 * incluidos, ignora folhas de estilo e layout com flexbox.
 */
function layout(params: { title: string; body: string; action?: { label: string; url: string }; footer: string }) {
  const { title, body, action, footer } = params;
  const botao = action
    ? `
          <a href="${action.url}" style="display:inline-block;padding:12px 20px;background:#5b3df5;color:#ffffff;text-decoration:none;border-radius:10px;font-size:15px">${action.label}</a>`
    : "";

  return `<!doctype html>
<html lang="pt-BR">
  <body style="margin:0;padding:24px;background:#f4f5f9;font-family:Arial,Helvetica,sans-serif;color:#1b1f2e">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;margin:0 auto;background:#ffffff;border-radius:12px">
      <tr>
        <td style="padding:32px">
          <p style="margin:0 0 4px;font-size:13px;color:#6b7189">Controle Finanças</p>
          <h1 style="margin:0 0 16px;font-size:20px">${title}</h1>
          <p style="margin:0 0 24px;font-size:15px;line-height:1.5">${body}</p>${botao}
          <p style="margin:24px 0 0;font-size:13px;line-height:1.5;color:#6b7189">${footer}</p>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}
