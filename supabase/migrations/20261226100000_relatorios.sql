-- Relatorios de custo total, de manutencao de veiculos e de combustivel.
--
-- A soma e feita aqui e nao na API porque o PostgREST corta listas grandes, e um total calculado
-- sobre uma lista cortada sairia errado sem ninguem perceber. Cada funcao devolve um unico json com o
-- relatorio inteiro, que nao passa por esse corte.
--
-- Todas sao security invoker, entao o RLS decide o que entra. Com o combustivel ou as manutencoes no
-- modo individual, cada pessoa soma so o que pode ver, e a resposta avisa isso.
--
-- Os valores sao arredondados nos centavos linha a linha, antes de somar, para o total sempre bater
-- com a soma das linhas mostradas.

-- O teto protege o banco de um periodo de seculos, que geraria uma linha por mes na evolucao
create or replace function private.conferir_periodo(p_de date, p_ate date)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_de is null or p_ate is null or p_de > p_ate then
    raise exception 'Período inválido, a data inicial precisa vir antes da final';
  end if;
  if p_ate >= p_de + interval '5 years' then
    raise exception 'O período do relatório pode ter até 5 anos';
  end if;
end;
$$;

revoke execute on function private.conferir_periodo(date, date) from public, anon;
grant execute on function private.conferir_periodo(date, date) to authenticated;

-- ========== Custo total

-- Entram as compras finalizadas, pelo valor inteiro, porque o rateio so divide entre as pessoas o que
-- a familia ja gastou. A compra finalizada sem valor informado fica fora da soma e e contada a parte,
-- e o carrinho ainda aberto nao e gasto.
create or replace function public.relatorio_custo_total(p_family_id uuid, p_de date, p_ate date)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  v_relatorio jsonb;
begin
  perform private.conferir_periodo(p_de, p_ate);

  with compras as (
    select
      p.purchase_date as data,
      case when p.value_status = 'definido' then round(p.total_value, 2) end as valor,
      coalesce(
        nullif(trim(fn.issuer_name), ''),
        nullif(trim(p.notes), ''),
        case when p.type = 'avulsa' then 'Compra avulsa' else 'Reposição do estoque' end
      ) as descricao,
      p.created_at
    from purchases p
    left join fiscal_notes fn on fn.purchase_id = p.id
    where p.family_id = p_family_id
      and p.finalized_at is not null
      and p.purchase_date between p_de and p_ate
  ),
  lancamentos as (
    select data, 'compras' as categoria, descricao, valor, created_at
    from compras
    where valor is not null
    union all
    select
      f.fill_date,
      'combustivel',
      concat_ws(', ', case f.fuel_type when 'alcool' then 'Álcool' else 'Gasolina' end, nullif(trim(f.station_name), '')),
      round(f.value, 2),
      f.created_at
    from fuel_fills f
    where f.family_id = p_family_id
      and f.fill_date between p_de and p_ate
    union all
    select
      m.maintenance_date,
      'manutencao',
      concat_ws(', ', v.brand || ' ' || v.model, (
        select string_agg(s.name, ', ' order by ms.position)
        from vehicle_maintenance_services ms
        join maintenance_services s on s.id = ms.service_id
        where ms.maintenance_id = m.id
      )),
      round(m.value, 2),
      m.created_at
    from vehicle_maintenances m
    join vehicles v on v.id = m.vehicle_id
    where m.family_id = p_family_id
      and m.maintenance_date between p_de and p_ate
  ),
  -- Categoria e mes sem lancamento aparecem zerados, para a pessoa ver que nao houve gasto
  por_categoria as (
    select c.categoria, c.ordem, count(l.data) as quantidade, coalesce(sum(l.valor), 0) as valor
    from (values ('compras', 1), ('combustivel', 2), ('manutencao', 3)) as c(categoria, ordem)
    left join lancamentos l on l.categoria = c.categoria
    group by c.categoria, c.ordem
  ),
  por_mes as (
    select
      to_char(serie.mes, 'YYYY-MM') as mes,
      coalesce(sum(l.valor) filter (where l.categoria = 'compras'), 0) as compras,
      coalesce(sum(l.valor) filter (where l.categoria = 'combustivel'), 0) as combustivel,
      coalesce(sum(l.valor) filter (where l.categoria = 'manutencao'), 0) as manutencao,
      coalesce(sum(l.valor), 0) as total
    from generate_series(date_trunc('month', p_de::timestamp), p_ate::timestamp, interval '1 month') as serie(mes)
    left join lancamentos l on date_trunc('month', l.data::timestamp) = serie.mes
    group by serie.mes
  )
  select jsonb_build_object(
    'total', (select sum(valor) from por_categoria),
    'categorias', (
      select jsonb_agg(jsonb_build_object('categoria', categoria, 'quantidade', quantidade, 'valor', valor) order by ordem)
      from por_categoria
    ),
    'meses', (select jsonb_agg(to_jsonb(m) order by m.mes) from por_mes m),
    'lancamentos', (
      select coalesce(jsonb_agg(
        jsonb_build_object('data', data, 'categoria', categoria, 'descricao', descricao, 'valor', valor)
        order by data, created_at
      ), '[]'::jsonb)
      from lancamentos
    ),
    'comprasSemValor', (select count(*) from compras where valor is null),
    'combustivelIndividual', not private.abastecimentos_compartilhados(p_family_id),
    'manutencaoIndividual', not private.manutencoes_compartilhadas(p_family_id)
  )
  into v_relatorio;

  return v_relatorio;
end;
$$;

revoke execute on function public.relatorio_custo_total(uuid, date, date) from public, anon;
grant execute on function public.relatorio_custo_total(uuid, date, date) to authenticated;

-- ========== Manutencao de veiculos

-- O valor e um so por manutencao, mesmo com varios servicos ou itens de nota, entao eles vao dentro de
-- cada linha e nunca num join que repetiria o valor. Os itens da nota sao informativos e nao somam
create or replace function public.relatorio_manutencao(
  p_family_id uuid,
  p_de date,
  p_ate date,
  p_vehicle_id uuid default null
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  v_veiculo jsonb;
  v_relatorio jsonb;
begin
  perform private.conferir_periodo(p_de, p_ate);

  -- Um relatorio zerado faria parecer que o veiculo que a pessoa nao ve existe e nao teve gasto
  if p_vehicle_id is not null then
    select jsonb_build_object('id', id, 'nome', concat_ws(' ', brand, model, model_year), 'cor', color)
      into v_veiculo
    from vehicles
    where id = p_vehicle_id and family_id = p_family_id;
    if v_veiculo is null then
      raise exception using errcode = 'P0002', message = 'Veículo não encontrado';
    end if;
  end if;

  with manutencoes as (
    select
      m.id,
      m.maintenance_date as data,
      m.vehicle_id,
      concat_ws(' ', v.brand, v.model, v.model_year) as veiculo,
      v.color as cor,
      round(m.value, 2) as valor,
      m.created_at,
      fn.id as note_id,
      fn.number as note_number,
      fn.issuer_name
    from vehicle_maintenances m
    join vehicles v on v.id = m.vehicle_id
    left join fiscal_notes fn on fn.maintenance_id = m.id
    where m.family_id = p_family_id
      and m.maintenance_date between p_de and p_ate
      and (p_vehicle_id is null or m.vehicle_id = p_vehicle_id)
  ),
  por_veiculo as (
    select vehicle_id, veiculo, cor, count(*) as quantidade, sum(valor) as valor
    from manutencoes
    group by vehicle_id, veiculo, cor
  )
  select jsonb_build_object(
    'total', (select coalesce(sum(valor), 0) from manutencoes),
    'quantidade', (select count(*) from manutencoes),
    'veiculo', v_veiculo,
    'veiculos', (
      select coalesce(jsonb_agg(
        jsonb_build_object('id', vehicle_id, 'nome', veiculo, 'cor', cor, 'quantidade', quantidade, 'valor', valor)
        order by valor desc, veiculo, vehicle_id
      ), '[]'::jsonb)
      from por_veiculo
    ),
    'manutencoes', (
      select coalesce(jsonb_agg(
        jsonb_build_object(
          'id', m.id,
          'data', m.data,
          'veiculo', m.veiculo,
          'servicos', (
            select coalesce(jsonb_agg(s.name order by ms.position), '[]'::jsonb)
            from vehicle_maintenance_services ms
            join maintenance_services s on s.id = ms.service_id
            where ms.maintenance_id = m.id
          ),
          'nota', case when m.note_id is not null then
            jsonb_build_object('numero', m.note_number, 'emitente', m.issuer_name)
          end,
          'valor', m.valor
        )
        order by m.data, m.created_at
      ), '[]'::jsonb)
      from manutencoes m
    ),
    'itens', (
      select coalesce(jsonb_agg(
        jsonb_build_object(
          'manutencaoId', m.id,
          'data', m.data,
          'veiculo', m.veiculo,
          'nome', i.item_name,
          'quantidade', i.quantity,
          'unidade', i.unit,
          'valorUnitario', i.unit_price,
          'valorTotal', i.total_price
        )
        order by m.data, m.created_at, i.position
      ), '[]'::jsonb)
      from manutencoes m
      join fiscal_note_items i on i.note_id = m.note_id
    ),
    'individual', not private.manutencoes_compartilhadas(p_family_id)
  )
  into v_relatorio;

  return v_relatorio;
end;
$$;

revoke execute on function public.relatorio_manutencao(uuid, date, date, uuid) from public, anon;
grant execute on function public.relatorio_manutencao(uuid, date, date, uuid) to authenticated;

-- ========== Combustivel

create or replace function public.relatorio_combustivel(p_family_id uuid, p_de date, p_ate date)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  v_relatorio jsonb;
begin
  perform private.conferir_periodo(p_de, p_ate);

  with abastecimentos as (
    select
      f.fill_date as data,
      f.fuel_type as tipo,
      nullif(trim(f.station_name), '') as posto,
      -- Subconsulta e nao join, porque nada no banco impede dois registros de membro da mesma pessoa,
      -- e o join contaria o abastecimento duas vezes
      (
        select coalesce(fm.display_name, fm.invited_email)
        from family_members fm
        where fm.family_id = f.family_id and fm.user_id = f.created_by
        limit 1
      ) as autor,
      round(f.value, 2) as valor,
      f.created_at
    from fuel_fills f
    where f.family_id = p_family_id
      and f.fill_date between p_de and p_ate
  ),
  por_tipo as (
    select tipo, count(*) as quantidade, sum(valor) as valor
    from abastecimentos
    group by tipo
  )
  select jsonb_build_object(
    'total', (select coalesce(sum(valor), 0) from abastecimentos),
    'quantidade', (select count(*) from abastecimentos),
    'tipos', (
      select coalesce(jsonb_agg(
        jsonb_build_object('tipo', tipo, 'quantidade', quantidade, 'valor', valor) order by valor desc, tipo
      ), '[]'::jsonb)
      from por_tipo
    ),
    'abastecimentos', (
      select coalesce(jsonb_agg(
        jsonb_build_object('data', data, 'tipo', tipo, 'posto', posto, 'autor', autor, 'valor', valor)
        order by data, created_at
      ), '[]'::jsonb)
      from abastecimentos
    ),
    'individual', not private.abastecimentos_compartilhados(p_family_id)
  )
  into v_relatorio;

  return v_relatorio;
end;
$$;

revoke execute on function public.relatorio_combustivel(uuid, date, date) from public, anon;
grant execute on function public.relatorio_combustivel(uuid, date, date) to authenticated;
