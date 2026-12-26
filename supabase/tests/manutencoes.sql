-- Testes de veiculos, manutencoes e da nota fiscal ligada a manutencao.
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

\set titular 'set local role authenticated; set local request.jwt.claims = ''{"sub":"81000000-0000-4000-8000-000000000001","role":"authenticated"}'''
\set membro 'set local role authenticated; set local request.jwt.claims = ''{"sub":"82000000-0000-4000-8000-000000000002","role":"authenticated"}'''
\set outro 'set local role authenticated; set local request.jwt.claims = ''{"sub":"83000000-0000-4000-8000-000000000003","role":"authenticated"}'''
\set duas_casas 'set local role authenticated; set local request.jwt.claims = ''{"sub":"84000000-0000-4000-8000-000000000004","role":"authenticated"}'''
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

create function pg_temp.confere(p_ok boolean, p_descricao text)
returns void
language plpgsql
as $$
begin
  if p_ok is not true then
    raise exception 'FALHA %', p_descricao;
  end if;
end;
$$;

-- Itens de nota que ja estavam no banco. Ficam fora da contagem pela lista, e nao por uma ligacao com
-- a nota, que esconderia do teste um item visivel cuja nota nao aparece
create temp table itens_anteriores on commit drop as select id from fiscal_note_items;
grant select on itens_anteriores to authenticated, anon;

-- Quantas linhas da familia do teste o usuario atual enxerga, na ordem veiculos, manutencoes,
-- servicos, ligacoes, notas e itens de nota
create function pg_temp.visiveis()
returns text
language sql
as $$
  select concat_ws(' ',
    (select count(*) from vehicles where family_id = 'a2000000-0000-4000-8000-000000000001'),
    (select count(*) from vehicle_maintenances where family_id = 'a2000000-0000-4000-8000-000000000001'),
    (select count(*) from maintenance_services where family_id = 'a2000000-0000-4000-8000-000000000001'),
    (select count(*) from vehicle_maintenance_services where family_id = 'a2000000-0000-4000-8000-000000000001'),
    (select count(*) from fiscal_notes where family_id = 'a2000000-0000-4000-8000-000000000001' and maintenance_id is not null),
    (select count(*) from fiscal_note_items where id not in (select id from pg_temp.itens_anteriores))
  );
$$;

-- Estoque e inflacao num texto so, para comparar antes e depois das manutencoes
create function pg_temp.retrato_da_despensa()
returns text
language sql
as $$
  select concat(
    (select string_agg(concat_ws(':', id, current_quantity), ',' order by id) from stock_items
     where family_id = 'a2000000-0000-4000-8000-000000000001'),
    ' | ',
    (select string_agg(i::text, ',') from public.household_inflation('a2000000-0000-4000-8000-000000000001', 3) i)
  );
$$;

-- ========== Preparo

insert into auth.users (id, email, aud, role) values
  ('81000000-0000-4000-8000-000000000001', 'titular@manutencoes.local', 'authenticated', 'authenticated'),
  ('82000000-0000-4000-8000-000000000002', 'membro@manutencoes.local', 'authenticated', 'authenticated'),
  ('83000000-0000-4000-8000-000000000003', 'outro@manutencoes.local', 'authenticated', 'authenticated'),
  ('84000000-0000-4000-8000-000000000004', 'duas@manutencoes.local', 'authenticated', 'authenticated');

insert into families (id, name, owner_user_id) values
  ('a2000000-0000-4000-8000-000000000001', 'Familia Manutencoes', '81000000-0000-4000-8000-000000000001'),
  ('b2000000-0000-4000-8000-000000000001', 'Familia Outra', '83000000-0000-4000-8000-000000000003');

insert into family_members (family_id, user_id, invited_email, role, status, joined_at) values
  ('a2000000-0000-4000-8000-000000000001', '82000000-0000-4000-8000-000000000002', 'membro@manutencoes.local', 'membro', 'ativo', now()),
  ('a2000000-0000-4000-8000-000000000001', '84000000-0000-4000-8000-000000000004', 'duas@manutencoes.local', 'membro', 'ativo', now()),
  ('b2000000-0000-4000-8000-000000000001', '84000000-0000-4000-8000-000000000004', 'duas@manutencoes.local', 'membro', 'ativo', now());

-- Duas compras do mesmo item com tres meses entre elas, para a inflacao ter o que mostrar
insert into stock_items (id, family_id, name, unit, min_quantity, ideal_quantity, current_quantity) values
  ('c3000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001', 'Arroz', 'un', 0, 10, 2);
insert into purchases (id, family_id, purchase_date, finalized_at) values
  ('e5000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001', '2026-03-10', now()),
  ('e5000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000001', '2026-06-10', now()),
  ('e5000000-0000-4000-8000-000000000003', 'b2000000-0000-4000-8000-000000000001', '2026-06-10', now());
insert into purchase_items (purchase_id, stock_item_id, stock_factor, item_name, quantity, unit_price, total_price) values
  ('e5000000-0000-4000-8000-000000000001', 'c3000000-0000-4000-8000-000000000001', 1, 'ARROZ', 1, 10, 10),
  ('e5000000-0000-4000-8000-000000000002', 'c3000000-0000-4000-8000-000000000001', 1, 'ARROZ', 1, 12, 12);

:titular;
select pg_temp.confere((select count(*) = 1 from public.household_inflation('a2000000-0000-4000-8000-000000000001', 3)), 'o preparo devia gerar inflacao de um item');
select pg_temp.retrato_da_despensa() as despensa_antes \gset

-- ========== Parte 1, privado por padrao

\echo '== registrar grava manutencao, servicos, nota e itens juntos'
insert into vehicles (id, family_id, brand, model, color, model_year, purchase_year, created_by) values
  ('f1000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000001', 'Fiat', 'Argo', 'Prata', 2021, 2020, '81000000-0000-4000-8000-000000000001')
  returning id;
select public.registrar_manutencao('a2000000-0000-4000-8000-000000000001',
  '{"id":"f2000000-0000-4000-8000-000000000001","vehicle_id":"f1000000-0000-4000-8000-000000000001","maintenance_date":"2026-06-05","value":350.5}',
  array['Troca de óleo', 'Filtro de ar', ' TROCA   DE OLEO ', ''],
  '{"access_key":"35261212345678000199550010000000011000000011","model":55,"status":"importada","uf_code":35,"issuer_name":"Oficina","total_value":350.5}',
  '[{"name":"OLEO 5W30","quantity":4,"unit":"L","unit_price":50,"total_price":200,"product_code":"9"},
    {"name":"FILTRO","quantity":1,"unit":"UN","unit_price":150.5,"total_price":150.5}]');
select pg_temp.confere(pg_temp.visiveis() = '1 1 2 2 1 2', 'o autor devia ver tudo e veio ' || pg_temp.visiveis());
select pg_temp.confere((
  select string_agg(s.name, ',' order by ms.position) = 'Troca de óleo,Filtro de ar'
  from vehicle_maintenance_services ms join maintenance_services s on s.id = ms.service_id), 'nome repetido na lista entra uma vez e a ordem fica');
select pg_temp.confere((select string_agg(item_name, ',' order by position) = 'OLEO 5W30,FILTRO' from fiscal_note_items), 'ordem dos itens da nota');

\echo '== repetir com o mesmo id nao duplica'
select pg_temp.confere(public.registrar_manutencao('a2000000-0000-4000-8000-000000000001',
  '{"id":"f2000000-0000-4000-8000-000000000001","vehicle_id":"f1000000-0000-4000-8000-000000000001","value":350.5}',
  array['Troca de óleo']) = 'f2000000-0000-4000-8000-000000000001', 'devolve a mesma manutencao');
select pg_temp.confere(pg_temp.visiveis() = '1 1 2 2 1 2', 'a repeticao nao grava nada');

\echo '== sem servico, ou com nota invalida, nada fica gravado'
select pg_temp.espera_erro($$select public.registrar_manutencao('a2000000-0000-4000-8000-000000000001',
  '{"vehicle_id":"f1000000-0000-4000-8000-000000000001","value":10}', array[' '])$$, 'P0001', 'ao menos um serviço');
select pg_temp.espera_erro($$select public.registrar_manutencao('a2000000-0000-4000-8000-000000000001',
  '{"vehicle_id":"f1000000-0000-4000-8000-000000000001","value":10}', null)$$, 'P0001', 'ao menos um serviço');
select pg_temp.espera_erro($$select public.registrar_manutencao('a2000000-0000-4000-8000-000000000001',
  '{"vehicle_id":"f1000000-0000-4000-8000-000000000001","value":10}', array['Pneu'], '{"status":"so_numero"}')$$, '23514');
select pg_temp.espera_erro($$select public.registrar_manutencao('a2000000-0000-4000-8000-000000000001',
  '{"vehicle_id":"f1000000-0000-4000-8000-000000000001","value":0}', array['Pneu'])$$, '23514');
select pg_temp.confere(pg_temp.visiveis() = '1 1 2 2 1 2', 'as tentativas recusadas nao deixam rastro');

\echo '== outro membro e outra familia nao veem nada'
:membro;
select pg_temp.confere(pg_temp.visiveis() = '0 0 0 0 0 0', 'membro ve ' || pg_temp.visiveis());
select pg_temp.confere(not exists (select 1 from fiscal_notes), 'a nota privada nao aparece ao membro');
:outro;
select pg_temp.confere(pg_temp.visiveis() = '0 0 0 0 0 0', 'outra familia ve ' || pg_temp.visiveis());

\echo '== membro nao lanca nem mexe no que e privado'
:membro;
select pg_temp.espera_erro($$select public.registrar_manutencao('a2000000-0000-4000-8000-000000000001',
  '{"vehicle_id":"f1000000-0000-4000-8000-000000000001","value":10}', array['Pneu'])$$, 'P0002', 'Veículo não encontrado');
select pg_temp.espera_erro($$insert into vehicle_maintenances (family_id, vehicle_id, value, created_by) values
  ('a2000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 10, '82000000-0000-4000-8000-000000000002')$$, '42501');
select pg_temp.espera_erro($$select public.atualizar_manutencao('f2000000-0000-4000-8000-000000000001', '{"value":1}', array['Pneu'])$$, 'P0002');
select pg_temp.espera_erro($$select public.anexar_nota_a_manutencao('f2000000-0000-4000-8000-000000000001', '{"status":"so_numero","number":1}', '[]')$$, 'P0002');
select pg_temp.espera_erro($$insert into vehicles (family_id, brand, model, color, model_year, purchase_year, created_by) values
  ('a2000000-0000-4000-8000-000000000001', 'Vw', 'Gol', 'Azul', 2020, 2020, '81000000-0000-4000-8000-000000000001')$$, '42501');

\echo '== veiculo de outra familia e recusado'
:outro;
insert into vehicles (id, family_id, brand, model, color, model_year, purchase_year, created_by) values
  ('f1000000-0000-4000-8000-000000000003', 'b2000000-0000-4000-8000-000000000001', 'Honda', 'Fit', 'Preto', 2015, 2018, '83000000-0000-4000-8000-000000000003');
select pg_temp.espera_erro($$select public.registrar_manutencao('b2000000-0000-4000-8000-000000000001',
  '{"vehicle_id":"f1000000-0000-4000-8000-000000000001","value":10}', array['Pneu'])$$, 'P0002');
select pg_temp.espera_erro($$select public.registrar_manutencao('a2000000-0000-4000-8000-000000000001',
  '{"vehicle_id":"f1000000-0000-4000-8000-000000000001","value":10}', array['Pneu'])$$, 'P0002');
:admin;
select pg_temp.espera_erro($$insert into vehicle_maintenances (family_id, vehicle_id, value) values
  ('b2000000-0000-4000-8000-000000000001', 'f1000000-0000-4000-8000-000000000001', 10)$$, '23503');

\echo '== limites do veiculo'
:titular;
select pg_temp.espera_erro($$insert into vehicles (family_id, brand, model, color, model_year, purchase_year, created_by) values
  ('a2000000-0000-4000-8000-000000000001', 'Vw', 'Gol', 'Azul', 2022, 2020, '81000000-0000-4000-8000-000000000001')$$, '23514');
select pg_temp.espera_erro($$insert into vehicles (family_id, brand, model, color, model_year, purchase_year, created_by) values
  ('a2000000-0000-4000-8000-000000000001', ' ', 'Gol', 'Azul', 2020, 2020, '81000000-0000-4000-8000-000000000001')$$, '23514');

\echo '== nome igual de duas pessoas em modo privado fica um para cada'
:membro;
insert into vehicles (id, family_id, brand, model, color, model_year, purchase_year, created_by) values
  ('f1000000-0000-4000-8000-000000000002', 'a2000000-0000-4000-8000-000000000001', 'Ford', 'Ka', 'Branco', 2019, 2020, '82000000-0000-4000-8000-000000000002');
select public.registrar_manutencao('a2000000-0000-4000-8000-000000000001',
  '{"id":"f2000000-0000-4000-8000-000000000002","vehicle_id":"f1000000-0000-4000-8000-000000000002","maintenance_date":"2026-06-06","value":100}',
  array['troca de oleo']);
select pg_temp.confere(pg_temp.visiveis() = '1 1 1 1 0 0', 'membro ve so o dele e veio ' || pg_temp.visiveis());

\echo '== nome reaproveitado sem acento e em maiusculas'
select public.registrar_manutencao('a2000000-0000-4000-8000-000000000001',
  '{"id":"f2000000-0000-4000-8000-000000000003","vehicle_id":"f1000000-0000-4000-8000-000000000002","value":120}',
  array['TROCA DE ÓLEO']);
select pg_temp.confere((select count(*) = 1 from maintenance_services), 'o nome cadastrado e reaproveitado');
select pg_temp.confere((select maintenance_date = current_date from vehicle_maintenances where id = 'f2000000-0000-4000-8000-000000000003'), 'data padrao e hoje');
select pg_temp.confere(private.chave_do_servico('  ÇÃÉÍÕÜ   Freio ') = 'caeiou freio', 'chave sem acento e em minusculas');

\echo 'Parte 1 OK'

-- ========== Parte 2, nota fiscal

\echo '== chave repetida entre manutencao privada, compra e outra manutencao'
select pg_temp.espera_erro($$select public.importar_nota_fiscal('a2000000-0000-4000-8000-000000000001',
  '{"access_key":"35261212345678000199550010000000011000000011","model":55,"status":"importada","uf_code":35}', '[]')$$, '23505');
select pg_temp.espera_erro($$select public.anexar_nota_a_manutencao('f2000000-0000-4000-8000-000000000002',
  '{"access_key":"35261212345678000199550010000000011000000011","model":55,"status":"so_chave","uf_code":35}', '[]')$$, '23505', 'já foi registrada');
select public.importar_nota_fiscal('a2000000-0000-4000-8000-000000000001',
  '{"access_key":"35261212345678000199550010000000011000000022","model":65,"status":"importada","uf_code":35,"issuer_name":"Mercado"}', '[]');
select pg_temp.espera_erro($$select public.anexar_nota_a_manutencao('f2000000-0000-4000-8000-000000000002',
  '{"access_key":"35261212345678000199550010000000011000000022","model":65,"status":"so_chave","uf_code":35}', '[]')$$, '23505', 'já foi registrada');

\echo '== chave em uso e avisada sem revelar a manutencao privada'
:membro;
select pg_temp.confere(not exists (select 1 from fiscal_notes where access_key = '35261212345678000199550010000000011000000011'), 'membro nao ve a nota privada');
select pg_temp.confere(public.nota_ja_registrada('a2000000-0000-4000-8000-000000000001', '35261212345678000199550010000000011000000011'), 'membro sabe que a chave esta em uso');
select pg_temp.confere(not public.nota_ja_registrada('a2000000-0000-4000-8000-000000000001', '35261212345678000199550010000000011000000099'), 'chave livre');
:outro;
select pg_temp.confere(public.nota_ja_registrada('a2000000-0000-4000-8000-000000000001', '35261212345678000199550010000000011000000011') is null, 'quem nao e da familia nao recebe resposta');
:membro;

\echo '== nota so com numero, uma por manutencao, sem itens'
select public.anexar_nota_a_manutencao('f2000000-0000-4000-8000-000000000002', '{"status":"so_numero","number":77}', '[]');
select pg_temp.espera_erro($$select public.anexar_nota_a_manutencao('f2000000-0000-4000-8000-000000000002', '{"status":"so_numero","number":78}', '[]')$$, '23505', 'já tem uma nota');
select pg_temp.espera_erro($$select public.anexar_nota_a_manutencao('f2000000-0000-4000-8000-000000000003', '{"status":"so_numero","number":78}', '[{"name":"X","quantity":1}]')$$, 'P0001', 'tem itens');
select pg_temp.espera_erro($$insert into fiscal_note_items (note_id, position, item_name, quantity)
  select id, 1, 'X', 1 from fiscal_notes where number = 77$$, '42501');
select pg_temp.espera_erro($$insert into fiscal_note_items (note_id, position, item_name, quantity)
  select id, 1, 'X', 1 from fiscal_notes where issuer_name = 'Mercado'$$, '42501');

\echo '== nota com zero ou dois donos e recusada'
:admin;
select pg_temp.espera_erro($$insert into fiscal_notes (family_id, status, number) values
  ('a2000000-0000-4000-8000-000000000001', 'so_numero', 1)$$, '23514', 'fiscal_notes_um_dono');
select pg_temp.espera_erro($$insert into fiscal_notes (family_id, purchase_id, maintenance_id, status, number) values
  ('a2000000-0000-4000-8000-000000000001', 'e5000000-0000-4000-8000-000000000001', 'f2000000-0000-4000-8000-000000000003', 'so_numero', 1)$$, '23514', 'fiscal_notes_um_dono');

\echo '== nota de compra continua aberta a familia, e nao vai para compra de outra casa'
:titular;
select pg_temp.confere((select count(*) = 1 from fiscal_notes where issuer_name = 'Mercado'), 'titular ve a nota da compra do membro');
:duas_casas;
insert into fiscal_notes (family_id, purchase_id, status, number, created_by) values
  ('a2000000-0000-4000-8000-000000000001', 'e5000000-0000-4000-8000-000000000001', 'so_numero', 501, '84000000-0000-4000-8000-000000000004');
select pg_temp.espera_erro($$update fiscal_notes set purchase_id = 'e5000000-0000-4000-8000-000000000003' where number = 501$$, '42501');
:titular;
update fiscal_notes set number = 502 where number = 501;
select pg_temp.confere((select count(*) = 1 from fiscal_notes where number = 502), 'membro corrige nota informada de compra');
delete from fiscal_notes where number = 502;
select pg_temp.confere((select count(*) = 0 from fiscal_notes where number = 502), 'membro tira nota informada de compra');

\echo '== funcoes de compra nao alcancam a nota da manutencao'
select pg_temp.espera_erro(format('select public.excluir_nota_importada(%L)', (select id from fiscal_notes where issuer_name = 'Oficina')), 'P0002');
select pg_temp.espera_erro(format('select public.remover_nota_da_compra(%L)', (select id from fiscal_notes where issuer_name = 'Oficina')), 'P0002');

\echo 'Parte 2 OK'

-- ========== Parte 3, compartilhado

\echo '== so o titular liga o compartilhamento'
:membro;
update families set manutencoes_compartilhadas = true where id = 'a2000000-0000-4000-8000-000000000001';
select pg_temp.confere((select not manutencoes_compartilhadas from families where id = 'a2000000-0000-4000-8000-000000000001'), 'membro nao liga');
:titular;
update families set manutencoes_compartilhadas = true where id = 'a2000000-0000-4000-8000-000000000001';
select pg_temp.confere((select manutencoes_compartilhadas and not abastecimentos_compartilhados from families where id = 'a2000000-0000-4000-8000-000000000001'), 'titular liga sem mexer no combustivel');

\echo '== todos da familia veem tudo, a outra familia nao'
select pg_temp.confere(pg_temp.visiveis() = '2 3 3 4 2 2', 'titular ve ' || pg_temp.visiveis());
:membro;
select pg_temp.confere(pg_temp.visiveis() = '2 3 3 4 2 2', 'membro ve ' || pg_temp.visiveis());
:outro;
select pg_temp.confere(pg_temp.visiveis() = '0 0 0 0 0 0', 'outra familia ve ' || pg_temp.visiveis());

\echo '== membro lanca no carro do titular e reaproveita o nome dele'
:membro;
select public.registrar_manutencao('a2000000-0000-4000-8000-000000000001',
  '{"id":"f2000000-0000-4000-8000-000000000004","vehicle_id":"f1000000-0000-4000-8000-000000000001","value":80}',
  array['FILTRO DE AR', 'Alinhamento']);
select pg_temp.confere(pg_temp.visiveis() = '2 4 4 6 2 2', 'so o alinhamento e nome novo e veio ' || pg_temp.visiveis());

\echo '== membro nao altera nem exclui o que nao lancou'
select pg_temp.espera_erro($$select public.atualizar_manutencao('f2000000-0000-4000-8000-000000000001', '{"value":1}', array['Pneu'])$$, '42501');
select pg_temp.espera_erro($$select public.anexar_nota_a_manutencao('f2000000-0000-4000-8000-000000000001', '{"status":"so_numero","number":1}', '[]')$$, '42501');
select pg_temp.espera_erro($$insert into vehicle_maintenance_services (maintenance_id, service_id, family_id, position)
  select 'f2000000-0000-4000-8000-000000000001', id, family_id, 9 from maintenance_services where name = 'Alinhamento'$$, '42501');
update vehicle_maintenances set value = 1 where id = 'f2000000-0000-4000-8000-000000000001';
update vehicles set color = 'Rosa', active = false where id = 'f1000000-0000-4000-8000-000000000001';
update fiscal_notes set issuer_name = 'Trocada' where maintenance_id = 'f2000000-0000-4000-8000-000000000001';
delete from fiscal_notes where maintenance_id = 'f2000000-0000-4000-8000-000000000001';
delete from fiscal_note_items;
delete from vehicle_maintenance_services where maintenance_id = 'f2000000-0000-4000-8000-000000000001';
delete from vehicle_maintenances where id = 'f2000000-0000-4000-8000-000000000001';
delete from vehicles where id = 'f1000000-0000-4000-8000-000000000001';
select pg_temp.confere(pg_temp.visiveis() = '2 4 4 6 2 2', 'nada foi excluido e veio ' || pg_temp.visiveis());
select pg_temp.confere((select value = 350.5 from vehicle_maintenances where id = 'f2000000-0000-4000-8000-000000000001'), 'valor intacto');
select pg_temp.confere((select color = 'Prata' and active from vehicles where id = 'f1000000-0000-4000-8000-000000000001'), 'veiculo intacto');
select pg_temp.confere((select count(*) = 1 from fiscal_notes where issuer_name = 'Oficina'), 'nota intacta');

\echo '== o dono do veiculo tambem nao altera o que o outro lancou nele'
:titular;
select pg_temp.espera_erro($$select public.atualizar_manutencao('f2000000-0000-4000-8000-000000000004', '{"value":1}', array['Pneu'])$$, '42501');

\echo '== veiculo com manutencao nao e excluido, so arquivado'
select pg_temp.espera_erro($$delete from vehicles where id = 'f1000000-0000-4000-8000-000000000001'$$, '23503');
update vehicles set active = false where id = 'f1000000-0000-4000-8000-000000000001';
select pg_temp.confere((select not active from vehicles where id = 'f1000000-0000-4000-8000-000000000001'), 'dono arquiva');
insert into vehicles (id, family_id, brand, model, color, model_year, purchase_year, created_by) values
  ('f1000000-0000-4000-8000-000000000009', 'a2000000-0000-4000-8000-000000000001', 'Vw', 'Gol', 'Azul', 2020, 2020, '81000000-0000-4000-8000-000000000001');
delete from vehicles where id = 'f1000000-0000-4000-8000-000000000009';
select pg_temp.confere(not exists (select 1 from vehicles where id = 'f1000000-0000-4000-8000-000000000009'), 'veiculo sem manutencao e excluido');

\echo 'Parte 3 OK'

-- ========== Parte 4, compartilhamento desligado de novo

\echo '== quem lancou no carro do outro continua vendo a propria manutencao e o veiculo'
update families set manutencoes_compartilhadas = false where id = 'a2000000-0000-4000-8000-000000000001';
select pg_temp.confere((select count(*) = 2 from vehicle_maintenances), 'dono ve o que foi lancado no carro dele');
select pg_temp.confere((select count(*) = 1 from vehicles), 'dono deixa de ver o carro do membro');
select pg_temp.confere(exists (select 1 from maintenance_services where name = 'Alinhamento'), 'dono ve o servico usado no carro dele');
select pg_temp.confere(not exists (select 1 from maintenance_services where name = 'troca de oleo'), 'dono nao ve o servico privado do membro');
:membro;
select pg_temp.confere((select count(*) = 2 from vehicles), 'membro ve o carro em que lancou');
select pg_temp.confere((select count(*) = 3 from vehicle_maintenances), 'membro ve so as proprias manutencoes');
select pg_temp.confere(not exists (select 1 from fiscal_notes where issuer_name = 'Oficina'), 'membro deixa de ver a nota do titular');
select pg_temp.confere(not exists (select 1 from fiscal_note_items), 'membro deixa de ver os itens');
select pg_temp.confere(exists (select 1 from maintenance_services where name = 'Filtro de ar'), 'membro ve o nome do titular que ele usou');
select pg_temp.confere(not exists (select 1 from maintenance_services where name = 'Troca de óleo'), 'membro nao ve o nome que nao usou');

\echo '== membro corrige a propria manutencao antiga, mas nao leva outra para o carro do titular'
select public.atualizar_manutencao('f2000000-0000-4000-8000-000000000004', '{"value":90,"maintenance_date":"2026-06-07"}', array['Balanceamento', 'alinhamento']);
select pg_temp.confere((select value = 90 and maintenance_date = '2026-06-07' from vehicle_maintenances where id = 'f2000000-0000-4000-8000-000000000004'), 'valor e data corrigidos');
select pg_temp.confere((
  select string_agg(s.name, ',' order by ms.position) = 'Balanceamento,Alinhamento'
  from vehicle_maintenance_services ms join maintenance_services s on s.id = ms.service_id
  where ms.maintenance_id = 'f2000000-0000-4000-8000-000000000004'), 'lista de servicos trocada');
select pg_temp.espera_erro($$select public.atualizar_manutencao('f2000000-0000-4000-8000-000000000003', '{"vehicle_id":"f1000000-0000-4000-8000-000000000001"}', array['Pneu'])$$, 'P0002');
select pg_temp.espera_erro($$update vehicle_maintenances set vehicle_id = 'f1000000-0000-4000-8000-000000000001' where id = 'f2000000-0000-4000-8000-000000000003'$$, '42501');
select pg_temp.espera_erro($$select public.registrar_manutencao('a2000000-0000-4000-8000-000000000001',
  '{"vehicle_id":"f1000000-0000-4000-8000-000000000001","value":10}', array['Pneu'])$$, 'P0002');

\echo 'Parte 4 OK'

-- ========== Parte 5, exclusoes, estoque e inflacao

\echo '== estoque e inflacao sem mudanca'
:titular;
select pg_temp.confere(pg_temp.retrato_da_despensa() = :'despensa_antes', 'a manutencao nao mexe na despensa');
:admin;
select pg_temp.confere(not exists (select 1 from purchase_items where item_name in ('OLEO 5W30', 'FILTRO')), 'item de oficina nao vira item de compra');

\echo '== tirar a nota errada mantem a manutencao e libera a chave'
:titular;
delete from fiscal_notes where maintenance_id = 'f2000000-0000-4000-8000-000000000001';
select pg_temp.confere(not exists (select 1 from fiscal_note_items), 'itens saem com a nota');
select public.anexar_nota_a_manutencao('f2000000-0000-4000-8000-000000000001',
  '{"access_key":"35261212345678000199550010000000011000000011","model":55,"status":"importada","uf_code":35,"issuer_name":"Oficina"}',
  '[{"name":"OLEO 5W30","quantity":4}]');

\echo '== excluir a manutencao leva a nota e os itens'
delete from vehicle_maintenances where id = 'f2000000-0000-4000-8000-000000000001';
:admin;
select pg_temp.confere(not exists (select 1 from fiscal_notes where issuer_name = 'Oficina'), 'nota excluida');
select pg_temp.confere(not exists (select 1 from fiscal_note_items where item_name = 'OLEO 5W30'), 'itens excluidos');
select pg_temp.confere(not exists (select 1 from vehicle_maintenance_services where maintenance_id = 'f2000000-0000-4000-8000-000000000001'), 'ligacoes excluidas');

\echo '== visitante sem login nao le nem executa'
set local role anon;
select pg_temp.confere(pg_temp.visiveis() = '0 0 0 0 0 0', 'anon nao ve nada');
select pg_temp.espera_erro($$select public.registrar_manutencao('a2000000-0000-4000-8000-000000000001', '{}', array['Pneu'])$$, '42501');
select pg_temp.espera_erro($$select public.nota_ja_registrada('a2000000-0000-4000-8000-000000000001', '1')$$, '42501');
:admin;
select pg_temp.confere((
  select count(*) = 5 and bool_and(relrowsecurity) from pg_class
  where oid in ('vehicles'::regclass, 'vehicle_maintenances'::regclass, 'maintenance_services'::regclass,
                'vehicle_maintenance_services'::regclass, 'fiscal_note_items'::regclass)), 'RLS ligado nas tabelas novas');

\echo '== excluir a conta do membro mantem o historico'
-- A compra do membro sai antes porque o schema inicial nao deixa apagar conta com compra registrada
delete from purchases where created_by = '82000000-0000-4000-8000-000000000002';
delete from auth.users where id = '82000000-0000-4000-8000-000000000002';
select pg_temp.confere((select count(*) = 3 and bool_and(created_by is null) from vehicle_maintenances
  where family_id = 'a2000000-0000-4000-8000-000000000001'), 'manutencoes ficam sem autor');

\echo '== excluir a familia leva tudo'
delete from families where id = 'a2000000-0000-4000-8000-000000000001';
select pg_temp.confere(pg_temp.visiveis() = '0 0 0 0 0 0', 'nada sobra da familia');

\echo 'Parte 5 OK'

rollback;
