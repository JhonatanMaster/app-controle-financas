-- Protege no banco a compra finalizada e guarda quanto cada item somou no estoque.
--
-- Ate aqui a regra de que a compra finalizada nao muda os itens existia so na API. Pelo PostgREST,
-- com o token do proprio usuario, qualquer membro conseguia alterar ou apagar um item de compra
-- finalizada, apagar a compra sem desfazer o estoque, ou zerar finalized_at e finalizar de novo,
-- somando a compra duas vezes. As regras passam a valer por trigger, para qualquer caminho de escrita.
--
-- Para corrigir uma compra finalizada sem adivinhar o que ela fez no estoque, cada item passa a
-- guardar em stock_added quanto somou de fato, ja na unidade do estoque. Desfazer, corrigir ou
-- excluir le esse numero em vez de recalcular a partir da quantidade, que pode ter mudado depois.

-- ========== Livro do estoque por item

alter table purchase_items
  add column stock_added numeric check (stock_added is null or stock_added >= 0);

-- Item ligado pela conferencia da nota somou a quantidade vezes o fator
update purchase_items
  set stock_added = round(quantity * stock_factor, 3)
  where stock_item_id is not null
    and stock_factor is not null;

-- Item do carrinho somou a propria quantidade ao finalizar. O que entrou depois da finalizacao, pela
-- API antiga que ainda aceitava mexer em compra finalizada, nunca somou e fica sem registro. O
-- finalized_at vinha do relogio da API e o created_at do relogio do banco, entao a margem de alguns
-- segundos evita deixar de fora um item do carrinho por diferenca entre os dois relogios
update purchase_items pi
  set stock_added = pi.quantity
  from purchases p
  where p.id = pi.purchase_id
    and p.finalized_at is not null
    and pi.created_at <= p.finalized_at + interval '5 seconds'
    and pi.stock_item_id is not null
    and pi.stock_factor is null;

-- No carrinho aberto a anotacao ja traz o que a finalizacao vai somar, como passa a fazer o trigger
-- abaixo para os itens novos
update purchase_items pi
  set stock_added = pi.quantity
  from purchases p
  where p.id = pi.purchase_id
    and p.finalized_at is null
    and pi.stock_item_id is not null;

-- ========== Finalizar

-- Mesma soma agregada por item do estoque de 20261216100000, agora so em itens do estoque da propria
-- familia. A API nao confere a familia do item do estoque posto no carrinho, e sem o filtro quem
-- participa de duas casas somaria no estoque da outra.
--
-- A finalizacao nao escreve nos itens de proposito. Ela trava a compra, e a trava dos itens trava o
-- item e depois a compra, entao escrever nos itens daqui deixaria a finalizacao e a edicao de um
-- item do carrinho esperando uma pela outra. O que cada linha soma ja esta anotado nela pelo
-- trigger anotar_entrada_no_estoque enquanto a compra esta aberta.
create or replace function private.apply_purchase_stock_increment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update stock_items si
    set current_quantity = si.current_quantity + entrada.quantidade
    from (
      select stock_item_id, sum(quantity) as quantidade
      from purchase_items
      where purchase_id = new.id
        and stock_item_id is not null
      group by stock_item_id
    ) entrada
    where si.id = entrada.stock_item_id
      and si.family_id = new.family_id;

  return new;
end;
$$;

-- Enquanto a compra esta aberta, cada item do carrinho anota o que a finalizacao vai somar por ele,
-- a propria quantidade quando esta ligado ao estoque. Na compra finalizada nao mexe, porque ali quem
-- anota sao a conferencia da nota e as correcoes do titular
create or replace function private.anotar_entrada_no_estoque()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_aberta boolean;
begin
  select finalized_at is null into v_aberta from purchases where id = new.purchase_id;
  if coalesce(v_aberta, false) then
    new.stock_added := case when new.stock_item_id is not null then new.quantity end;
  end if;
  return new;
end;
$$;

-- O nome vem depois de proteger_itens_de_compra_finalizada na ordem alfabetica, entao roda depois
-- da trava, que ja leu a compra com FOR SHARE
create trigger purchase_items_anotar_entrada_no_estoque
  before insert or update on purchase_items
  for each row execute function private.anotar_entrada_no_estoque();

-- O momento da finalizacao sai do relogio do banco, o mesmo do created_at dos itens. Com o relogio
-- da API os dois podiam divergir em alguns segundos
create or replace function private.carimbar_finalizacao()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.finalized_at is not null and (tg_op = 'INSERT' or old.finalized_at is null) then
    new.finalized_at := now();
  end if;
  return new;
end;
$$;

create trigger carimbar_finalizacao
  before insert or update of finalized_at on purchases
  for each row execute function private.carimbar_finalizacao();

-- ========== Travas dos itens

-- Recusa mudar os itens de uma compra finalizada, que ja somaram no estoque. A excecao sao as colunas
-- do vinculo em compra com nota lida pelo QR Code, porque ligar e desfazer o vinculo dos itens da nota
-- acontecem depois da importacao, com a compra ja finalizada.
--
-- Security invoker, entao a leitura da compra respeita o RLS. Uma compra de outra familia nao aparece
-- e o trigger deixa passar, mas o RLS de purchase_items recusa a escrita do mesmo jeito.
create or replace function private.proteger_itens_de_compra_finalizada()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_compra uuid := case when tg_op = 'INSERT' then new.purchase_id else old.purchase_id end;
  v_finalizada boolean;
  v_finalizada_destino boolean;
  v_tem_nota boolean;
  c_mensagem constant text := 'Esta compra já foi finalizada e os itens dela já entraram no estoque. Não dá para mudar os itens.';
begin
  -- Papeis administrativos, as funcoes security definer das correcoes do titular e o cascade da
  -- exclusao da compra nao passam pela regra. Ela existe para quem chega pela API como usuario comum
  if current_user not in ('authenticated', 'anon') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  -- FOR SHARE espera a finalizacao em andamento terminar e enxerga o finalized_at gravado por ela.
  -- Sem a trava um item adicionado no mesmo instante da finalizacao entraria na compra sem somar
  select finalized_at is not null into v_finalizada from purchases where id = v_compra for share;

  if tg_op = 'UPDATE' and new.purchase_id is distinct from old.purchase_id then
    select finalized_at is not null into v_finalizada_destino from purchases where id = new.purchase_id for share;
    if coalesce(v_finalizada, false) or coalesce(v_finalizada_destino, false) then
      raise exception '%', c_mensagem;
    end if;
  end if;

  -- Compra que nao aparece ja foi apagada nesta transacao, ou e de outra familia e o RLS recusa
  if not coalesce(v_finalizada, false) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op in ('INSERT', 'DELETE') then
    raise exception '%', c_mensagem;
  end if;

  if new.item_name is distinct from old.item_name
     or new.quantity is distinct from old.quantity
     or new.unit_price is distinct from old.unit_price
     or new.total_price is distinct from old.total_price
     or new.unit is distinct from old.unit
     or new.product_code is distinct from old.product_code
     or new.group_id is distinct from old.group_id
  then
    raise exception '%', c_mensagem;
  end if;

  if new.stock_item_id is distinct from old.stock_item_id
     or new.stock_factor is distinct from old.stock_factor
     or new.stock_ignored is distinct from old.stock_ignored
     or new.stock_added is distinct from old.stock_added
  then
    select exists (
      select 1 from fiscal_notes where purchase_id = old.purchase_id and status = 'importada'
    ) into v_tem_nota;
    if not v_tem_nota then
      raise exception '%', c_mensagem;
    end if;
  end if;

  return new;
end;
$$;

create trigger proteger_itens_de_compra_finalizada
  before insert or update or delete on purchase_items
  for each row execute function private.proteger_itens_de_compra_finalizada();

-- ========== Travas da compra

-- A compra finalizada so sai pela exclusao do titular, que desfaz o estoque. Reabrir ou trocar o
-- momento da finalizacao faria o trigger de finalizacao somar tudo de novo, e trocar a familia
-- levaria o gasto para outra casa. A data da compra finalizada e corrigida so pelo titular, com registro
create or replace function private.proteger_compra_finalizada()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'DELETE' then
    if old.finalized_at is not null then
      raise exception 'Somente o titular pode excluir uma compra finalizada' using errcode = '42501';
    end if;
    return old;
  end if;

  if new.family_id is distinct from old.family_id then
    raise exception 'Uma compra não pode mudar de família';
  end if;

  if old.finalized_at is not null and new.finalized_at is distinct from old.finalized_at then
    raise exception 'Esta compra já foi finalizada e não pode ser reaberta';
  end if;

  if old.finalized_at is not null and new.purchase_date is distinct from old.purchase_date then
    raise exception 'Somente o titular pode corrigir a data de uma compra finalizada' using errcode = '42501';
  end if;

  return new;
end;
$$;

create trigger proteger_compra_finalizada
  before update or delete on purchases
  for each row execute function private.proteger_compra_finalizada();

-- ========== Nota importada

-- A nota lida pelo QR Code sai so pelas funcoes do titular, que desfazem o que os itens dela somaram
-- no estoque. A nota informada a mao continua saindo pelo editar, por qualquer membro
drop policy "members can delete fiscal notes" on fiscal_notes;

create policy "members can delete informed fiscal notes" on fiscal_notes
  for delete using (private.is_family_member(family_id) and status <> 'importada');

-- Nota importada so entra junto com a compra que ela cria, ainda aberta dentro de importar_nota_fiscal.
-- Pendurar uma nota importada numa compra digitada ja finalizada liberaria as colunas do vinculo
-- dos itens dela, que a trava dos itens so libera em compra com nota importada
drop policy "members can insert fiscal notes" on fiscal_notes;

create policy "members can insert fiscal notes" on fiscal_notes
  for insert with check (
    private.is_family_member(family_id)
    and created_by = (select auth.uid())
    and exists (
      select 1 from purchases p
      where p.id = purchase_id
        and p.family_id = fiscal_notes.family_id
        and (fiscal_notes.status <> 'importada' or p.finalized_at is null)
    )
  );

-- Agora com a compra nascendo aberta. Antes os itens da nota entravam numa compra ja finalizada, e a
-- trava dos itens recusaria a importacao. A compra so e finalizada no fim, quando nenhum item esta
-- ligado, e o trigger de finalizacao nao soma nada. Os itens sobem no estoque depois, pela conferencia.
create or replace function public.importar_nota_fiscal(p_family_id uuid, p_nota jsonb, p_itens jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_purchase_id uuid;
  v_total numeric := (p_nota ->> 'total_value')::numeric;
begin
  if jsonb_typeof(p_itens) is distinct from 'array' then
    raise exception 'Itens da nota em formato inválido';
  end if;

  if exists (select 1 from fiscal_notes where family_id = p_family_id and access_key = p_nota ->> 'access_key') then
    raise exception 'Esta nota já foi registrada';
  end if;

  -- Sem total, como na entrada so pela chave, fica com o valor pendente para informar depois pelo
  -- fluxo que ja existe
  insert into purchases (family_id, purchase_date, type, total_value, value_status, notes, payment_method, created_by)
  values (
    p_family_id,
    coalesce((p_nota ->> 'purchase_date')::date, current_date),
    'avulsa',
    v_total,
    case when v_total is null then 'pendente'::purchase_value_status else 'definido'::purchase_value_status end,
    nullif(left(p_nota ->> 'issuer_name', 200), ''),
    nullif(p_nota ->> 'payment_method', ''),
    auth.uid()
  )
  returning id into v_purchase_id;

  insert into purchase_items (purchase_id, item_name, quantity, unit, unit_price, total_price, product_code)
  select
    v_purchase_id,
    item ->> 'name',
    (item ->> 'quantity')::numeric,
    nullif(item ->> 'unit', ''),
    (item ->> 'unit_price')::numeric,
    (item ->> 'total_price')::numeric,
    nullif(item ->> 'product_code', '')
  from jsonb_array_elements(p_itens) as item;

  insert into fiscal_notes (
    family_id, purchase_id, access_key, model, status, uf_code, series, number,
    issuer_name, issuer_cnpj, issuer_address, issued_at, total_value, discount_value, items_count,
    payments, authorization_protocol, consultation_url, source_html, created_by
  )
  values (
    p_family_id,
    v_purchase_id,
    p_nota ->> 'access_key',
    (p_nota ->> 'model')::smallint,
    (p_nota ->> 'status')::fiscal_note_status,
    (p_nota ->> 'uf_code')::smallint,
    (p_nota ->> 'series')::integer,
    (p_nota ->> 'number')::integer,
    p_nota ->> 'issuer_name',
    p_nota ->> 'issuer_cnpj',
    p_nota ->> 'issuer_address',
    (p_nota ->> 'issued_at')::timestamptz,
    v_total,
    (p_nota ->> 'discount_value')::numeric,
    (p_nota ->> 'items_count')::integer,
    coalesce(p_nota -> 'payments', '[]'::jsonb),
    p_nota ->> 'authorization_protocol',
    p_nota ->> 'consultation_url',
    p_nota ->> 'source_html',
    auth.uid()
  );

  -- Ja passou no caixa, entao termina finalizada
  update purchases set finalized_at = now() where id = v_purchase_id;

  return v_purchase_id;
end;
$$;

-- ========== Ligar itens

-- Igual a de 20261216000000, agora anotando em stock_added o que cada item somou e travando a compra
-- antes dos itens. As correcoes do titular travam nessa mesma ordem, e a ordem inversa deixaria as
-- duas esperando uma pela outra.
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
  where p.id = p_purchase_id
  for share of p;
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

      update purchase_items
        set stock_item_id = v_stock_item_id, stock_factor = v_factor, stock_added = v_quantidade
        where id = v_item.id;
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

-- ========== Desfazer o vinculo de um item

-- Igual a de 20261216000000, agora tirando do estoque o que o item anotou em stock_added, que segue
-- certo mesmo depois de o titular corrigir a quantidade, e travando a compra antes do item.
create or replace function public.desfazer_vinculo_do_item(p_item_id uuid, p_description_key text)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_item purchase_items%rowtype;
  v_purchase_id uuid;
  v_family_id uuid;
  v_cnpj text;
  v_key text := nullif(left(trim(p_description_key), 200), '');
begin
  select purchase_id into v_purchase_id from purchase_items where id = p_item_id;
  if not found then
    raise exception 'Item não encontrado';
  end if;

  select p.family_id, fn.issuer_cnpj into v_family_id, v_cnpj
  from purchases p
  join fiscal_notes fn on fn.purchase_id = p.id and fn.status = 'importada'
  where p.id = v_purchase_id
  for share of p;
  if v_family_id is null then
    raise exception 'Nota não encontrada';
  end if;

  -- Trava a linha para nao descontar duas vezes quando duas pessoas desfazem ao mesmo tempo
  select * into v_item from purchase_items where id = p_item_id and purchase_id = v_purchase_id for update;
  if not found then
    raise exception 'Item não encontrado';
  end if;

  if v_item.stock_item_id is null and not v_item.stock_ignored then
    raise exception 'Este item não está ligado ao estoque';
  end if;

  -- Sem anotacao o item nunca somou no estoque, entao nao ha entrada para tirar
  if v_item.stock_item_id is not null and v_item.stock_added is not null then
    update stock_items
      set current_quantity = greatest(0, current_quantity - v_item.stock_added)
      where id = v_item.stock_item_id
        and family_id = v_family_id;
  end if;

  update purchase_items
    set stock_item_id = null, stock_factor = null, stock_ignored = false, stock_added = null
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
