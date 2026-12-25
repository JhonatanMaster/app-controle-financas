-- Testes das travas da compra finalizada e das correcoes do titular.
--
-- Roda inteiro numa transacao desfeita no fim, entao nao deixa dados no banco. Cada usuario e
-- simulado com o papel authenticated e o sub no request.jwt.claims, como o PostgREST faz, e o RLS
-- vale como numa chamada de verdade. Qualquer falha para o script com erro.
--
-- Roda no banco local do Docker pelo psql do container financas-teste-db-1, com o usuario postgres,
-- lendo este arquivo pela entrada padrao.

\set ON_ERROR_STOP 1
\set QUIET 1
\o /dev/null

\set titular 'set local role authenticated; set local request.jwt.claims = ''{"sub":"71000000-0000-4000-8000-000000000001","role":"authenticated"}'''
\set membro 'set local role authenticated; set local request.jwt.claims = ''{"sub":"72000000-0000-4000-8000-000000000002","role":"authenticated"}'''
\set outro 'set local role authenticated; set local request.jwt.claims = ''{"sub":"73000000-0000-4000-8000-000000000003","role":"authenticated"}'''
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

create function pg_temp.estoque(p_id uuid)
returns numeric
language sql
as $$ select current_quantity from stock_items where id = p_id $$;

-- As conferencias olham so a familia do teste, porque o banco local pode ter dados de outros testes
create view pg_temp.compras_teste as
  select * from purchases where family_id = 'a1000000-0000-4000-8000-000000000001';
create view pg_temp.itens_teste as
  select pi.* from purchase_items pi join purchases p on p.id = pi.purchase_id
  where p.family_id = 'a1000000-0000-4000-8000-000000000001';
create view pg_temp.notas_teste as
  select * from fiscal_notes where family_id = 'a1000000-0000-4000-8000-000000000001';
create view pg_temp.correcoes_teste as
  select * from purchase_corrections where family_id = 'a1000000-0000-4000-8000-000000000001';

-- ========== Preparo

insert into auth.users (id, email, aud, role) values
  ('71000000-0000-4000-8000-000000000001', 'titular@correcoes.local', 'authenticated', 'authenticated'),
  ('72000000-0000-4000-8000-000000000002', 'membro@correcoes.local', 'authenticated', 'authenticated'),
  ('73000000-0000-4000-8000-000000000003', 'outro@correcoes.local', 'authenticated', 'authenticated');

insert into families (id, name, owner_user_id) values
  ('a1000000-0000-4000-8000-000000000001', 'Familia Correcoes', '71000000-0000-4000-8000-000000000001'),
  ('b1000000-0000-4000-8000-000000000001', 'Familia Outra', '73000000-0000-4000-8000-000000000003');

insert into family_members (family_id, user_id, invited_email, display_name, role, status, joined_at) values
  ('a1000000-0000-4000-8000-000000000001', '72000000-0000-4000-8000-000000000002', 'membro@correcoes.local', 'Membro', 'membro', 'ativo', now());
update family_members set display_name = 'Titular'
  where user_id = '71000000-0000-4000-8000-000000000001';

insert into stock_items (id, family_id, name, unit, min_quantity, ideal_quantity, current_quantity) values
  ('c1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'Arroz', 'un', 0, 10, 1),
  ('c1000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'Carne', 'bandeja', 0, 10, 0),
  ('c1000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000001', 'Sabão', 'un', 0, 10, 0);

insert into people (id, family_id, name) values
  ('d1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'Pessoa');

-- ========== Parte 1, travas e regressao dos fluxos que ja existiam

\echo '== importar a nota como membro continua funcionando'
:membro;
select public.importar_nota_fiscal('a1000000-0000-4000-8000-000000000001',
  '{"access_key":"35261212345678000199650010000000011000000099","model":65,"status":"importada","uf_code":35,"issuer_cnpj":"12345678000199","issuer_name":"Mercado Teste","total_value":100,"payment_method":"Pix"}'::jsonb,
  '[{"name":"ARROZ 5KG","quantity":2,"unit":"UN","unit_price":10,"total_price":20,"product_code":"001"},
    {"name":"ARROZ 5KG","quantity":1,"unit":"UN","unit_price":10,"total_price":10,"product_code":"001"},
    {"name":"CARNE KG","quantity":1.5,"unit":"KG","unit_price":40,"total_price":60,"product_code":"002"},
    {"name":"PAO FRANCES","quantity":6,"unit":"UN","unit_price":1,"total_price":6,"product_code":null}]'::jsonb) as nota_compra \gset
:admin;
select id as arroz1 from purchase_items where purchase_id = :'nota_compra' and quantity = 2 \gset
select id as arroz2 from purchase_items where purchase_id = :'nota_compra' and item_name = 'ARROZ 5KG' and quantity = 1 \gset
select id as carne from purchase_items where purchase_id = :'nota_compra' and product_code = '002' \gset
select id as pao from purchase_items where purchase_id = :'nota_compra' and item_name = 'PAO FRANCES' \gset
select id as nota from fiscal_notes where purchase_id = :'nota_compra' \gset
do $$
begin
  assert (select finalized_at is not null from pg_temp.compras_teste where notes = 'Mercado Teste'), 'a compra da nota termina finalizada';
  assert (select count(*) from pg_temp.itens_teste pi join purchases p on p.id = pi.purchase_id
          where p.notes = 'Mercado Teste' and pi.stock_added is null) = 4, 'nenhum item da nota soma ao importar';
end $$;

\echo '== ligar como membro anota stock_added e soma no estoque'
:membro;
select public.ligar_itens_da_nota(:'nota_compra', jsonb_build_array(
  jsonb_build_object('item_id', :'arroz1', 'action', 'ligar', 'stock_item_id', 'c1000000-0000-4000-8000-000000000001', 'factor', 1, 'description_key', 'ARROZ 5KG'),
  jsonb_build_object('item_id', :'arroz2', 'action', 'ligar', 'stock_item_id', 'c1000000-0000-4000-8000-000000000001', 'factor', 1, 'description_key', 'ARROZ 5KG'),
  jsonb_build_object('item_id', :'carne', 'action', 'ligar', 'stock_item_id', 'c1000000-0000-4000-8000-000000000002', 'factor', 2, 'description_key', 'CARNE KG'),
  jsonb_build_object('item_id', :'pao', 'action', 'ignorar', 'description_key', 'PAO FRANCES'))) as ligados \gset
:admin;
do $$
begin
  assert pg_temp.estoque('c1000000-0000-4000-8000-000000000001') = 4, 'arroz 1 mais 2 mais 1';
  assert pg_temp.estoque('c1000000-0000-4000-8000-000000000002') = 3, 'carne 1,5 vezes 2';
  assert (select stock_added from pg_temp.itens_teste where product_code = '002' and item_name = 'CARNE KG') = 3, 'carne anota 3';
  assert (select stock_added from pg_temp.itens_teste where item_name = 'PAO FRANCES') is null, 'item ignorado nao anota';
end $$;
select :ligados = 3 as ligou_tres \gset
\if :ligou_tres
\else
  \echo 'FALHA ligar devia devolver 3'
  select 1/0;
\endif

\echo '== desfazer como membro tira o que foi anotado'
:membro;
select public.desfazer_vinculo_do_item(:'arroz2', 'ARROZ 5KG');
:admin;
do $$
begin
  assert pg_temp.estoque('c1000000-0000-4000-8000-000000000001') = 3, 'arroz volta para 3';
  assert (select stock_added is null and stock_item_id is null from pg_temp.itens_teste
          where item_name = 'ARROZ 5KG' and quantity = 1 and stock_factor is null), 'item desfeito sem anotacao';
end $$;
:membro;
select public.ligar_itens_da_nota(:'nota_compra', jsonb_build_array(
  jsonb_build_object('item_id', :'arroz2', 'action', 'ligar', 'stock_item_id', 'c1000000-0000-4000-8000-000000000001', 'factor', 1, 'description_key', 'ARROZ 5KG')));

\echo '== membro nao mexe nos itens da compra finalizada pelo PostgREST'
:membro;
select pg_temp.espera_erro(format('update purchase_items set quantity = 9 where id = %L', :'arroz1'), 'P0001', 'Não dá para mudar os itens');
select pg_temp.espera_erro(format('update purchase_items set item_name = %L where id = %L', 'OUTRO', :'arroz1'), 'P0001');
select pg_temp.espera_erro(format('update purchase_items set total_price = 1 where id = %L', :'arroz1'), 'P0001');
select pg_temp.espera_erro(format('delete from purchase_items where id = %L', :'arroz1'), 'P0001');
select pg_temp.espera_erro(format('insert into purchase_items (purchase_id, item_name, quantity) values (%L, %L, 1)', :'nota_compra', 'Novo'), 'P0001');

\echo '== titular tambem nao mexe direto, so pelas funcoes de correcao'
:titular;
select pg_temp.espera_erro(format('update purchase_items set quantity = 9 where id = %L', :'arroz1'), 'P0001');
select pg_temp.espera_erro(format('delete from purchases where id = %L', :'nota_compra'), '42501');

\echo '== nota importada nao sai por delete direto, nem do titular'
:titular;
delete from fiscal_notes where id = :'nota';
:membro;
delete from fiscal_notes where id = :'nota';
:admin;
do $$
begin
  assert (select count(*) from pg_temp.notas_teste where issuer_name = 'Mercado Teste') = 1, 'a nota importada continua';
end $$;

\echo '== carrinho comum, mesmo item em duas linhas, finalizar soma e anota cada linha'
:membro;
insert into purchases (id, family_id, purchase_date, created_by) values
  ('e1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', '2026-12-01', '72000000-0000-4000-8000-000000000002');
insert into purchase_items (id, purchase_id, stock_item_id, item_name, quantity) values
  ('e2000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000003', 'Sabão', 2),
  ('e2000000-0000-4000-8000-000000000002', 'e1000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000003', 'Sabão', 1),
  ('e2000000-0000-4000-8000-000000000003', 'e1000000-0000-4000-8000-000000000001', null, 'Pão avulso', 5),
  ('e2000000-0000-4000-8000-000000000004', 'e1000000-0000-4000-8000-000000000001', null, 'Sai do carrinho', 1);
update purchase_items set quantity = 3 where id = 'e2000000-0000-4000-8000-000000000002';
delete from purchase_items where id = 'e2000000-0000-4000-8000-000000000004';
update purchases set finalized_at = now(), total_value = 50, value_status = 'definido' where id = 'e1000000-0000-4000-8000-000000000001';
:admin;
do $$
begin
  assert pg_temp.estoque('c1000000-0000-4000-8000-000000000003') = 5, 'sabao 2 mais 3';
  assert (select stock_added from purchase_items where id = 'e2000000-0000-4000-8000-000000000002') = 3, 'linha anota 3';
  assert (select stock_added from purchase_items where id = 'e2000000-0000-4000-8000-000000000003') is null, 'item avulso nao anota';
end $$;

\echo '== compra finalizada nao reabre, nao muda de familia, nao troca a data e nao sai por delete'
:membro;
select pg_temp.espera_erro($$update purchases set finalized_at = null where id = 'e1000000-0000-4000-8000-000000000001'$$, 'P0001', 'não pode ser reaberta');
select pg_temp.espera_erro($$update purchases set finalized_at = now() + interval '1 day' where id = 'e1000000-0000-4000-8000-000000000001'$$, 'P0001');
select pg_temp.espera_erro($$update purchases set purchase_date = '2026-11-01' where id = 'e1000000-0000-4000-8000-000000000001'$$, '42501');
select pg_temp.espera_erro($$update purchases set family_id = 'b1000000-0000-4000-8000-000000000001' where id = 'e1000000-0000-4000-8000-000000000001'$$, 'P0001', 'mudar de família');
select pg_temp.espera_erro($$delete from purchases where id = 'e1000000-0000-4000-8000-000000000001'$$, '42501', 'Somente o titular');
select pg_temp.espera_erro($$update purchase_items set quantity = 10 where id = 'e2000000-0000-4000-8000-000000000001'$$, 'P0001');
select pg_temp.espera_erro($$update purchase_items set stock_added = 0 where id = 'e2000000-0000-4000-8000-000000000001'$$, 'P0001');

\echo '== valor, observacao e rateio da compra finalizada continuam editaveis pelo membro'
:membro;
update purchases set total_value = 60, value_status = 'definido' where id = 'e1000000-0000-4000-8000-000000000001';
update purchases set notes = 'Mercado da esquina' where id = 'e1000000-0000-4000-8000-000000000001';
insert into purchase_splits (purchase_id, person_id, amount) values ('e1000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 60);
:admin;
do $$
begin
  assert (select total_value = 60 and rateio_status = 'fechado' from purchases where id = 'e1000000-0000-4000-8000-000000000001'), 'valor e rateio gravados';
  assert (select count(*) from purchase_value_changes where purchase_id = 'e1000000-0000-4000-8000-000000000001') = 2, 'historico do valor registra 50 e 60';
  assert pg_temp.estoque('c1000000-0000-4000-8000-000000000003') = 5, 'editar a compra nao soma de novo';
end $$;

\echo '== cancelar compra aberta continua liberado para o membro'
:membro;
insert into purchases (id, family_id) values ('e1000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001');
insert into purchase_items (purchase_id, stock_item_id, item_name, quantity) values
  ('e1000000-0000-4000-8000-000000000002', 'c1000000-0000-4000-8000-000000000003', 'Sabão', 1);
delete from purchases where id = 'e1000000-0000-4000-8000-000000000002';
:admin;
do $$
begin
  assert not exists (select 1 from purchases where id = 'e1000000-0000-4000-8000-000000000002'), 'compra aberta cancelada';
end $$;

\echo '== nota informada a mao continua saindo pelo membro'
:membro;
insert into fiscal_notes (family_id, purchase_id, status, number, created_by) values
  ('a1000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'so_numero', 123, '72000000-0000-4000-8000-000000000002');
delete from fiscal_notes where purchase_id = 'e1000000-0000-4000-8000-000000000001';
:admin;
do $$
begin
  assert not exists (select 1 from fiscal_notes where purchase_id = 'e1000000-0000-4000-8000-000000000001'), 'nota informada removida';
end $$;

\echo '== outra familia nao poe item no carrinho alheio'
:membro;
insert into purchases (id, family_id) values ('e1000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000001');
:outro;
select pg_temp.espera_erro($$insert into purchase_items (purchase_id, item_name, quantity) values ('e1000000-0000-4000-8000-000000000003', 'Intruso', 1)$$, '42501');

\echo 'Parte 1 OK'

-- ========== Parte 2, correcoes do titular

\echo '== membro comum recebe 42501 em todas as funcoes'
:membro;
select pg_temp.espera_erro(format('select public.corrigir_item_da_compra(%L, %L, null, 3, null, null)', :'nota_compra', :'arroz1'), '42501', 'Somente o titular');
select pg_temp.espera_erro(format('select public.remover_item_da_compra(%L, %L)', :'nota_compra', :'arroz1'), '42501');
select pg_temp.espera_erro($$select public.adicionar_item_na_compra('e1000000-0000-4000-8000-000000000001', null, 'Avulso', 1, null, null)$$, '42501');
select pg_temp.espera_erro(format('select public.excluir_compra(%L)', :'nota_compra'), '42501');
select pg_temp.espera_erro(format('select public.excluir_nota_importada(%L)', :'nota'), '42501');
select pg_temp.espera_erro(format('select public.remover_nota_da_compra(%L)', :'nota'), '42501');
select pg_temp.espera_erro($$select public.corrigir_data_da_compra('e1000000-0000-4000-8000-000000000001', '2026-11-30')$$, '42501');

\echo '== outra familia recebe P0002, sem saber que a compra existe'
:outro;
select pg_temp.espera_erro(format('select public.corrigir_item_da_compra(%L, %L, null, 3, null, null)', :'nota_compra', :'arroz1'), 'P0002', 'Compra não encontrada');
select pg_temp.espera_erro(format('select public.excluir_compra(%L)', :'nota_compra'), 'P0002');
select pg_temp.espera_erro(format('select public.remover_nota_da_compra(%L)', :'nota'), 'P0002', 'Nota não encontrada');
select pg_temp.espera_erro(format('select public.excluir_nota_importada(%L)', :'nota'), 'P0002', 'Nota não encontrada');

\echo '== anon nao executa'
set local role anon;
select pg_temp.espera_erro(format('select public.excluir_compra(%L)', :'nota_compra'), '42501');

\echo '== titular corrige para mais, o estoque sobe a diferenca e o total da linha e recalculado'
:titular;
select public.corrigir_item_da_compra(:'nota_compra', :'arroz1', null, 3, null, null) ->> 'ajuste' as ajuste_arroz \gset
:admin;
do $$
begin
  assert pg_temp.estoque('c1000000-0000-4000-8000-000000000001') = 5, 'arroz 4 mais 1';
  assert (select total_price = 30 and stock_added = 3 and unit_price = 10 from pg_temp.itens_teste
          where item_name = 'ARROZ 5KG' and quantity = 3), 'total 3 vezes 10 e anotacao 3';
end $$;

\echo '== titular corrige para menos com fator, e o piso zero segura o estoque consumido'
:titular;
select public.corrigir_item_da_compra(:'nota_compra', :'carne', null, 0.5, null, null);
:admin;
do $$
begin
  assert pg_temp.estoque('c1000000-0000-4000-8000-000000000002') = 1, 'carne 3 menos 2';
  assert (select stock_added from pg_temp.itens_teste where item_name = 'CARNE KG') = 1, 'carne anota 0,5 vezes 2';
end $$;
update stock_items set current_quantity = 0.2 where id = 'c1000000-0000-4000-8000-000000000002';
:titular;
select public.corrigir_item_da_compra(:'nota_compra', :'carne', null, 0.25, 40, 12) ->> 'ajuste' as ajuste_carne \gset
:admin;
do $$
begin
  assert pg_temp.estoque('c1000000-0000-4000-8000-000000000002') = 0, 'nao fica negativo';
  assert (select total_price = 12 and stock_added = 0.5 from pg_temp.itens_teste where item_name = 'CARNE KG'), 'total informado vale';
  assert exists (select 1 from pg_temp.correcoes_teste where kind = 'item_corrigido'
                 and (stock_change -> 0 ->> 'requested')::numeric = -0.5 and (stock_change -> 0 ->> 'applied')::numeric = -0.2),
    'historico guarda o pedido e o aplicado';
end $$;

\echo '== nome do item da nota nao muda, quantidade zero e recusada, repetir nao registra de novo'
:titular;
select pg_temp.espera_erro(format('select public.corrigir_item_da_compra(%L, %L, %L, 1, null, null)', :'nota_compra', :'arroz1', 'ARROZ TIO JOAO'), 'P0001', 'vem da nota');
select pg_temp.espera_erro(format('select public.corrigir_item_da_compra(%L, %L, null, 0, null, null)', :'nota_compra', :'arroz1'), 'P0001', 'maior que zero');
select pg_temp.espera_erro(format('select public.corrigir_item_da_compra(%L, %L, null, 1, null, null)', :'nota_compra', 'e2000000-0000-4000-8000-000000000001'), 'P0002', 'Item não encontrado');
select public.corrigir_item_da_compra(:'nota_compra', :'arroz1', 'ARROZ 5KG', 3, null, null);
:admin;
do $$
begin
  assert (select count(*) from pg_temp.correcoes_teste where kind = 'item_corrigido') = 3, 'tres correcoes de verdade';
  assert (select bool_and(corrected_by_name = 'Titular') from pg_temp.correcoes_teste), 'nome de quem corrigiu';
end $$;

\echo '== titular nao adiciona item em compra com nota importada'
:titular;
select pg_temp.espera_erro(format('select public.adicionar_item_na_compra(%L, null, %L, 1, null, null)', :'nota_compra', 'Extra'), 'P0001', 'só os itens da nota');

\echo '== compra aberta nao passa pelas correcoes'
:titular;
select pg_temp.espera_erro($$select public.corrigir_data_da_compra('e1000000-0000-4000-8000-000000000003', '2026-11-30')$$, 'P0001', 'ainda está aberta');

\echo '== compra digitada, renomeia, adiciona, remove e corrige a data'
:admin;
select id as grupo_da_outra from stock_groups where family_id = 'b1000000-0000-4000-8000-000000000001' limit 1 \gset
:titular;
select public.corrigir_item_da_compra('e1000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000003', 'Pão francês', 5, 1, null);
select pg_temp.espera_erro(format('select public.adicionar_item_na_compra(%L, null, %L, 1, null, %L)', 'e1000000-0000-4000-8000-000000000001', 'Avulso', :'grupo_da_outra'), 'P0001', 'Grupo inválido');
select pg_temp.espera_erro($$select public.adicionar_item_na_compra('e1000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000099', null, 1, null, null)$$, 'P0001', 'Item do estoque não encontrado');
select public.adicionar_item_na_compra('e1000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000003', null, 2, 4.5, null);
:admin;
do $$
begin
  assert pg_temp.estoque('c1000000-0000-4000-8000-000000000003') = 7, 'sabao 5 mais 2';
  assert (select item_name = 'Pão francês' and unit_price = 1 and total_price is null from purchase_items
          where id = 'e2000000-0000-4000-8000-000000000003'), 'item digitado pode mudar de nome e nao ganha total';
  assert (select stock_added = 2 and item_name = 'Sabão' from purchase_items
          where purchase_id = 'e1000000-0000-4000-8000-000000000001' and unit_price = 4.5), 'item novo anota 2 com o nome do estoque';
end $$;
:titular;
select public.remover_item_da_compra('e1000000-0000-4000-8000-000000000001', 'e2000000-0000-4000-8000-000000000001');
select public.corrigir_data_da_compra('e1000000-0000-4000-8000-000000000001', '2026-11-30');
:admin;
do $$
begin
  assert pg_temp.estoque('c1000000-0000-4000-8000-000000000003') = 5, 'remover tira os 2 da linha';
  assert (select purchase_date = '2026-11-30' from purchases where id = 'e1000000-0000-4000-8000-000000000001'), 'data corrigida';
  assert (select kind from purchase_corrections where purchase_id = 'e1000000-0000-4000-8000-000000000001'
          order by corrected_at desc, kind limit 1) is not null, 'correcoes registradas';
  assert (select count(*) from purchase_corrections where purchase_id = 'e1000000-0000-4000-8000-000000000001') = 4,
    'renomear, adicionar, remover e data';
end $$;

\echo '== excluir compra com o mesmo item em duas linhas desconta a soma e apaga rateio e historico'
update stock_items set current_quantity = 6 where id = 'c1000000-0000-4000-8000-000000000003';
:titular;
select public.excluir_compra('e1000000-0000-4000-8000-000000000001');
:admin;
do $$
begin
  assert pg_temp.estoque('c1000000-0000-4000-8000-000000000003') = 1, 'sabao 6 menos 3 menos 2';
  assert not exists (select 1 from purchases where id = 'e1000000-0000-4000-8000-000000000001'), 'compra apagada';
  assert not exists (select 1 from purchase_splits where purchase_id = 'e1000000-0000-4000-8000-000000000001'), 'rateio apagado';
  assert not exists (select 1 from purchase_value_changes where purchase_id = 'e1000000-0000-4000-8000-000000000001'), 'historico do valor apagado';
  assert (select count(*) from pg_temp.correcoes_teste where kind = 'compra_excluida' and purchase_id is null
          and before ->> 'purchase_date' = '2026-11-30' and jsonb_array_length(before -> 'items') = 3
          and jsonb_array_length(stock_change) = 1) = 1, 'retrato da compra excluida';
end $$;

\echo '== tirar a nota mantem data, valor e rateio, e limpa pagamento, loja e itens'
:membro;
update purchases set total_value = 90 where id = :'nota_compra';
insert into purchase_splits (purchase_id, person_id, amount) values (:'nota_compra', 'd1000000-0000-4000-8000-000000000001', 40);
:admin;
select purchase_date as data_da_nota from purchases where id = :'nota_compra' \gset
:titular;
select public.remover_nota_da_compra(:'nota') = :'nota_compra'::uuid as devolveu_a_compra \gset
:admin;
select :'devolveu_a_compra' = 't' as ok_devolveu \gset
\if :ok_devolveu
\else
  \echo 'FALHA remover_nota_da_compra devia devolver a compra'
  select 1/0;
\endif
do $$
begin
  assert pg_temp.estoque('c1000000-0000-4000-8000-000000000001') = 1, 'arroz 5 menos 3 menos 1';
  assert pg_temp.estoque('c1000000-0000-4000-8000-000000000002') = 0, 'carne continua no piso';
  assert (select total_value = 90 and value_status = 'definido' and payment_method is null and notes is null
          and rateio_status = 'pendente' from pg_temp.compras_teste p
          where exists (select 1 from pg_temp.correcoes_teste c where c.purchase_id = p.id and c.kind = 'nota_removida')),
    'valor e rateio ficam, pagamento e loja saem';
  assert (select count(*) from purchase_splits s join pg_temp.correcoes_teste c on c.purchase_id = s.purchase_id
          where c.kind = 'nota_removida') = 1, 'rateio continua';
  assert not exists (select 1 from pg_temp.notas_teste where issuer_name = 'Mercado Teste'), 'nota apagada';
  assert not exists (select 1 from pg_temp.itens_teste pi join pg_temp.correcoes_teste c on c.purchase_id = pi.purchase_id
                     where c.kind = 'nota_removida'), 'itens da nota apagados';
  assert (select count(*) from product_links where family_id = 'a1000000-0000-4000-8000-000000000001') = 3,
    'vinculos aprendidos ficam';
  assert (select before ->> 'issuer_name' = 'Mercado Teste' and before ->> 'payment_method' = 'Pix'
          and jsonb_array_length(before -> 'items') = 4 from pg_temp.correcoes_teste where kind = 'nota_removida'),
    'retrato da nota';
end $$;
select count(*) = 1 as data_mantida from purchases where id = :'nota_compra' and purchase_date = :'data_da_nota' \gset
\if :data_mantida
\else
  \echo 'FALHA a data devia ficar'
  select 1/0;
\endif
:titular;
select pg_temp.espera_erro(format('select public.remover_nota_da_compra(%L)', :'nota'), 'P0002', 'Nota não encontrada');

\echo '== excluir nota importada so pelo titular, levando a compra e desfazendo o estoque'
:membro;
select public.importar_nota_fiscal('a1000000-0000-4000-8000-000000000001',
  '{"access_key":"35261212345678000199650010000000011000000088","model":65,"status":"importada","uf_code":35,"issuer_cnpj":"12345678000199","issuer_name":"Mercado Dois","total_value":10}'::jsonb,
  '[{"name":"ARROZ 5KG","quantity":4,"unit":"UN","unit_price":2.5,"total_price":10,"product_code":"001"}]'::jsonb) as compra2 \gset
:admin;
select id as nota2 from fiscal_notes where purchase_id = :'compra2' \gset
select id as item2 from purchase_items where purchase_id = :'compra2' \gset
:membro;
select public.ligar_itens_da_nota(:'compra2', jsonb_build_array(
  jsonb_build_object('item_id', :'item2', 'action', 'ligar', 'stock_item_id', 'c1000000-0000-4000-8000-000000000001', 'factor', 1, 'description_key', 'ARROZ 5KG')));
select pg_temp.espera_erro(format('select public.excluir_nota_importada(%L)', :'nota2'), '42501');
:titular;
select public.excluir_nota_importada(:'nota2');
:admin;
do $$
begin
  assert pg_temp.estoque('c1000000-0000-4000-8000-000000000001') = 1, 'arroz 1 mais 4 menos 4';
  assert not exists (select 1 from pg_temp.notas_teste where issuer_name = 'Mercado Dois'), 'nota apagada';
  assert (select count(*) from pg_temp.correcoes_teste where kind = 'compra_excluida'
          and before ->> 'access_key' = '35261212345678000199650010000000011000000088') = 1, 'exclusao registrada com a chave';
end $$;

\echo '== historico nao aceita escrita pela API'
:titular;
select pg_temp.espera_erro($$insert into purchase_corrections (family_id, kind) values ('a1000000-0000-4000-8000-000000000001', 'data_corrigida')$$, '42501');
:membro;
select count(*) > 0 as membro_le_historico from purchase_corrections \gset
\if :membro_le_historico
\else
  \echo 'FALHA o membro devia ler o historico'
  select 1/0;
\endif
:outro;
select count(*) = 0 as outro_nao_le from purchase_corrections \gset
\if :outro_nao_le
\else
  \echo 'FALHA outra familia nao pode ler o historico'
  select 1/0;
\endif

\echo 'Parte 2 OK'

-- ========== Parte 3, achados da revisao

\echo '== nota ja tirada nao e excluida depois, nem reconferida na compra errada'
:titular;
select pg_temp.espera_erro(format('select public.excluir_nota_importada(%L)', :'nota'), 'P0002', 'Nota não encontrada');
:admin;
do $$
begin
  assert (select prosrc ~ 'travar_compra_do_titular' and prosrc ~ 'Relida depois da trava'
          from pg_proc where proname = 'excluir_nota_importada'), 'excluir_nota_importada reconfere a nota depois da trava';
end $$;

\echo '== finalizar nao escreve nos itens, a anotacao vem do proprio item com a compra aberta'
do $$
begin
  assert (select position('purchase_items set' in prosrc) = 0 and position('update purchase_items' in prosrc) = 0
          from pg_proc where proname = 'apply_purchase_stock_increment'), 'finalizacao sem escrita nos itens';
end $$;
insert into stock_items (id, family_id, name, unit, min_quantity, ideal_quantity, current_quantity) values
  ('c2000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'Arroz da outra casa', 'un', 0, 10, 0);
:membro;
insert into purchases (id, family_id) values ('e3000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001');
insert into purchase_items (id, purchase_id, stock_item_id, item_name, quantity) values
  ('e4000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000003', 'Sabão', 2),
  ('e4000000-0000-4000-8000-000000000002', 'e3000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000003', 'Sabão', 1),
  ('e4000000-0000-4000-8000-000000000003', 'e3000000-0000-4000-8000-000000000001', 'c2000000-0000-4000-8000-000000000001', 'Arroz alheio', 4);
update purchase_items set quantity = 4 where id = 'e4000000-0000-4000-8000-000000000001';
update purchase_items set stock_item_id = null where id = 'e4000000-0000-4000-8000-000000000002';
:admin;
do $$
begin
  assert (select stock_added from purchase_items where id = 'e4000000-0000-4000-8000-000000000001') = 4, 'carrinho anota a quantidade nova';
  assert (select stock_added from purchase_items where id = 'e4000000-0000-4000-8000-000000000002') is null, 'item desligado perde a anotacao';
end $$;
update stock_items set current_quantity = 1 where id = 'c1000000-0000-4000-8000-000000000003';
:membro;
update purchases set finalized_at = '2000-01-01' where id = 'e3000000-0000-4000-8000-000000000001';
:admin;
do $$
begin
  assert pg_temp.estoque('c1000000-0000-4000-8000-000000000003') = 5, 'sabao 1 mais 4';
  assert pg_temp.estoque('c2000000-0000-4000-8000-000000000001') = 0, 'estoque de outra familia nao soma';
  assert (select stock_added from purchase_items where id = 'e4000000-0000-4000-8000-000000000001') = 4, 'finalizar mantem a anotacao';
  assert (select finalized_at = now() from purchases where id = 'e3000000-0000-4000-8000-000000000001'), 'finalized_at vem do relogio do banco';
end $$;

\echo '== adicionar com o mesmo id e idempotente, inclusive depois de remover'
:titular;
select public.adicionar_item_na_compra('e3000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000003', null, 2, 3, null, 'e4000000-0000-4000-8000-000000000009');
select public.adicionar_item_na_compra('e3000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000003', null, 2, 3, null, 'e4000000-0000-4000-8000-000000000009') -> 'item' ->> 'id' = 'e4000000-0000-4000-8000-000000000009' as devolveu_o_mesmo \gset
\if :devolveu_o_mesmo
\else
  \echo 'FALHA a segunda tentativa devia devolver o mesmo item'
  select 1/0;
\endif
:admin;
do $$
begin
  assert pg_temp.estoque('c1000000-0000-4000-8000-000000000003') = 7, 'soma uma vez so';
  assert (select count(*) from purchase_items where purchase_id = 'e3000000-0000-4000-8000-000000000001') = 4, 'um item a mais';
  assert (select count(*) from pg_temp.correcoes_teste where item_id = 'e4000000-0000-4000-8000-000000000009') = 1, 'um registro';
end $$;
:titular;
select public.remover_item_da_compra('e3000000-0000-4000-8000-000000000001', 'e4000000-0000-4000-8000-000000000009');
select public.adicionar_item_na_compra('e3000000-0000-4000-8000-000000000001', 'c1000000-0000-4000-8000-000000000003', null, 2, 3, null, 'e4000000-0000-4000-8000-000000000009');
select pg_temp.espera_erro($$select public.adicionar_item_na_compra('e3000000-0000-4000-8000-000000000001', null, 'Outro', 1, null, null, 'e4000000-0000-4000-8000-000000000001')$$, 'P0001', 'já existe');
:admin;
do $$
begin
  assert pg_temp.estoque('c1000000-0000-4000-8000-000000000003') = 5, 'remover tirou os 2 e a repeticao nao somou de novo';
  assert not exists (select 1 from purchase_items where id = 'e4000000-0000-4000-8000-000000000009'), 'item removido nao volta';
end $$;

\echo '== nota importada nao entra em compra digitada ja finalizada'
:membro;
select pg_temp.espera_erro($$insert into fiscal_notes (family_id, purchase_id, access_key, model, status, uf_code, created_by) values ('a1000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000001', '35261212345678000199650010000000011000000555', 65, 'importada', 35, '72000000-0000-4000-8000-000000000002')$$, '42501');
insert into fiscal_notes (family_id, purchase_id, status, number, created_by) values
  ('a1000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000001', 'so_numero', 77, '72000000-0000-4000-8000-000000000002');
insert into purchases (id, family_id) values ('e3000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001');
insert into fiscal_notes (family_id, purchase_id, access_key, model, status, uf_code, created_by) values
  ('a1000000-0000-4000-8000-000000000001', 'e3000000-0000-4000-8000-000000000002', '35261212345678000199650010000000011000000666', 65, 'importada', 35, '72000000-0000-4000-8000-000000000002');

\echo 'Parte 3 OK'

rollback;
