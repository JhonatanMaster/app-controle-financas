-- Correcoes do titular numa compra finalizada.
--
-- A nota lida pelo QR Code chega certa, mas a compra digitada a mao pode ter item, quantidade ou
-- preco errado, e a nota pode ter sido lida na compra errada. Ate aqui a compra finalizada nao mudava
-- mais, e o unico conserto era excluir a nota inteira. Agora o titular corrige item por item, tira a
-- nota que nao e daquela compra, corrige a data ou exclui a compra, e o estoque acompanha cada
-- correcao pelo que os itens anotaram em stock_added.
--
-- As funcoes sao security definer porque a trava dos itens recusa qualquer escrita em compra
-- finalizada vinda do papel authenticated. Por isso cada uma confere sozinha que quem chama e o
-- titular da familia da compra, e toda consulta filtra pela familia da compra travada, ja que o RLS
-- nao vale dentro delas. A ordem das travas e sempre a compra, depois os itens, depois o estoque,
-- a mesma de ligar_itens_da_nota, para duas operacoes nunca ficarem esperando uma pela outra.

-- ========== Historico das correcoes

create table purchase_corrections (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references families(id) on delete cascade,
  -- Fica nulo quando a compra e excluida, e o registro da exclusao continua guardado
  purchase_id uuid references purchases(id) on delete set null,
  -- Sem chave estrangeira porque o item removido deixa de existir e o registro precisa continuar
  item_id uuid,
  kind text not null check (kind in ('item_corrigido', 'item_removido', 'item_adicionado', 'nota_removida', 'compra_excluida', 'data_corrigida')),
  before jsonb,
  after jsonb,
  -- Lista do que mudou em cada item do estoque, com o pedido e o aplicado, que difere quando o
  -- desconto pararia abaixo de zero
  stock_change jsonb,
  corrected_by uuid references auth.users(id) on delete set null,
  -- Copiado no momento da correcao para o historico seguir legivel se a pessoa sair da familia
  corrected_by_name text,
  corrected_at timestamptz not null default now()
);

create index idx_purchase_corrections_purchase on purchase_corrections(purchase_id, corrected_at);
create index idx_purchase_corrections_family_id on purchase_corrections(family_id);
create index idx_purchase_corrections_corrected_by on purchase_corrections(corrected_by);

alter table purchase_corrections enable row level security;

-- Sem politica de escrita de proposito. Quem grava sao as funcoes de correcao, e ninguem altera ou
-- apaga o historico pela API
create policy "members can view purchase corrections" on purchase_corrections
  for select using (private.is_family_member(family_id));

-- ========== Apoio

-- Trava a compra e os itens dela e confere que quem chama e o titular. Quem nao e da familia recebe
-- o mesmo erro de compra inexistente, para nao descobrir que ela existe
create or replace function private.travar_compra_do_titular(p_purchase_id uuid)
returns purchases
language plpgsql
set search_path = public
as $$
declare
  v_compra purchases%rowtype;
begin
  select * into v_compra from purchases where id = p_purchase_id for update;
  if not found or not private.is_family_member(v_compra.family_id) then
    raise exception using errcode = 'P0002', message = 'Compra não encontrada';
  end if;
  if not private.is_family_titular(v_compra.family_id) then
    raise exception using errcode = '42501', message = 'Somente o titular da família pode corrigir uma compra finalizada';
  end if;
  if v_compra.finalized_at is null then
    raise exception 'Esta compra ainda está aberta. Ajuste ou cancele pelo carrinho.';
  end if;

  perform 1 from purchase_items where purchase_id = p_purchase_id order by id for update;
  return v_compra;
end;
$$;

-- Soma ou desconta do item do estoque sem deixar negativo, porque parte do que entrou pode ja ter
-- sido consumida. Devolve o pedido e o aplicado para o historico
create or replace function private.ajustar_estoque(p_family_id uuid, p_stock_item_id uuid, p_delta numeric)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_antes numeric;
  v_depois numeric;
  v_nome text;
  v_unidade text;
begin
  if p_stock_item_id is null or coalesce(p_delta, 0) = 0 then
    return null;
  end if;

  select current_quantity, name, unit into v_antes, v_nome, v_unidade
  from stock_items
  where id = p_stock_item_id and family_id = p_family_id
  for update;
  if not found then
    return null;
  end if;

  v_depois := greatest(0, v_antes + p_delta);
  update stock_items set current_quantity = v_depois where id = p_stock_item_id;

  return jsonb_build_object(
    'stock_item_id', p_stock_item_id,
    'name', v_nome,
    'unit', v_unidade,
    'requested', p_delta,
    'applied', v_depois - v_antes
  );
end;
$$;

-- Tira do estoque tudo o que os itens da compra somaram. Soma antes por item do estoque, porque a
-- mesma compra pode trazer o produto em duas linhas
create or replace function private.desfazer_estoque_da_compra(p_family_id uuid, p_purchase_id uuid)
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_entrada record;
  v_ajuste jsonb;
  v_ajustes jsonb := '[]'::jsonb;
begin
  for v_entrada in
    select stock_item_id, sum(stock_added) as quantidade
    from purchase_items
    where purchase_id = p_purchase_id
      and stock_item_id is not null
      and stock_added is not null
    group by stock_item_id
    order by stock_item_id
  loop
    v_ajuste := private.ajustar_estoque(p_family_id, v_entrada.stock_item_id, -v_entrada.quantidade);
    if v_ajuste is not null then
      v_ajustes := v_ajustes || jsonb_build_array(v_ajuste);
    end if;
  end loop;

  return v_ajustes;
end;
$$;

create or replace function private.retrato_do_item(p_item purchase_items)
returns jsonb
language sql
immutable
as $$
  select jsonb_build_object(
    'item_name', p_item.item_name,
    'quantity', p_item.quantity,
    'unit', p_item.unit,
    'unit_price', p_item.unit_price,
    'total_price', p_item.total_price,
    'stock_item_id', p_item.stock_item_id
  );
$$;

create or replace function private.registrar_correcao(
  p_family_id uuid,
  p_purchase_id uuid,
  p_item_id uuid,
  p_kind text,
  p_before jsonb,
  p_after jsonb,
  p_stock_change jsonb
)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_autor uuid := auth.uid();
  v_nome text;
begin
  select coalesce(fm.display_name, fm.invited_email)
    into v_nome
  from family_members fm
  where fm.family_id = p_family_id
    and fm.user_id = v_autor;

  insert into purchase_corrections (family_id, purchase_id, item_id, kind, before, after, stock_change, corrected_by, corrected_by_name)
  values (
    p_family_id,
    p_purchase_id,
    p_item_id,
    p_kind,
    p_before,
    p_after,
    case when p_stock_change is null or p_stock_change = '[]'::jsonb then null else p_stock_change end,
    v_autor,
    v_nome
  );
end;
$$;

-- Os apoios so rodam de dentro das funcoes abaixo, que ja conferiram o titular
revoke execute on function private.travar_compra_do_titular(uuid) from public, anon, authenticated;
revoke execute on function private.ajustar_estoque(uuid, uuid, numeric) from public, anon, authenticated;
revoke execute on function private.desfazer_estoque_da_compra(uuid, uuid) from public, anon, authenticated;
revoke execute on function private.retrato_do_item(purchase_items) from public, anon, authenticated;
revoke execute on function private.registrar_correcao(uuid, uuid, uuid, text, jsonb, jsonb, jsonb) from public, anon, authenticated;

-- ========== Corrigir um item

-- Corrige nome, quantidade e preco de um item. Na compra com nota lida pelo QR Code o nome fica como
-- a nota trouxe, porque ele e a chave do vinculo aprendido, e renomear faria o desfazer procurar o
-- vinculo errado. Preco nulo mantem o atual.
--
-- O item que tinha o total da linha recebe o total novo, informado ou recalculado, porque a inflacao
-- da casa usa esse total e uma quantidade nova com o total antigo daria um preco por unidade falso.
-- O estoque recebe so a diferenca entre o que o item ja somou e o que somaria com a quantidade nova.
-- Item sem anotacao em stock_added nunca somou, e a correcao tambem nao mexe no estoque por ele.
create or replace function public.corrigir_item_da_compra(
  p_purchase_id uuid,
  p_item_id uuid,
  p_item_name text,
  p_quantity numeric,
  p_unit_price numeric,
  p_total_price numeric
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_compra purchases%rowtype;
  v_item purchase_items%rowtype;
  v_novo purchase_items%rowtype;
  v_nome text;
  v_preco numeric;
  v_total numeric;
  v_entrada numeric;
  v_ajuste jsonb;
begin
  v_compra := private.travar_compra_do_titular(p_purchase_id);

  select * into v_item from purchase_items where id = p_item_id and purchase_id = v_compra.id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Item não encontrado nesta compra';
  end if;

  if p_quantity is null or p_quantity <= 0 then
    raise exception 'A quantidade precisa ser maior que zero';
  end if;
  if p_unit_price < 0 or p_total_price < 0 then
    raise exception 'O preço não pode ser negativo';
  end if;

  v_nome := coalesce(nullif(trim(p_item_name), ''), v_item.item_name);
  if length(v_nome) > 200 then
    raise exception 'O nome do item pode ter até 200 caracteres';
  end if;
  if v_nome is distinct from v_item.item_name
     and exists (select 1 from fiscal_notes where purchase_id = v_compra.id and status = 'importada') then
    raise exception 'O nome deste item vem da nota fiscal e não muda';
  end if;

  v_preco := coalesce(p_unit_price, v_item.unit_price);
  if v_item.total_price is not null then
    v_total := coalesce(p_total_price, round(p_quantity * v_preco, 2), v_item.total_price);
  end if;

  -- Repetir a mesma correcao nao deixa registro vazio no historico
  if v_nome = v_item.item_name
     and p_quantity = v_item.quantity
     and v_preco is not distinct from v_item.unit_price
     and v_total is not distinct from v_item.total_price then
    return jsonb_build_object('item', to_jsonb(v_item), 'ajuste', null);
  end if;

  v_entrada := v_item.stock_added;
  if v_item.stock_item_id is not null and v_item.stock_added is not null then
    v_entrada := round(p_quantity * coalesce(v_item.stock_factor, 1), 3);
    v_ajuste := private.ajustar_estoque(v_compra.family_id, v_item.stock_item_id, v_entrada - v_item.stock_added);
  end if;

  update purchase_items
    set item_name = v_nome, quantity = p_quantity, unit_price = v_preco, total_price = v_total, stock_added = v_entrada
    where id = v_item.id
    returning * into v_novo;

  perform private.registrar_correcao(
    v_compra.family_id, v_compra.id, v_item.id, 'item_corrigido',
    private.retrato_do_item(v_item), private.retrato_do_item(v_novo),
    case when v_ajuste is null then null else jsonb_build_array(v_ajuste) end
  );

  return jsonb_build_object('item', to_jsonb(v_novo), 'ajuste', v_ajuste);
end;
$$;

revoke execute on function public.corrigir_item_da_compra(uuid, uuid, text, numeric, numeric, numeric) from public, anon;
grant execute on function public.corrigir_item_da_compra(uuid, uuid, text, numeric, numeric, numeric) to authenticated;

-- ========== Remover um item

-- Tira o item da compra e do estoque o que ele somou. O vinculo aprendido fica, porque o item pode
-- ter saido so por ter sido lancado duas vezes, e o produto continua sendo o mesmo
create or replace function public.remover_item_da_compra(p_purchase_id uuid, p_item_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_compra purchases%rowtype;
  v_item purchase_items%rowtype;
  v_ajuste jsonb;
begin
  v_compra := private.travar_compra_do_titular(p_purchase_id);

  select * into v_item from purchase_items where id = p_item_id and purchase_id = v_compra.id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Item não encontrado nesta compra';
  end if;

  if v_item.stock_item_id is not null and v_item.stock_added is not null then
    v_ajuste := private.ajustar_estoque(v_compra.family_id, v_item.stock_item_id, -v_item.stock_added);
  end if;

  delete from purchase_items where id = v_item.id;

  perform private.registrar_correcao(
    v_compra.family_id, v_compra.id, v_item.id, 'item_removido',
    private.retrato_do_item(v_item), null,
    case when v_ajuste is null then null else jsonb_build_array(v_ajuste) end
  );

  return jsonb_build_object('ok', true, 'ajuste', v_ajuste);
end;
$$;

revoke execute on function public.remover_item_da_compra(uuid, uuid) from public, anon;
grant execute on function public.remover_item_da_compra(uuid, uuid) to authenticated;

-- ========== Adicionar um item

-- Para o item esquecido numa compra registrada a mao. A compra com nota lida pelo QR Code tem
-- exatamente os itens da nota, entao nao recebe item novo. O item do estoque soma a quantidade, como
-- somaria se estivesse no carrinho ao finalizar.
--
-- O id do item nasce no aparelho. Quando a resposta se perde e a pessoa tenta de novo, o mesmo id
-- chega outra vez, e a funcao devolve o que ja foi feito em vez de criar o item e somar o estoque
-- duas vezes. O registro no historico vale mesmo se o item ja tiver sido removido depois.
create or replace function public.adicionar_item_na_compra(
  p_purchase_id uuid,
  p_stock_item_id uuid,
  p_item_name text,
  p_quantity numeric,
  p_unit_price numeric,
  p_group_id uuid,
  p_item_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_compra purchases%rowtype;
  v_nome_do_estoque text;
  v_nome text;
  v_novo purchase_items%rowtype;
  v_ajuste jsonb;
begin
  v_compra := private.travar_compra_do_titular(p_purchase_id);

  -- A trava da compra faz a segunda tentativa esperar a primeira e enxergar o que ela gravou
  if p_item_id is not null then
    if exists (
      select 1 from purchase_corrections
      where family_id = v_compra.family_id
        and purchase_id = v_compra.id
        and item_id = p_item_id
        and kind = 'item_adicionado'
    ) then
      select * into v_novo from purchase_items where id = p_item_id and purchase_id = v_compra.id;
      return jsonb_build_object('item', case when v_novo.id is null then null else to_jsonb(v_novo) end, 'ajuste', null);
    end if;
    if exists (select 1 from purchase_items where id = p_item_id) then
      raise exception 'Este item já existe numa compra';
    end if;
  end if;

  if exists (select 1 from fiscal_notes where purchase_id = v_compra.id and status = 'importada') then
    raise exception 'Esta compra veio da nota lida pelo QR Code e tem só os itens da nota';
  end if;

  if p_quantity is null or p_quantity <= 0 then
    raise exception 'A quantidade precisa ser maior que zero';
  end if;
  if p_unit_price < 0 then
    raise exception 'O preço não pode ser negativo';
  end if;

  if p_stock_item_id is not null then
    select name into v_nome_do_estoque from stock_items where id = p_stock_item_id and family_id = v_compra.family_id;
    if not found then
      raise exception 'Item do estoque não encontrado';
    end if;
  end if;

  if p_group_id is not null
     and not exists (select 1 from stock_groups where id = p_group_id and family_id = v_compra.family_id) then
    raise exception 'Grupo inválido para esta família';
  end if;

  v_nome := coalesce(nullif(trim(p_item_name), ''), v_nome_do_estoque);
  if v_nome is null then
    raise exception 'Informe um item do estoque ou o nome do item avulso';
  end if;
  if length(v_nome) > 200 then
    raise exception 'O nome do item pode ter até 200 caracteres';
  end if;

  insert into purchase_items (id, purchase_id, stock_item_id, item_name, quantity, unit_price, group_id, stock_added)
  values (
    coalesce(p_item_id, gen_random_uuid()),
    v_compra.id,
    p_stock_item_id,
    v_nome,
    p_quantity,
    p_unit_price,
    p_group_id,
    case when p_stock_item_id is not null then p_quantity end
  )
  returning * into v_novo;

  v_ajuste := private.ajustar_estoque(v_compra.family_id, p_stock_item_id, p_quantity);

  perform private.registrar_correcao(
    v_compra.family_id, v_compra.id, v_novo.id, 'item_adicionado',
    null, private.retrato_do_item(v_novo),
    case when v_ajuste is null then null else jsonb_build_array(v_ajuste) end
  );

  return jsonb_build_object('item', to_jsonb(v_novo), 'ajuste', v_ajuste);
end;
$$;

revoke execute on function public.adicionar_item_na_compra(uuid, uuid, text, numeric, numeric, uuid, uuid) from public, anon;
grant execute on function public.adicionar_item_na_compra(uuid, uuid, text, numeric, numeric, uuid, uuid) to authenticated;

-- ========== Excluir a compra

-- Para a compra registrada por engano. Desfaz o estoque, guarda um retrato do que foi apagado e
-- apaga a compra, e o cascade leva itens, rateio, historico do valor e nota
create or replace function public.excluir_compra(p_purchase_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_compra purchases%rowtype;
  v_ajustes jsonb;
  v_retrato jsonb;
begin
  v_compra := private.travar_compra_do_titular(p_purchase_id);

  select jsonb_build_object(
    'purchase_date', v_compra.purchase_date,
    'type', v_compra.type,
    'total_value', v_compra.total_value,
    'payment_method', v_compra.payment_method,
    'notes', v_compra.notes,
    'store', coalesce(fn.issuer_name, v_compra.notes),
    'access_key', fn.access_key,
    'note_number', fn.number,
    'items', (
      select coalesce(jsonb_agg(private.retrato_do_item(pi) order by pi.item_name), '[]'::jsonb)
      from purchase_items pi
      where pi.purchase_id = v_compra.id
    )
  )
  into v_retrato
  from (select 1) as uma
  left join fiscal_notes fn on fn.purchase_id = v_compra.id;

  v_ajustes := private.desfazer_estoque_da_compra(v_compra.family_id, v_compra.id);

  perform private.registrar_correcao(v_compra.family_id, v_compra.id, null, 'compra_excluida', v_retrato, null, v_ajustes);

  delete from purchases where id = v_compra.id;
end;
$$;

revoke execute on function public.excluir_compra(uuid) from public, anon;
grant execute on function public.excluir_compra(uuid) to authenticated;

-- A nota lida por engano leva a compra junto, como antes, mas agora so pelo titular e com o mesmo
-- registro da exclusao de compra
create or replace function public.excluir_nota_importada(p_note_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_purchase_id uuid;
begin
  -- Quem nao e da familia recebe o mesmo erro de nota inexistente
  select purchase_id into v_purchase_id from fiscal_notes
  where id = p_note_id and status = 'importada' and private.is_family_member(family_id);
  if v_purchase_id is null then
    raise exception using errcode = 'P0002', message = 'Nota não encontrada';
  end if;

  perform private.travar_compra_do_titular(v_purchase_id);

  -- Relida depois da trava, porque outra pessoa pode ter tirado a nota da compra no mesmo instante, e
  -- excluir uma compra que ja nao e da nota apagaria um gasto que a pessoa quis manter
  if not exists (select 1 from fiscal_notes where id = p_note_id and purchase_id = v_purchase_id and status = 'importada') then
    raise exception using errcode = 'P0002', message = 'Nota não encontrada';
  end if;

  perform public.excluir_compra(v_purchase_id);
end;
$$;

revoke execute on function public.excluir_nota_importada(uuid) from public, anon;
grant execute on function public.excluir_nota_importada(uuid) to authenticated;

-- ========== Tirar a nota da compra

-- Para a nota lida na compra errada, quando a compra em si aconteceu. Os itens vieram da nota, entao
-- saem com ela e o estoque desfaz o que eles somaram. A forma de pagamento e o nome da loja, gravado
-- nas observacoes, tambem vieram da nota e saem. Data, valor e rateio ficam, porque a pessoa pode ter
-- corrigido o valor ou rateado a compra, e ajusta o resto depois
create or replace function public.remover_nota_da_compra(p_note_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_purchase_id uuid;
  v_compra purchases%rowtype;
  v_nota fiscal_notes%rowtype;
  v_ajustes jsonb;
  v_retrato jsonb;
begin
  select purchase_id into v_purchase_id from fiscal_notes
  where id = p_note_id and status = 'importada' and private.is_family_member(family_id);
  if v_purchase_id is null then
    raise exception using errcode = 'P0002', message = 'Nota não encontrada';
  end if;

  v_compra := private.travar_compra_do_titular(v_purchase_id);

  -- Relida depois da trava, porque outra pessoa pode ter tirado a mesma nota no mesmo instante
  select * into v_nota from fiscal_notes where id = p_note_id and purchase_id = v_compra.id and status = 'importada';
  if not found then
    raise exception using errcode = 'P0002', message = 'Nota não encontrada';
  end if;

  v_retrato := jsonb_build_object(
    'access_key', v_nota.access_key,
    'number', v_nota.number,
    'series', v_nota.series,
    'issuer_name', v_nota.issuer_name,
    'issuer_cnpj', v_nota.issuer_cnpj,
    'issued_at', v_nota.issued_at,
    'total_value', v_nota.total_value,
    'payment_method', v_compra.payment_method,
    'notes', v_compra.notes,
    'items', (
      select coalesce(jsonb_agg(private.retrato_do_item(pi) order by pi.item_name), '[]'::jsonb)
      from purchase_items pi
      where pi.purchase_id = v_compra.id
    )
  );

  v_ajustes := private.desfazer_estoque_da_compra(v_compra.family_id, v_compra.id);

  delete from purchase_items where purchase_id = v_compra.id;
  delete from fiscal_notes where id = v_nota.id;
  update purchases set payment_method = null, notes = null where id = v_compra.id;

  perform private.registrar_correcao(
    v_compra.family_id, v_compra.id, null, 'nota_removida',
    v_retrato, jsonb_build_object('payment_method', null, 'notes', null), v_ajustes
  );

  return v_compra.id;
end;
$$;

revoke execute on function public.remover_nota_da_compra(uuid) from public, anon;
grant execute on function public.remover_nota_da_compra(uuid) to authenticated;

-- ========== Corrigir a data

-- A data decide em que mes o gasto entra nos relatorios e na inflacao da casa. A trava da compra
-- recusa a troca direta pela API, e o titular corrige por aqui, com registro
create or replace function public.corrigir_data_da_compra(p_purchase_id uuid, p_date date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_compra purchases%rowtype;
  v_nova purchases%rowtype;
begin
  v_compra := private.travar_compra_do_titular(p_purchase_id);

  if p_date is null then
    raise exception 'Informe a data da compra';
  end if;
  if p_date = v_compra.purchase_date then
    return to_jsonb(v_compra);
  end if;

  update purchases set purchase_date = p_date where id = v_compra.id returning * into v_nova;

  perform private.registrar_correcao(
    v_compra.family_id, v_compra.id, null, 'data_corrigida',
    jsonb_build_object('purchase_date', v_compra.purchase_date),
    jsonb_build_object('purchase_date', p_date),
    null
  );

  return to_jsonb(v_nova);
end;
$$;

revoke execute on function public.corrigir_data_da_compra(uuid, date) from public, anon;
grant execute on function public.corrigir_data_da_compra(uuid, date) to authenticated;
