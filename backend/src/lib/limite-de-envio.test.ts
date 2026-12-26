import { test } from "node:test";
import assert from "node:assert/strict";
import {
  devolverEnvio,
  MAXIMO_DE_TENTATIVAS_POR_HORA,
  MAXIMO_POR_DIA,
  MAXIMO_POR_HORA,
  reservarEnvio,
} from "./limite-de-envio.js";

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
const INICIO = Date.UTC(2026, 10, 1);

function reservar(userId: string, agora: number) {
  const reserva = reservarEnvio(userId, agora);
  assert.ok(reserva.ok);
  return reserva.envio;
}

function recusa(userId: string, agora: number) {
  const reserva = reservarEnvio(userId, agora);
  assert.ok(!reserva.ok);
  return reserva.erro;
}

test("limite por hora vale por pessoa e libera quando a hora passa", () => {
  for (let i = 0; i < MAXIMO_POR_HORA; i++) reservar("hora", INICIO + i * MINUTO);
  assert.match(recusa("hora", INICIO + 30 * MINUTO), /na última hora\. Tente de novo em 30 minutos/);
  reservar("outra", INICIO + 30 * MINUTO);
  reservar("hora", INICIO + HORA);
});

test("limite por dia vale mesmo com os envios espalhados", () => {
  for (let i = 0; i < MAXIMO_POR_DIA; i++) reservar("dia", INICIO + i * 10 * MINUTO);
  assert.match(recusa("dia", INICIO + 10 * HORA), /nas últimas 24 horas/);
  reservar("dia", INICIO + 24 * HORA);
});

test("falha devolve a vaga, mas insistir tem teto proprio", () => {
  for (let i = 0; i < MAXIMO_DE_TENTATIVAS_POR_HORA; i++) devolverEnvio(reservar("falha", INICIO + i * 1000));
  assert.match(recusa("falha", INICIO + MINUTO), /Muitas tentativas/);
  reservar("falha", INICIO + HORA + MINUTO);
});
