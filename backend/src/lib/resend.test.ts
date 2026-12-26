import { test } from "node:test";
import assert from "node:assert/strict";

// O modulo le a configuracao ao ser carregado, entao ela precisa existir antes do import. Sem
// RESEND_API_KEY nenhum email sai
Object.assign(process.env, {
  FRONTEND_ORIGIN: "http://localhost:3000",
  APP_BASE_URL: "http://localhost:3000",
  COOKIE_SECRET: "segredo-so-para-o-teste",
  SUPABASE_URL: "http://localhost:1",
  SUPABASE_ANON_KEY: "teste",
  SUPABASE_SERVICE_ROLE_KEY: "teste",
  RESEND_API_KEY: "",
});
const { mascararEmail, montarEmailDoRelatorio, nomeSemLink } = await import("./resend.js");

const BASE = {
  to: "maria@exemplo.com",
  titulo: "Custo total",
  familia: "Silva",
  autor: "Maria",
  periodo: { de: "2026-11-01", ate: "2026-11-30" },
  total: 2940,
};

test("e-mail do relatorio traz quem enviou, periodo e total, sem botao", () => {
  const { to, subject, html } = montarEmailDoRelatorio(BASE);
  assert.equal(to, "maria@exemplo.com");
  assert.equal(subject, "Custo total de 01/11/2026 a 30/11/2026");
  assert.match(html, /Maria enviou o relatório Custo total da família <strong>Silva<\/strong>/);
  assert.match(html, /R\$ 2\.940,00/);
  assert.match(html, /sem valor fiscal/);
  assert.doesNotMatch(html, /<a /);
});

test("nome de pessoa e de familia nao vira link nem HTML", () => {
  assert.equal(nomeSemLink("https://golpe.com/pix"), "https golpe com pix");
  assert.equal(nomeSemLink("maria@exemplo.com"), "maria");
  assert.equal(nomeSemLink("Ana\r\nBcc: x"), "Ana Bcc x");
  // O ponto de largura total e o ideografico viram ponto comum em alguns leitores de email
  assert.doesNotMatch(nomeSemLink("golpe\uff0ecom golpe\u3002com"), /[.\u3002]com/);

  const { html } = montarEmailDoRelatorio({ ...BASE, autor: "<img src=x>", familia: "www.golpe.com" });
  assert.doesNotMatch(html, /<img|golpe\.com/);
  assert.match(montarEmailDoRelatorio({ ...BASE, autor: null }).html, /Uma pessoa da família enviou/);
});

test("mascararEmail esconde o endereco no log", () => {
  assert.equal(mascararEmail("maria@exemplo.com"), "m***@exemplo.com");
});
