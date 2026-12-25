-- Inflacao da sua casa, o quanto a cesta que a familia compra de verdade ficou mais cara.
--
-- O indice oficial mede uma cesta media. Aqui a cesta e a da propria familia, montada com os itens
-- das notas ligados ao estoque, porque so eles tem o fator que converte o preco da nota no preco
-- por unidade da despensa. Sem essa conversao o mesmo produto em embalagens diferentes pareceria
-- subir ou cair de preco.
--
-- A comparacao e feita por item do estoque, entre duas janelas de tempo, e a API soma o resultado
-- com as quantidades compradas na janela recente. Esta funcao so entrega os precos por item.

-- Compara o preco medio de cada item do estoque na janela recente com o de p_meses atras.
--
-- A janela recente termina na ultima compra ligada, e nao no dia de hoje, porque a familia que
-- passou um mes sem importar nota ficaria sem comparacao nenhuma. Ela cobre o mes ate essa compra.
-- A janela antiga tem dois meses, centrada em p_meses antes, porque ninguem compra arroz todo mes
-- no mesmo dia, e uma janela de um mes so deixaria muitos itens de fora.
--
-- O preco e o total pago dividido pela quantidade que entrou no estoque, entao duas compras do mesmo
-- item na janela pesam pelo quanto se levou em cada uma.
--
-- Security invoker, entao o RLS de compras e notas limita a leitura a familia de quem pede.
create or replace function public.household_inflation(p_family_id uuid, p_meses integer)
returns table (
  stock_item_id uuid,
  name text,
  unit text,
  preco_antes numeric,
  preco_agora numeric,
  quantidade_agora numeric,
  loja_antes text,
  loja_agora text,
  data_antes date,
  data_agora date
)
language sql
stable
security invoker
set search_path = public
as $$
  with compras as (
    select
      pi.stock_item_id as item_id,
      p.purchase_date as dia,
      fn.issuer_name as loja,
      coalesce(pi.total_price, pi.unit_price * pi.quantity) as valor,
      pi.quantity * pi.stock_factor as quantidade
    from purchase_items pi
    join purchases p on p.id = pi.purchase_id
    left join fiscal_notes fn on fn.purchase_id = p.id
    where p.family_id = p_family_id
      and p.finalized_at is not null
      and pi.stock_item_id is not null
      and pi.stock_factor is not null
      and pi.quantity > 0
      and coalesce(pi.total_price, pi.unit_price * pi.quantity) > 0
  ),
  ancora as (
    select max(dia) as dia from compras
  ),
  nas_janelas as (
    select
      c.*,
      case
        when c.dia > (a.dia - interval '1 month')::date then 'agora'
        when c.dia between (a.dia - make_interval(months => p_meses + 1))::date
                       and (a.dia - make_interval(months => p_meses - 1))::date then 'antes'
      end as janela
    from compras c
    cross join ancora a
    where p_meses in (3, 6, 12)
  ),
  por_item as (
    select
      item_id,
      janela,
      sum(valor) / sum(quantidade) as preco,
      sum(quantidade) as quantidade,
      (array_agg(loja order by dia desc))[1] as loja,
      max(dia) as dia
    from nas_janelas
    where janela is not null
    group by item_id, janela
  )
  select
    si.id,
    si.name,
    si.unit,
    antes.preco,
    agora.preco,
    agora.quantidade,
    antes.loja,
    agora.loja,
    antes.dia,
    agora.dia
  from por_item agora
  join por_item antes on antes.item_id = agora.item_id and antes.janela = 'antes'
  join stock_items si on si.id = agora.item_id
  where agora.janela = 'agora'
  order by si.name;
$$;

revoke execute on function public.household_inflation(uuid, integer) from public, anon;
grant execute on function public.household_inflation(uuid, integer) to authenticated;
