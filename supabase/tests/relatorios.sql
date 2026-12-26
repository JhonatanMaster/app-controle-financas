-- Testes dos relatorios de custo total, manutencao e combustivel.
--
-- Roda inteiro numa transacao desfeita no fim, entao nao deixa dados no banco. Cada usuario e
-- simulado com o papel authenticated e o sub no request.jwt.claims, como o PostgREST faz, e o RLS
-- vale como numa chamada de verdade. Qualquer falha para o script com erro.
--
-- Roda num banco local do Docker pelo psql do container, com o usuario postgres, lendo este arquivo
-- pela entrada padrao.

\set ON_ERROR_STOP 1
\set QUIET 1
\o /dev/null

\set titular 'set local role authenticated; set local request.jwt.claims = ''{"sub":"91000000-0000-4000-8000-000000000001","role":"authenticated"}'''
\set membro 'set local role authenticated; set local request.jwt.claims = ''{"sub":"92000000-0000-4000-8000-000000000002","role":"authenticated"}'''
\set outro 'set local role authenticated; set local request.jwt.claims = ''{"sub":"93000000-0000-4000-8000-000000000003","role":"authenticated"}'''
\set admin 'set local role postgres'

begin;

-- Roda o comando e confere o codigo do erro e, quando informado, um trecho da mensagem
create function pg_temp.espera_erro(p_sql text, p_codigo text, p_trecho text default null)
returns void
language plpgsql
as $$
declare
  v_estado text;
  v_mensagem text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_estado = returned_sqlstate, v_mensagem = message_text;
    if v_estado <> p_codigo then
      raise exception 'Esperava % e veio % (%) em %', p_codigo, v_estado, v_mensagem, p_sql;
    end if;
    if p_trecho is not null and position(p_trecho in v_mensagem) = 0 then
      raise exception 'Mensagem inesperada (%) em %', v_mensagem, p_sql;
    end if;
    return;
  end;
  raise exception 'Esperava o erro % e o comando passou em %', p_codigo, p_sql;
end;
$$;

create function pg_temp.igual(p_veio jsonb, p_esperado jsonb, p_descricao text)
returns void
language plpgsql
as $$
begin
  if p_veio is distinct from p_esperado then
    raise exception 'FALHA % veio % e esperava %', p_descricao, p_veio, p_esperado;
  end if;
end;
$$;

-- Relatorios da familia do teste em novembro de 2026, vistos pelo usuario atual
create function pg_temp.custo() returns jsonb language sql as
  $$ select public.relatorio_custo_total('a3000000-0000-4000-8000-000000000001', '2026-11-01', '2026-11-30') $$;
create function pg_temp.manutencao(p_vehicle_id uuid default null) returns jsonb language sql as
  $$ select public.relatorio_manutencao('a3000000-0000-4000-8000-000000000001', '2026-11-01', '2026-11-30', p_vehicle_id) $$;
create function pg_temp.combustivel() returns jsonb language sql as
  $$ select public.relatorio_combustivel('a3000000-0000-4000-8000-000000000001', '2026-11-01', '2026-11-30') $$;

-- ========== Preparo

insert into auth.users (id, email, aud, role) values
  ('91000000-0000-4000-8000-000000000001', 'titular@relatorios.local', 'authenticated', 'authenticated'),
  ('92000000-0000-4000-8000-000000000002', 'membro@relatorios.local', 'authenticated', 'authenticated'),
  ('93000000-0000-4000-8000-000000000003', 'outro@relatorios.local', 'authenticated', 'authenticated');
insert into families (id, name, owner_user_id) values
  ('a3000000-0000-4000-8000-000000000001', 'Familia Relatorios', '91000000-0000-4000-8000-000000000001'),
  ('b3000000-0000-4000-8000-000000000001', 'Familia Outra', '93000000-0000-4000-8000-000000000003');
insert into family_members (family_id, user_id, invited_email, display_name, role, status, joined_at) values
  ('a3000000-0000-4000-8000-000000000001', '92000000-0000-4000-8000-000000000002', 'membro@relatorios.local', 'Membro', 'membro', 'ativo', now());
insert into people (id, family_id, name) values
  ('d3000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', 'Pessoa');

-- Compras nos dois limites do periodo, um dia antes, um dia depois, pendente, aberta e de outra casa
insert into purchases (id, family_id, purchase_date, type, total_value, value_status, finalized_at, notes) values
  ('e6000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', '2026-11-01', 'avulsa', 100, 'definido', now(), 'Mercado'),
  ('e6000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-000000000001', '2026-11-30', 'reposicao', 50.25, 'definido', now(), null),
  ('e6000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-000000000001', '2026-10-31', 'avulsa', 1000, 'definido', now(), null),
  ('e6000000-0000-4000-8000-000000000004', 'a3000000-0000-4000-8000-000000000001', '2026-12-01', 'avulsa', 1000, 'definido', now(), null),
  ('e6000000-0000-4000-8000-000000000005', 'a3000000-0000-4000-8000-000000000001', '2026-11-10', 'avulsa', null, 'pendente', now(), null),
  ('e6000000-0000-4000-8000-000000000006', 'a3000000-0000-4000-8000-000000000001', '2026-11-10', 'reposicao', 700, 'definido', null, null),
  ('e6000000-0000-4000-8000-000000000007', 'b3000000-0000-4000-8000-000000000001', '2026-11-10', 'avulsa', 900, 'definido', now(), null);
insert into purchase_splits (purchase_id, person_id, amount) values
  ('e6000000-0000-4000-8000-000000000001', 'd3000000-0000-4000-8000-000000000001', 40);

insert into fuel_fills (family_id, created_by, fill_date, fuel_type, value, station_name) values
  ('a3000000-0000-4000-8000-000000000001', '91000000-0000-4000-8000-000000000001', '2026-11-01', 'gasolina', 200, 'Posto A'),
  ('a3000000-0000-4000-8000-000000000001', '91000000-0000-4000-8000-000000000001', '2026-11-15', 'alcool', 80, null),
  ('a3000000-0000-4000-8000-000000000001', '91000000-0000-4000-8000-000000000001', '2026-12-01', 'gasolina', 999, null),
  ('a3000000-0000-4000-8000-000000000001', '92000000-0000-4000-8000-000000000002', '2026-11-30', 'gasolina', 30, null);

:titular;
insert into vehicles (id, family_id, brand, model, color, model_year, purchase_year, created_by) values
  ('f3000000-0000-4000-8000-000000000001', 'a3000000-0000-4000-8000-000000000001', 'Fiat', 'Argo', 'Prata', 2021, 2020, '91000000-0000-4000-8000-000000000001'),
  ('f3000000-0000-4000-8000-000000000003', 'a3000000-0000-4000-8000-000000000001', 'Honda', 'Fit', 'Preto', 2015, 2018, '91000000-0000-4000-8000-000000000001');
select public.registrar_manutencao('a3000000-0000-4000-8000-000000000001',
  '{"id":"f4000000-0000-4000-8000-000000000001","vehicle_id":"f3000000-0000-4000-8000-000000000001","maintenance_date":"2026-11-05","value":350}',
  array['Troca de óleo', 'Filtro de ar', 'Alinhamento'],
  '{"access_key":"35261212345678000199550010000000011000000333","model":55,"status":"importada","uf_code":35,"number":10,"issuer_name":"Oficina"}',
  '[{"name":"OLEO","quantity":4,"unit":"L","unit_price":50,"total_price":200},
    {"name":"FILTRO","quantity":1,"unit":"UN","unit_price":100,"total_price":100},
    {"name":"MAO DE OBRA","quantity":1,"unit":"UN","unit_price":50,"total_price":50}]');
select public.registrar_manutencao('a3000000-0000-4000-8000-000000000001',
  '{"vehicle_id":"f3000000-0000-4000-8000-000000000003","maintenance_date":"2026-11-30","value":150}', array['Pneu']);
select public.registrar_manutencao('a3000000-0000-4000-8000-000000000001',
  '{"vehicle_id":"f3000000-0000-4000-8000-000000000003","maintenance_date":"2026-12-01","value":999}', array['Pneu']);
:membro;
insert into vehicles (id, family_id, brand, model, color, model_year, purchase_year, created_by) values
  ('f3000000-0000-4000-8000-000000000002', 'a3000000-0000-4000-8000-000000000001', 'Ford', 'Ka', 'Branco', 2019, 2020, '92000000-0000-4000-8000-000000000002');
select public.registrar_manutencao('a3000000-0000-4000-8000-000000000001',
  '{"vehicle_id":"f3000000-0000-4000-8000-000000000002","maintenance_date":"2026-11-20","value":70}', array['Freio']);

-- ========== Modo individual

\echo '== custo total, limites inclusivos, pendente contada a parte e rateio sem desconto'
:titular;
select pg_temp.igual(pg_temp.custo() - 'lancamentos', '{
  "total": 930.25,
  "categorias": [
    {"categoria": "compras", "quantidade": 2, "valor": 150.25},
    {"categoria": "combustivel", "quantidade": 2, "valor": 280},
    {"categoria": "manutencao", "quantidade": 2, "valor": 500}],
  "meses": [{"mes": "2026-11", "compras": 150.25, "combustivel": 280, "manutencao": 500, "total": 930.25}],
  "comprasSemValor": 1, "combustivelIndividual": true, "manutencaoIndividual": true}', 'custo do titular');
select pg_temp.igual(
  (select jsonb_agg(l ->> 'descricao' order by l ->> 'data', l ->> 'categoria') from jsonb_array_elements(pg_temp.custo() -> 'lancamentos') l),
  '["Gasolina, Posto A", "Mercado", "Fiat Argo, Troca de óleo, Filtro de ar, Alinhamento", "Álcool", "Reposição do estoque", "Honda Fit, Pneu"]',
  'descricoes');

\echo '== evolucao mostra o mes sem gasto'
select pg_temp.igual(
  public.relatorio_custo_total('a3000000-0000-4000-8000-000000000001', '2026-09-15', '2026-12-01') #> '{meses}',
  '[{"mes": "2026-09", "compras": 0, "combustivel": 0, "manutencao": 0, "total": 0},
    {"mes": "2026-10", "compras": 1000, "combustivel": 0, "manutencao": 0, "total": 1000},
    {"mes": "2026-11", "compras": 150.25, "combustivel": 280, "manutencao": 500, "total": 930.25},
    {"mes": "2026-12", "compras": 1000, "combustivel": 999, "manutencao": 999, "total": 2998}]', 'meses');

\echo '== manutencao com tres servicos e nota de tres itens conta uma vez'
select pg_temp.igual(pg_temp.manutencao() - 'manutencoes' - 'itens', '{
  "total": 500, "quantidade": 2, "veiculo": null, "individual": true,
  "veiculos": [
    {"id": "f3000000-0000-4000-8000-000000000001", "nome": "Fiat Argo 2021", "cor": "Prata", "quantidade": 1, "valor": 350},
    {"id": "f3000000-0000-4000-8000-000000000003", "nome": "Honda Fit 2015", "cor": "Preto", "quantidade": 1, "valor": 150}]}', 'resumo');
select pg_temp.igual(pg_temp.manutencao() #> '{manutencoes,0}', '{
  "id": "f4000000-0000-4000-8000-000000000001", "data": "2026-11-05", "veiculo": "Fiat Argo 2021",
  "servicos": ["Troca de óleo", "Filtro de ar", "Alinhamento"], "nota": {"numero": 10, "emitente": "Oficina"}, "valor": 350}', 'linha');
select pg_temp.igual(
  (select jsonb_agg(i ->> 'nome') from jsonb_array_elements(pg_temp.manutencao() -> 'itens') i),
  '["OLEO", "FILTRO", "MAO DE OBRA"]', 'itens na ordem da nota');

\echo '== veiculo especifico, e veiculo que a pessoa nao ve'
select pg_temp.igual(pg_temp.manutencao('f3000000-0000-4000-8000-000000000003') - 'manutencoes' - 'veiculos', '{
  "total": 150, "quantidade": 1, "itens": [], "individual": true,
  "veiculo": {"id": "f3000000-0000-4000-8000-000000000003", "nome": "Honda Fit 2015", "cor": "Preto"}}', 'so o Fit');
select pg_temp.espera_erro($$select pg_temp.manutencao('f3000000-0000-4000-8000-000000000002')$$, 'P0002', 'Veículo não encontrado');

\echo '== combustivel por tipo'
select pg_temp.igual(pg_temp.combustivel(), '{
  "total": 280, "quantidade": 2, "individual": true,
  "tipos": [{"tipo": "gasolina", "quantidade": 1, "valor": 200}, {"tipo": "alcool", "quantidade": 1, "valor": 80}],
  "abastecimentos": [
    {"data": "2026-11-01", "tipo": "gasolina", "posto": "Posto A", "autor": "titular@relatorios.local", "valor": 200},
    {"data": "2026-11-15", "tipo": "alcool", "posto": null, "autor": "titular@relatorios.local", "valor": 80}]}', 'combustivel do titular');

\echo '== o membro soma as compras da familia e so o proprio carro'
:membro;
select pg_temp.igual(pg_temp.custo() -> 'categorias', '[
  {"categoria": "compras", "quantidade": 2, "valor": 150.25},
  {"categoria": "combustivel", "quantidade": 1, "valor": 30},
  {"categoria": "manutencao", "quantidade": 1, "valor": 70}]', 'custo do membro');
select pg_temp.igual(pg_temp.manutencao() -> 'itens', '[]', 'membro nao ve itens da nota privada');

\echo '== outra familia recebe tudo zerado'
:outro;
select pg_temp.igual(pg_temp.custo() -> 'total', '0', 'custo de outra familia');
select pg_temp.igual(pg_temp.custo() -> 'comprasSemValor', '0', 'pendentes de outra familia');
select pg_temp.igual(pg_temp.manutencao() -> 'quantidade', '0', 'manutencao de outra familia');
select pg_temp.igual(pg_temp.combustivel() -> 'quantidade', '0', 'combustivel de outra familia');
select pg_temp.espera_erro($$select pg_temp.manutencao('f3000000-0000-4000-8000-000000000001')$$, 'P0002');

-- ========== Compartilhado

\echo '== compartilhado, todos somam tudo'
:titular;
update families set abastecimentos_compartilhados = true, manutencoes_compartilhadas = true
  where id = 'a3000000-0000-4000-8000-000000000001';
select set_config('teste.custo', pg_temp.custo()::text, true);
select pg_temp.igual(pg_temp.custo() - 'lancamentos' - 'meses', '{
  "total": 1030.25,
  "categorias": [
    {"categoria": "compras", "quantidade": 2, "valor": 150.25},
    {"categoria": "combustivel", "quantidade": 3, "valor": 310},
    {"categoria": "manutencao", "quantidade": 3, "valor": 570}],
  "comprasSemValor": 1, "combustivelIndividual": false, "manutencaoIndividual": false}', 'custo compartilhado');
:membro;
select pg_temp.igual(pg_temp.custo(), current_setting('teste.custo')::jsonb, 'os dois veem o mesmo relatorio');
select pg_temp.igual(pg_temp.manutencao() -> 'total', '570', 'manutencao compartilhada');
select pg_temp.igual(pg_temp.combustivel() -> 'total', '310', 'combustivel compartilhado');

-- ========== Periodo

\echo '== periodo vazio, invalido e longo demais'
select pg_temp.igual(public.relatorio_custo_total('a3000000-0000-4000-8000-000000000001', '2020-01-01', '2020-01-31') - 'categorias' - 'meses',
  '{"total": 0, "lancamentos": [], "comprasSemValor": 0, "combustivelIndividual": false, "manutencaoIndividual": false}', 'custo vazio');
select pg_temp.igual(public.relatorio_manutencao('a3000000-0000-4000-8000-000000000001', '2020-01-01', '2020-01-31'),
  '{"total": 0, "quantidade": 0, "veiculo": null, "veiculos": [], "manutencoes": [], "itens": [], "individual": false}', 'manutencao vazia');
select pg_temp.igual(public.relatorio_combustivel('a3000000-0000-4000-8000-000000000001', '2020-01-01', '2020-01-31'),
  '{"total": 0, "quantidade": 0, "tipos": [], "abastecimentos": [], "individual": false}', 'combustivel vazio');
select pg_temp.espera_erro($$select public.relatorio_combustivel('a3000000-0000-4000-8000-000000000001', '2026-11-02', '2026-11-01')$$, 'P0001', 'Período inválido');
select pg_temp.espera_erro($$select public.relatorio_manutencao('a3000000-0000-4000-8000-000000000001', null, '2026-11-01')$$, 'P0001', 'Período inválido');
select public.relatorio_custo_total('a3000000-0000-4000-8000-000000000001', '2022-01-01', '2026-12-31');
select pg_temp.espera_erro($$select public.relatorio_custo_total('a3000000-0000-4000-8000-000000000001', '2022-01-01', '2027-01-01')$$, 'P0001', '5 anos');

\echo '== visitante sem login nao executa'
set local role anon;
select pg_temp.espera_erro($$select public.relatorio_custo_total('a3000000-0000-4000-8000-000000000001', '2026-11-01', '2026-11-30')$$, '42501');
select pg_temp.espera_erro($$select public.relatorio_manutencao('a3000000-0000-4000-8000-000000000001', '2026-11-01', '2026-11-30')$$, '42501');
select pg_temp.espera_erro($$select public.relatorio_combustivel('a3000000-0000-4000-8000-000000000001', '2026-11-01', '2026-11-30')$$, '42501');

\echo 'Relatorios OK'

rollback;
