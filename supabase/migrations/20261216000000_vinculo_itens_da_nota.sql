-- Liga os itens da nota fiscal aos itens do estoque.
--
-- A nota lida pelo QR Code traz cada produto com a descricao e o codigo que o mercado cadastrou,
-- e ate aqui esses itens entravam na compra sem relacao com a despensa. Agora cada item pode ser
-- ligado a um item do estoque, que sobe com a quantidade comprada, e o vinculo fica guardado para
-- a proxima nota da mesma loja entrar ligada sem perguntar.
--
-- O mesmo vinculo da identidade ao produto ao longo do tempo, e e dele que sai o comparativo de
-- precos da familia.

-- ========== Vinculos aprendidos

create table product_links (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references families(id) on delete cascade,
  -- O codigo do produto e interno de cada loja, entao so vale junto do CNPJ de quem emitiu a nota
  issuer_cnpj text check (issuer_cnpj is null or issuer_cnpj ~ '^[0-9]{14}$'),
  product_code text check (product_code is null or length(product_code) between 1 and 60),
  -- Descricao normalizada pela API (caixa alta, sem acento, espacos simples). Reserva para loja sem
  -- codigo e para reconhecer o produto em outra loja
  description_key text not null check (length(description_key) between 1 and 200),
  stock_item_id uuid references stock_items(id) on delete cascade,
  -- Quanto 1 unidade da nota vale no estoque. Pacote vendido por unidade vale 1; carne vendida em
  -- kg contada em bandejas na despensa vale outra coisa
  factor numeric not null default 1 check (factor > 0 and factor <= 10000),
  -- Produto que a familia nao controla no estoque, como o pao do dia. Nao pergunta de novo
  ignored boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ignored or stock_item_id is not null),
  check ((issuer_cnpj is null) = (product_code is null))
);

-- Um vinculo por produto de cada loja, e um por descricao quando a loja nao informa codigo
create unique index product_links_por_codigo on product_links(family_id, issuer_cnpj, product_code)
  where product_code is not null;
create unique index product_links_por_descricao on product_links(family_id, description_key)
  where product_code is null;
create index idx_product_links_descricao on product_links(family_id, description_key);
create index idx_product_links_stock_item_id on product_links(stock_item_id);

create trigger product_links_set_updated_at
before update on product_links
for each row execute function public.set_updated_at();

alter table product_links enable row level security;

create policy "members can manage product_links" on product_links
  for all using (private.is_family_member(family_id)) with check (private.is_family_member(family_id));

-- ========== Itens da compra

-- stock_factor so existe nos itens ligados a partir da nota, e e o que permite desfazer a entrada
-- no estoque ao excluir a nota e calcular o preco por unidade da despensa. stock_ignored marca o
-- item que a pessoa decidiu nao controlar, para a nota nao ficar pendente de conferencia
alter table purchase_items
  add column stock_factor numeric check (stock_factor is null or stock_factor > 0),
  add column stock_ignored boolean not null default false;

-- ========== Ligar itens

-- Grava a conferencia de uma nota inteira de uma vez. Cada elemento de p_links traz
--   item_id          item da compra
--   action           ligar, criar ou ignorar
--   stock_item_id    item do estoque, quando ligar
--   new_item         nome, unidade e grupo do item novo, quando criar
--   factor           quanto 1 unidade da nota vale no estoque
--   description_key  descricao normalizada pela API, para lembrar o vinculo
--
-- Security invoker, entao o RLS de cada tabela vale como numa escrita comum. Item ja ligado ou
-- ignorado e pulado, o que deixa a funcao segura para repetir e impede somar o estoque duas vezes.
create or replace function public.ligar_itens_da_nota(p_purchase_id uuid, p_links jsonb)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_family_id uuid;
  v_cnpj text;
  v_link jsonb;
  v_item purchase_items%rowtype;
  v_action text;
  v_factor numeric;
  v_key text;
  v_stock_item_id uuid;
  v_quantidade numeric;
  v_nome text;
  v_group_id uuid;
  v_unidade text;
  v_unidade_existente text;
  v_ligados integer := 0;
begin
  if jsonb_typeof(p_links) is distinct from 'array' then
    raise exception 'Vínculos em formato inválido';
  end if;

  select p.family_id, fn.issuer_cnpj into v_family_id, v_cnpj
  from purchases p
  join fiscal_notes fn on fn.purchase_id = p.id and fn.status = 'importada'
  where p.id = p_purchase_id;
  if v_family_id is null then
    raise exception 'Nota não encontrada';
  end if;

  -- Trava os itens para duas pessoas conferindo a mesma nota nao somarem o estoque duas vezes. Trava
  -- todos de uma vez e na ordem do id, porque travar um a um na ordem do p_links deixaria duas
  -- conferencias simultaneas, com ordens diferentes, esperando uma pela outra
  perform 1 from purchase_items where purchase_id = p_purchase_id order by id for update;

  for v_link in select * from jsonb_array_elements(p_links) loop
    v_action := v_link ->> 'action';
    v_factor := coalesce((v_link ->> 'factor')::numeric, 1);
    v_key := nullif(left(trim(v_link ->> 'description_key'), 200), '');
    if v_action not in ('ligar', 'criar', 'ignorar') or v_factor <= 0 or v_key is null then
      raise exception 'Vínculo inválido';
    end if;

    -- Lida depois da trava, entao enxerga o que outra conferencia da mesma nota acabou de gravar
    select * into v_item from purchase_items
    where id = (v_link ->> 'item_id')::uuid and purchase_id = p_purchase_id;
    if not found then
      raise exception 'Item não pertence a esta nota';
    end if;
    if v_item.stock_item_id is not null or v_item.stock_ignored then
      continue;
    end if;

    if v_action = 'ignorar' then
      update purchase_items set stock_ignored = true where id = v_item.id;
      v_stock_item_id := null;
    else
      v_quantidade := round(v_item.quantity * v_factor, 3);

      if v_action = 'criar' then
        v_nome := left(coalesce(nullif(trim(v_link -> 'new_item' ->> 'name'), ''), v_item.item_name), 120);
        v_unidade := coalesce(nullif(trim(v_link -> 'new_item' ->> 'unit'), ''), 'un');
        v_group_id := (v_link -> 'new_item' ->> 'group_id')::uuid;
        if v_group_id is not null
          and not exists (select 1 from stock_groups where id = v_group_id and family_id = v_family_id) then
          raise exception 'Grupo inválido para esta família';
        end if;

        -- Quem nao achou o item na lista e pediu para criar costuma ter digitado o nome de um que ja
        -- existe. Ligar a ele evita dois itens iguais na despensa, cada um com metade do estoque
        select id, unit into v_stock_item_id, v_unidade_existente from stock_items
        where family_id = v_family_id and lower(trim(name)) = lower(v_nome)
        order by created_at
        limit 1;

        -- O fator foi pensado para a unidade pedida. Somar com ele num item contado em outra unidade
        -- poria no estoque uma quantidade sem sentido, entao a pessoa escolhe o item e o fator de novo
        if v_stock_item_id is not null and lower(trim(v_unidade_existente)) <> lower(v_unidade) then
          raise exception 'Já existe um item com esse nome em %, escolha ele na lista', v_unidade_existente;
        end if;

        if v_stock_item_id is null then
          -- Nasce com o que acabou de ser comprado como ideal e com minimo 0, entao so entra na
          -- lista de compras quando zerar, ate a pessoa definir quando quer repor
          insert into stock_items (family_id, name, unit, min_quantity, ideal_quantity, current_quantity, group_id)
          values (
            v_family_id,
            v_nome,
            v_unidade,
            0,
            v_quantidade,
            0,
            v_group_id
          )
          returning id into v_stock_item_id;
        end if;
      else
        select id into v_stock_item_id from stock_items
        where id = (v_link ->> 'stock_item_id')::uuid and family_id = v_family_id;
        if v_stock_item_id is null then
          raise exception 'Item do estoque não encontrado';
        end if;
      end if;

      update purchase_items set stock_item_id = v_stock_item_id, stock_factor = v_factor where id = v_item.id;
      update stock_items set current_quantity = current_quantity + v_quantidade where id = v_stock_item_id;
      v_ligados := v_ligados + 1;
    end if;

    -- Lembra o vinculo pela loja e pelo codigo quando a nota traz os dois, senao pela descricao
    if v_cnpj is not null and v_item.product_code is not null then
      insert into product_links (family_id, issuer_cnpj, product_code, description_key, stock_item_id, factor, ignored)
      values (v_family_id, v_cnpj, v_item.product_code, v_key, v_stock_item_id, v_factor, v_action = 'ignorar')
      on conflict (family_id, issuer_cnpj, product_code) where product_code is not null
      do update set description_key = excluded.description_key, stock_item_id = excluded.stock_item_id,
        factor = excluded.factor, ignored = excluded.ignored;
    else
      insert into product_links (family_id, description_key, stock_item_id, factor, ignored)
      values (v_family_id, v_key, v_stock_item_id, v_factor, v_action = 'ignorar')
      on conflict (family_id, description_key) where product_code is null
      do update set stock_item_id = excluded.stock_item_id, factor = excluded.factor, ignored = excluded.ignored;
    end if;
  end loop;

  return v_ligados;
end;
$$;

revoke execute on function public.ligar_itens_da_nota(uuid, jsonb) from public, anon;
grant execute on function public.ligar_itens_da_nota(uuid, jsonb) to authenticated;

-- ========== Excluir a nota

-- Com os itens ligados, a nota lida por engano ja somou no estoque. Excluir so a compra deixaria a
-- despensa com uma entrada que nao existe, entao a entrada e desfeita junto, na mesma transacao.
-- O estoque nunca fica negativo, porque parte do que entrou pode ja ter sido consumida.
create or replace function public.excluir_nota_importada(p_note_id uuid)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_purchase_id uuid;
begin
  select purchase_id into v_purchase_id from fiscal_notes where id = p_note_id and status = 'importada';
  if v_purchase_id is null then
    raise exception 'Nota não encontrada';
  end if;

  -- Trava os itens para uma conferencia em andamento nao ligar um item depois do desconto, o que
  -- deixaria no estoque uma entrada de nota que nao existe mais. A ordem do id e a mesma de
  -- ligar_itens_da_nota, para as duas nunca ficarem esperando uma pela outra
  perform 1 from purchase_items where purchase_id = v_purchase_id order by id for update;

  -- Soma antes por item do estoque, porque o update com from aplica uma unica linha quando varias
  -- apontam para o mesmo destino, e a mesma nota pode trazer o produto em duas linhas
  update stock_items si
    set current_quantity = greatest(0, si.current_quantity - entrada.quantidade)
    from (
      select stock_item_id, sum(round(quantity * stock_factor, 3)) as quantidade
      from purchase_items
      where purchase_id = v_purchase_id
        and stock_item_id is not null
        and stock_factor is not null
      group by stock_item_id
    ) entrada
    where si.id = entrada.stock_item_id;

  -- O RLS nao da erro quando bloqueia um delete, so nao apaga nada
  delete from purchases where id = v_purchase_id;
  if not found then
    raise exception using errcode = '42501', message = 'Você não tem permissão para excluir esta nota';
  end if;
end;
$$;

revoke execute on function public.excluir_nota_importada(uuid) from public, anon;
grant execute on function public.excluir_nota_importada(uuid) to authenticated;

-- ========== Desfazer o vinculo de um item

-- Para o item ligado ao produto errado. Tira do estoque o que a ligacao somou e esquece o vinculo
-- aprendido, senao a proxima nota da mesma loja entraria ligada ao mesmo produto errado.
--
-- A descricao normalizada vem da API, porque a normalizacao mora la e repeti la em SQL deixaria
-- duas regras que precisam andar juntas.
create or replace function public.desfazer_vinculo_do_item(p_item_id uuid, p_description_key text)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_item purchase_items%rowtype;
  v_family_id uuid;
  v_cnpj text;
  v_key text := nullif(left(trim(p_description_key), 200), '');
begin
  -- Trava a linha para nao descontar duas vezes quando duas pessoas desfazem ao mesmo tempo
  select * into v_item from purchase_items where id = p_item_id for update;
  if not found then
    raise exception 'Item não encontrado';
  end if;

  select p.family_id, fn.issuer_cnpj into v_family_id, v_cnpj
  from purchases p
  join fiscal_notes fn on fn.purchase_id = p.id and fn.status = 'importada'
  where p.id = v_item.purchase_id;
  if v_family_id is null then
    raise exception 'Nota não encontrada';
  end if;

  if v_item.stock_item_id is null and not v_item.stock_ignored then
    raise exception 'Este item não está ligado ao estoque';
  end if;

  -- Sem fator o item nao foi ligado pela conferencia da nota, entao nao ha entrada para tirar
  if v_item.stock_item_id is not null and v_item.stock_factor is not null then
    update stock_items
      set current_quantity = greatest(0, current_quantity - round(v_item.quantity * v_item.stock_factor, 3))
      where id = v_item.stock_item_id;
  end if;

  update purchase_items
    set stock_item_id = null, stock_factor = null, stock_ignored = false
    where id = v_item.id;

  -- So apaga o vinculo que ainda leva a esta mesma escolha. Se outra nota ja trocou o destino, a
  -- escolha mais nova continua valendo
  if v_cnpj is not null and v_item.product_code is not null then
    delete from product_links
    where family_id = v_family_id
      and issuer_cnpj = v_cnpj
      and product_code = v_item.product_code
      and (case when v_item.stock_ignored then ignored else stock_item_id = v_item.stock_item_id end);
  elsif v_key is not null then
    delete from product_links
    where family_id = v_family_id
      and product_code is null
      and description_key = v_key
      and (case when v_item.stock_ignored then ignored else stock_item_id = v_item.stock_item_id end);
  end if;
end;
$$;

revoke execute on function public.desfazer_vinculo_do_item(uuid, text) from public, anon;
grant execute on function public.desfazer_vinculo_do_item(uuid, text) to authenticated;
