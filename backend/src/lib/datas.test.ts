import { test } from "node:test";
import assert from "node:assert/strict";
import { hojeEmBrasilia } from "./datas.js";

test("hojeEmBrasilia so vira o dia a meia noite de Brasilia", () => {
  assert.equal(hojeEmBrasilia(new Date("2026-12-26T02:59:00Z")), "2026-12-25");
  assert.equal(hojeEmBrasilia(new Date("2026-12-26T03:00:00Z")), "2026-12-26");
});
