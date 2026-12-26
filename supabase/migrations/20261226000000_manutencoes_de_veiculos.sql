-- Veiculos e manutencoes, com a nota fiscal da oficina ligada a manutencao.
--
-- A visibilidade segue a do combustivel. Cada pessoa pode ter o proprio carro, entao por padrao cada
-- um ve so o que e seu. Num casal o custo e dos dois, e o titular liga o compartilhamento para a
-- familia inteira ver e lancar em qualquer veiculo.
--
-- A nota da manutencao fica na mesma tabela das notas de compra, para a mesma chave nao entrar duas
-- vezes na familia, uma como compra e outra como manutencao. Os itens dela ficam numa tabela propria,
-- porque purchase_items alimenta o estoque e a inflacao da casa, e filtro de oleo nao e despensa.

-- A politica de update de families ja aceita so o titular, entao vale tambem para esta coluna
alter table families
  add column manutencoes_compartilhadas boolean not null default false;

-- ========== Tabelas

-- O created_by daqui para baixo vira nulo quando a conta e apagada, ao contrario do combustivel, que
-- apaga junto. O veiculo de uma pessoa pode ter manutencoes lancadas por outra, e apagar em cascata
-- levaria o historico do casal ou esbarraria na chave estrangeira do veiculo.
create table vehicles (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references families(id) on delete cascade,
  brand text not null check (length(trim(brand)) between 1 and 60),
  model text not null check (length(trim(model)) between 1 and 80),
  color text not null check (length(trim(color)) between 1 and 40),
  model_year smallint not null check (model_year between 1900 and 2100),
  purchase_year smallint not null check (purchase_year between 1900 and 2100),
  -- Falso quando arquivado. O veiculo vendido sai das listas e o historico continua
  active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (id, family_id),
  -- O carro novo costuma ser vendido no ano anterior ao do modelo
  check (purchase_year >= model_year - 1)
);

create index idx_vehicles_family_id on vehicles(family_id);
create index idx_vehicles_created_by on vehicles(created_by);

create table vehicle_maintenances (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references families(id) on delete cascade,
  vehicle_id uuid not null,
  maintenance_date date not null default current_date,
  -- O teto recusa NaN e infinito, que o Postgres considera maiores que zero
  value numeric not null check (value > 0 and value < 'Infinity'::numeric),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (id, family_id),
  -- Sem cascade, para o veiculo com historico so poder ser arquivado. E no action e nao restrict,
  -- porque o no action so confere no fim do comando, quando a exclusao da familia ja levou os dois
  foreign key (vehicle_id, family_id) references vehicles(id, family_id)
);

create index idx_vehicle_maintenances_family_date on vehicle_maintenances(family_id, maintenance_date);
create index idx_vehicle_maintenances_vehicle_date on vehicle_maintenances(vehicle_id, maintenance_date);
create index idx_vehicle_maintenances_created_by on vehicle_maintenances(created_by);

-- Chave para reconhecer o mesmo servico escrito de outro jeito. A decomposicao NFKD separa a letra do
-- acento, que sai em seguida, e so entao o texto vai para minusculas. Assim a letra maiuscula
-- acentuada nao depende do locale do banco, e a collation C deixa a funcao imutavel de fato.
create or replace function private.chave_do_servico(p_nome text)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(regexp_replace(
    lower(regexp_replace(normalize(p_nome, NFKD), '[\u0300-\u036f]', '', 'g') collate "C"),
    '\s+', ' ', 'g'
  ));
$$;

-- Nomes de servico para sugerir no proximo lancamento. Cada nome tem dono, porque um catalogo unico
-- da familia mostraria a todos o que alguem fez no proprio carro
create table maintenance_services (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references families(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  name text not null check (length(trim(name)) between 1 and 80),
  name_key text not null generated always as (private.chave_do_servico(name)) stored check (name_key <> ''),
  created_at timestamptz not null default now(),
  unique (id, family_id),
  unique (family_id, created_by, name_key)
);

create index idx_maintenance_services_created_by on maintenance_services(created_by);

-- Uma manutencao tem um valor e varios servicos, como a troca de oleo com os filtros na mesma nota.
-- A familia tem cascade proprio aqui para as ligacoes sairem antes da conferencia dos servicos
create table vehicle_maintenance_services (
  maintenance_id uuid not null,
  service_id uuid not null,
  family_id uuid not null references families(id) on delete cascade,
  position integer not null check (position > 0),
  primary key (maintenance_id, service_id),
  foreign key (maintenance_id, family_id) references vehicle_maintenances(id, family_id) on delete cascade,
  foreign key (service_id, family_id) references maintenance_services(id, family_id)
);

create index idx_vehicle_maintenance_services_service_id on vehicle_maintenance_services(service_id);
create index idx_vehicle_maintenance_services_family_id on vehicle_maintenance_services(family_id);

-- ========== Nota fiscal com dois donos possiveis

alter table fiscal_notes
  alter column purchase_id drop not null,
  add column maintenance_id uuid unique,
  add constraint fiscal_notes_maintenance_fkey
    foreign key (maintenance_id, family_id) references vehicle_maintenances(id, family_id) on delete cascade,
  add constraint fiscal_notes_um_dono check (num_nonnulls(purchase_id, maintenance_id) = 1);

create table fiscal_note_items (
  id uuid primary key default gen_random_uuid(),
  note_id uuid not null references fiscal_notes(id) on delete cascade,
  position integer not null check (position > 0),
  item_name text not null check (length(trim(item_name)) between 1 and 200),
  quantity numeric not null check (quantity > 0),
  unit text check (unit is null or length(trim(unit)) between 1 and 10),
  unit_price numeric check (unit_price is null or unit_price >= 0),
  total_price numeric check (total_price is null or total_price >= 0),
  product_code text check (product_code is null or length(product_code) <= 60),
  unique (note_id, position)
);

-- ========== Funcoes de visibilidade (schema private, fora da API REST)

-- Security definer porque veiculo e manutencao dependem um do outro para decidir quem le. Com
-- consultas diretas nas politicas, o RLS de uma tabela chamaria o da outra sem fim.

create or replace function private.manutencoes_compartilhadas(target_family_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from families f
    where f.id = target_family_id
      and f.manutencoes_compartilhadas
  );
$$;

create or replace function private.veiculo_e_meu(p_vehicle_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from vehicles v
    where v.id = p_vehicle_id
      and v.created_by = auth.uid()
  );
$$;

-- Quem lancou no carro do outro continua vendo o veiculo depois de o compartilhamento ser desligado
create or replace function private.lancei_no_veiculo(p_vehicle_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from vehicle_maintenances m
    where m.vehicle_id = p_vehicle_id
      and m.created_by = auth.uid()
  );
$$;

create or replace function private.pode_lancar_no_veiculo(p_vehicle_id uuid, p_family_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from vehicles v
    where v.id = p_vehicle_id
      and v.family_id = p_family_id
      and private.is_family_member(v.family_id)
      and (v.created_by = auth.uid() or private.manutencoes_compartilhadas(v.family_id))
  );
$$;

-- Dentro de um update enxerga a linha como estava antes. Deixa corrigir data e valor de uma
-- manutencao antiga no carro do outro, sem deixar levar outra manutencao para la
create or replace function private.manutencao_ja_era_do_veiculo(p_maintenance_id uuid, p_vehicle_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from vehicle_maintenances m
    where m.id = p_maintenance_id
      and m.vehicle_id = p_vehicle_id
      and m.created_by = auth.uid()
  );
$$;

create or replace function private.lancei_a_manutencao(p_maintenance_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from vehicle_maintenances m
    where m.id = p_maintenance_id
      and m.created_by = auth.uid()
      and private.is_family_member(m.family_id)
  );
$$;

-- Mesma regra da politica de leitura de vehicle_maintenances, para a nota, os itens e os servicos. A
-- politica repete a regra nas proprias colunas porque esta funcao nao enxerga a linha que o insert
-- acabou de criar, e o insert com returning falharia
create or replace function private.pode_ver_manutencao(p_maintenance_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from vehicle_maintenances m
    where m.id = p_maintenance_id
      and private.is_family_member(m.family_id)
      and (
        m.created_by = auth.uid()
        or private.manutencoes_compartilhadas(m.family_id)
        or private.veiculo_e_meu(m.vehicle_id)
      )
  );
$$;

create or replace function private.pode_ver_servico(p_service_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from maintenance_services s
    where s.id = p_service_id
      and private.is_family_member(s.family_id)
      and (
        s.created_by = auth.uid()
        or private.manutencoes_compartilhadas(s.family_id)
        or exists (
          select 1 from vehicle_maintenance_services ms
          where ms.service_id = s.id
            and private.pode_ver_manutencao(ms.maintenance_id)
        )
      )
  );
$$;

revoke execute on function private.chave_do_servico(text) from public, anon;
revoke execute on function private.manutencoes_compartilhadas(uuid) from public, anon;
revoke execute on function private.veiculo_e_meu(uuid) from public, anon;
revoke execute on function private.lancei_no_veiculo(uuid) from public, anon;
revoke execute on function private.pode_lancar_no_veiculo(uuid, uuid) from public, anon;
revoke execute on function private.manutencao_ja_era_do_veiculo(uuid, uuid) from public, anon;
revoke execute on function private.lancei_a_manutencao(uuid) from public, anon;
revoke execute on function private.pode_ver_manutencao(uuid) from public, anon;
revoke execute on function private.pode_ver_servico(uuid) from public, anon;

-- O service_role grava servicos sem passar pelo RLS, mas a coluna gerada ainda chama a funcao
grant execute on function private.chave_do_servico(text) to authenticated, service_role;
grant execute on function private.manutencoes_compartilhadas(uuid) to authenticated;
grant execute on function private.veiculo_e_meu(uuid) to authenticated;
grant execute on function private.lancei_no_veiculo(uuid) to authenticated;
grant execute on function private.pode_lancar_no_veiculo(uuid, uuid) to authenticated;
grant execute on function private.manutencao_ja_era_do_veiculo(uuid, uuid) to authenticated;
grant execute on function private.lancei_a_manutencao(uuid) to authenticated;
grant execute on function private.pode_ver_manutencao(uuid) to authenticated;
grant execute on function private.pode_ver_servico(uuid) to authenticated;

-- ========== Row Level Security

alter table vehicles enable row level security;
alter table vehicle_maintenances enable row level security;
alter table maintenance_services enable row level security;
alter table vehicle_maintenance_services enable row level security;
alter table fiscal_note_items enable row level security;

-- Veiculos

create policy "members can view own or shared vehicles" on vehicles
  for select to authenticated using (
    private.is_family_member(family_id)
    and (
      created_by = (select auth.uid())
      or private.manutencoes_compartilhadas(family_id)
      or private.lancei_no_veiculo(id)
    )
  );

create policy "members can insert own vehicles" on vehicles
  for insert to authenticated
  with check (private.is_family_member(family_id) and created_by = (select auth.uid()));

create policy "members can update own vehicles" on vehicles
  for update to authenticated
  using (private.is_family_member(family_id) and created_by = (select auth.uid()))
  with check (private.is_family_member(family_id) and created_by = (select auth.uid()));

create policy "members can delete own vehicles" on vehicles
  for delete to authenticated
  using (private.is_family_member(family_id) and created_by = (select auth.uid()));

-- Manutencoes

create policy "members can view own or shared maintenances" on vehicle_maintenances
  for select to authenticated using (
    private.is_family_member(family_id)
    and (
      created_by = (select auth.uid())
      or private.manutencoes_compartilhadas(family_id)
      or private.veiculo_e_meu(vehicle_id)
    )
  );

create policy "members can insert own maintenances" on vehicle_maintenances
  for insert to authenticated
  with check (
    created_by = (select auth.uid())
    and private.pode_lancar_no_veiculo(vehicle_id, family_id)
  );

create policy "members can update own maintenances" on vehicle_maintenances
  for update to authenticated
  using (private.is_family_member(family_id) and created_by = (select auth.uid()))
  with check (
    private.is_family_member(family_id)
    and created_by = (select auth.uid())
    and (
      private.pode_lancar_no_veiculo(vehicle_id, family_id)
      or private.manutencao_ja_era_do_veiculo(id, vehicle_id)
    )
  );

create policy "members can delete own maintenances" on vehicle_maintenances
  for delete to authenticated
  using (private.is_family_member(family_id) and created_by = (select auth.uid()));

-- Servicos. Sem update nem delete de proposito, porque o nome pode estar em manutencoes de outra
-- pessoa e mudar aqui reescreveria o historico dela

create policy "members can view own or shared services" on maintenance_services
  for select to authenticated using (
    private.is_family_member(family_id)
    and (created_by = (select auth.uid()) or private.pode_ver_servico(id))
  );

create policy "members can insert own services" on maintenance_services
  for insert to authenticated
  with check (private.is_family_member(family_id) and created_by = (select auth.uid()));

-- Servicos de cada manutencao. Sem update, porque alterar a lista apaga e grava de novo

create policy "members can view services of visible maintenances" on vehicle_maintenance_services
  for select to authenticated using (private.pode_ver_manutencao(maintenance_id));

create policy "authors can insert services of own maintenances" on vehicle_maintenance_services
  for insert to authenticated
  with check (private.lancei_a_manutencao(maintenance_id) and private.pode_ver_servico(service_id));

create policy "authors can delete services of own maintenances" on vehicle_maintenance_services
  for delete to authenticated using (private.lancei_a_manutencao(maintenance_id));

-- Notas. As politicas antigas liberavam qualquer membro e passam a valer so para a nota de compra. A
-- de insert continua como estava, porque ela exige uma compra e recusa a nota de manutencao

drop policy "members can view fiscal notes" on fiscal_notes;
create policy "members can view fiscal notes" on fiscal_notes
  for select using (private.is_family_member(family_id) and purchase_id is not null);

drop policy "members can delete informed fiscal notes" on fiscal_notes;
create policy "members can delete informed fiscal notes" on fiscal_notes
  for delete using (
    private.is_family_member(family_id)
    and purchase_id is not null
    and status <> 'importada'
  );

-- Agora confere tambem que a compra apontada e da mesma familia, como o insert ja fazia. Sem isso quem
-- participa de duas casas levava a nota de uma para a compra da outra
drop policy "members can update informed fiscal notes" on fiscal_notes;
create policy "members can update informed fiscal notes" on fiscal_notes
  for update
  using (private.is_family_member(family_id) and purchase_id is not null and status <> 'importada')
  with check (
    private.is_family_member(family_id)
    and status <> 'importada'
    and exists (
      select 1 from purchases p
      where p.id = purchase_id
        and p.family_id = fiscal_notes.family_id
    )
  );

create policy "members can view notes of visible maintenances" on fiscal_notes
  for select to authenticated using (private.pode_ver_manutencao(maintenance_id));

create policy "authors can insert notes of own maintenances" on fiscal_notes
  for insert to authenticated
  with check (created_by = (select auth.uid()) and private.lancei_a_manutencao(maintenance_id));

-- Inclui a nota importada, ao contrario da compra, porque aqui ela nao mexeu no estoque. Quem anexou
-- a nota errada tira e anexa outra, por isso nao ha politica de update
create policy "authors can delete notes of own maintenances" on fiscal_notes
  for delete to authenticated using (private.lancei_a_manutencao(maintenance_id));

-- Itens da nota. A consulta em fiscal_notes passa pelo RLS dela, entao quem ve a nota ve os itens. Sem
-- update nem delete, porque sao o retrato do que a SEFAZ devolveu e saem junto com a nota

create policy "members can view items of visible notes" on fiscal_note_items
  for select to authenticated
  using (exists (select 1 from fiscal_notes n where n.id = note_id));

create policy "authors can insert items of own maintenance notes" on fiscal_note_items
  for insert to authenticated
  with check (
    exists (
      select 1 from fiscal_notes n
      where n.id = note_id
        and n.maintenance_id is not null
        and n.status = 'importada'
        and n.created_by = (select auth.uid())
    )
  );

-- ========== Gravacao atomica

-- As funcoes sao security invoker, entao o RLS de cada tabela vale como numa escrita comum.

-- Troca a lista de servicos de uma manutencao. Reaproveita o nome que a pessoa ja enxerga, primeiro o
-- dela, e so cadastra o que for novo. O mesmo nome repetido na lista entra uma vez, na primeira posicao
create or replace function private.gravar_servicos_da_manutencao(
  p_maintenance_id uuid,
  p_family_id uuid,
  p_servicos text[]
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_servico record;
  v_service_id uuid;
  v_gravados integer := 0;
begin
  delete from vehicle_maintenance_services where maintenance_id = p_maintenance_id;

  for v_servico in
    select nome, chave
    from (
      select distinct on (chave) nome, chave, ordem
      from (
        select
          btrim(regexp_replace(nome, '\s+', ' ', 'g')) as nome,
          private.chave_do_servico(nome) as chave,
          ordem
        from unnest(p_servicos) with ordinality as lista(nome, ordem)
      ) normalizados
      where chave <> ''
      order by chave, ordem
    ) unicos
    order by ordem
  loop
    if length(v_servico.nome) > 80 then
      raise exception 'O nome do serviço pode ter até 80 caracteres';
    end if;

    if not exists (
      select 1 from maintenance_services
      where family_id = p_family_id and name_key = v_servico.chave
    ) then
      insert into maintenance_services (family_id, created_by, name)
      values (p_family_id, auth.uid(), v_servico.nome)
      on conflict (family_id, created_by, name_key) do nothing;
    end if;

    select id into strict v_service_id from maintenance_services
    where family_id = p_family_id and name_key = v_servico.chave
    order by (created_by is not distinct from auth.uid()) desc, created_at, id
    limit 1;

    v_gravados := v_gravados + 1;
    insert into vehicle_maintenance_services (maintenance_id, service_id, family_id, position)
    values (p_maintenance_id, v_service_id, p_family_id, v_gravados);
  end loop;

  if v_gravados = 0 then
    raise exception 'Informe ao menos um serviço';
  end if;
end;
$$;

revoke execute on function private.gravar_servicos_da_manutencao(uuid, uuid, text[]) from public, anon;
grant execute on function private.gravar_servicos_da_manutencao(uuid, uuid, text[]) to authenticated;

-- Anexa a nota a uma manutencao de quem chama e devolve o id da nota. O formato de p_nota e de p_itens
-- e o mesmo de importar_nota_fiscal, e a nota pode vir so com o numero
create or replace function public.anexar_nota_a_manutencao(p_id uuid, p_nota jsonb, p_itens jsonb)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_manutencao vehicle_maintenances%rowtype;
  v_note_id uuid;
  v_restricao text;
begin
  if jsonb_typeof(p_itens) is distinct from 'array' then
    raise exception 'Itens da nota em formato inválido';
  end if;
  if jsonb_array_length(p_itens) > 0 and p_nota ->> 'status' is distinct from 'importada' then
    raise exception 'Só a nota importada tem itens';
  end if;

  select * into v_manutencao from vehicle_maintenances where id = p_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Manutenção não encontrada';
  end if;
  if v_manutencao.created_by is distinct from auth.uid() then
    raise exception using errcode = '42501', message = 'Somente quem lançou a manutenção pode anexar a nota';
  end if;

  begin
    insert into fiscal_notes (
      family_id, maintenance_id, access_key, model, status, uf_code, series, number,
      issuer_name, issuer_cnpj, issuer_address, issued_at, total_value, discount_value, items_count,
      payments, authorization_protocol, consultation_url, source_html, created_by
    )
    values (
      v_manutencao.family_id,
      p_id,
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
      (p_nota ->> 'total_value')::numeric,
      (p_nota ->> 'discount_value')::numeric,
      (p_nota ->> 'items_count')::integer,
      coalesce(p_nota -> 'payments', '[]'::jsonb),
      p_nota ->> 'authorization_protocol',
      p_nota ->> 'consultation_url',
      p_nota ->> 'source_html',
      auth.uid()
    )
    returning id into v_note_id;
  exception when unique_violation then
    -- A chave pode estar numa manutencao privada de outra pessoa, que uma consulta daqui nao enxerga,
    -- entao a repeticao e descoberta pela restricao e a mensagem nao diz onde a nota esta
    get stacked diagnostics v_restricao = constraint_name;
    if v_restricao = 'fiscal_notes_maintenance_id_key' then
      raise exception using errcode = '23505', message = 'Esta manutenção já tem uma nota';
    end if;
    raise exception using errcode = '23505', message = 'Esta nota já foi registrada';
  end;

  insert into fiscal_note_items (note_id, position, item_name, quantity, unit, unit_price, total_price, product_code)
  select
    v_note_id,
    ordem,
    item ->> 'name',
    (item ->> 'quantity')::numeric,
    nullif(item ->> 'unit', ''),
    (item ->> 'unit_price')::numeric,
    (item ->> 'total_price')::numeric,
    nullif(item ->> 'product_code', '')
  from jsonb_array_elements(p_itens) with ordinality as lista(item, ordem);

  return v_note_id;
end;
$$;

revoke execute on function public.anexar_nota_a_manutencao(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.anexar_nota_a_manutencao(uuid, jsonb, jsonb) to authenticated;

-- Diz so se a chave ja esta em uso na familia. A nota de uma manutencao privada nao aparece nas
-- consultas de outra pessoa, e sem esta resposta a compra seria gravada antes de o banco recusar a
-- nota. Nao diz de quem e nem onde a nota esta, e responde nulo para quem nao e da familia
create or replace function public.nota_ja_registrada(p_family_id uuid, p_chave text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case when private.is_family_member(p_family_id) then exists (
    select 1 from public.fiscal_notes
    where family_id = p_family_id and access_key = p_chave
  ) end;
$$;

revoke execute on function public.nota_ja_registrada(uuid, text) from public, anon;
grant execute on function public.nota_ja_registrada(uuid, text) to authenticated;

-- Manutencao, servicos e nota nascem juntos ou nao nascem. O id pode vir do aparelho, e quando a
-- resposta se perde e a pessoa tenta de novo, a funcao devolve a manutencao que ja foi gravada
create or replace function public.registrar_manutencao(
  p_family_id uuid,
  p_manutencao jsonb,
  p_servicos text[],
  p_nota jsonb default null,
  p_itens jsonb default '[]'::jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id uuid := coalesce((p_manutencao ->> 'id')::uuid, gen_random_uuid());
  v_vehicle_id uuid := (p_manutencao ->> 'vehicle_id')::uuid;
begin
  if exists (
    select 1 from vehicle_maintenances
    where id = v_id and family_id = p_family_id and created_by = auth.uid()
  ) then
    return v_id;
  end if;

  if not private.pode_lancar_no_veiculo(v_vehicle_id, p_family_id) then
    raise exception using errcode = 'P0002', message = 'Veículo não encontrado';
  end if;

  insert into vehicle_maintenances (id, family_id, vehicle_id, maintenance_date, value, created_by)
  values (
    v_id,
    p_family_id,
    v_vehicle_id,
    coalesce((p_manutencao ->> 'maintenance_date')::date, current_date),
    (p_manutencao ->> 'value')::numeric,
    auth.uid()
  );

  perform private.gravar_servicos_da_manutencao(v_id, p_family_id, p_servicos);

  if p_nota is not null and p_nota <> 'null'::jsonb then
    perform public.anexar_nota_a_manutencao(v_id, p_nota, p_itens);
  end if;

  return v_id;
end;
$$;

revoke execute on function public.registrar_manutencao(uuid, jsonb, text[], jsonb, jsonb) from public, anon;
grant execute on function public.registrar_manutencao(uuid, jsonb, text[], jsonb, jsonb) to authenticated;

-- Campo ausente em p_manutencao fica como esta. A lista de servicos e sempre trocada inteira
create or replace function public.atualizar_manutencao(p_id uuid, p_manutencao jsonb, p_servicos text[])
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_manutencao vehicle_maintenances%rowtype;
  v_vehicle_id uuid;
begin
  select * into v_manutencao from vehicle_maintenances where id = p_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Manutenção não encontrada';
  end if;
  if v_manutencao.created_by is distinct from auth.uid() then
    raise exception using errcode = '42501', message = 'Somente quem lançou a manutenção pode alterá-la';
  end if;

  v_vehicle_id := coalesce((p_manutencao ->> 'vehicle_id')::uuid, v_manutencao.vehicle_id);
  if v_vehicle_id <> v_manutencao.vehicle_id
     and not private.pode_lancar_no_veiculo(v_vehicle_id, v_manutencao.family_id) then
    raise exception using errcode = 'P0002', message = 'Veículo não encontrado';
  end if;

  update vehicle_maintenances
    set vehicle_id = v_vehicle_id,
        maintenance_date = coalesce((p_manutencao ->> 'maintenance_date')::date, maintenance_date),
        value = coalesce((p_manutencao ->> 'value')::numeric, value)
    where id = p_id;

  perform private.gravar_servicos_da_manutencao(p_id, v_manutencao.family_id, p_servicos);
end;
$$;

revoke execute on function public.atualizar_manutencao(uuid, jsonb, text[]) from public, anon;
grant execute on function public.atualizar_manutencao(uuid, jsonb, text[]) to authenticated;
