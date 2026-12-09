-- =============================================================
-- 140_workforce_allocation_structure.sql
-- Nova estrutura de alocação de funcionários:
--   Obra (CLIENT) -> Sub-obra (LOCATION) -> Área -> Turno
--   -> Centro de trabalho -> Posição.
--
-- Regras:
--   * Estrutura PARALELA à árvore legada (`employee_allocation_nodes`).
--     Obras e sub-obras existentes são apenas referências somente leitura:
--     nenhuma linha delas é alterada ou copiada.
--   * A ordem Área -> Turno é invertida em relação à árvore antiga e um
--     novo nível (centro de trabalho) aparece entre turno e posição.
--   * Todo vínculo de funcionário é registrado em
--     `workforce_allocation_links`, que mantém o histórico (fim do vínculo
--     anterior + início do novo na mesma transação).
--   * Funcionários ativos sem posição na árvore antiga são registrados
--     explicitamente em `workforce_allocation_exceptions`; nunca são
--     considerados migrados por omissão.
--   * A árvore antiga permanece intacta até a etapa de remoção.
-- =============================================================
begin;

-- -------------------------------------------------------------
-- 1) Nova árvore (apenas Área, Turno, Centro de trabalho e Posição)
-- -------------------------------------------------------------
create table if not exists public.workforce_allocation_nodes (
  id           uuid primary key default gen_random_uuid(),
  node_type    text not null
    check (node_type in ('AREA', 'SHIFT', 'WORK_CENTER', 'POSITION')),
  parent_id    uuid references public.workforce_allocation_nodes (id) on delete restrict,
  -- Referências somente leitura à árvore antiga.
  client_id    uuid not null
    references public.employee_allocation_nodes (id) on delete restrict,
  location_id  uuid not null
    references public.employee_allocation_nodes (id) on delete restrict,
  name         text not null,
  -- 140: líder/encarregado são texto livre (não fazem parte da base de
  -- funcionários). Só existem em Área.
  leader       text,
  supervisor   text,
  -- 140: posições só podem usar cargos cadastrados para a própria obra.
  role_id      uuid references public.recruitment_approved_roles (id) on delete set null,
  active       boolean not null default true,
  sort_order   integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  created_by   uuid references public.profiles (id) on delete set null,
  updated_by   uuid references public.profiles (id) on delete set null,
  constraint workforce_allocation_nodes_name_not_blank check (btrim(name) <> ''),
  constraint workforce_allocation_nodes_name_length check (char_length(name) <= 120),
  constraint workforce_allocation_nodes_leader_length check (leader is null or char_length(leader) <= 150),
  constraint workforce_allocation_nodes_supervisor_length check (supervisor is null or char_length(supervisor) <= 150),
  constraint workforce_allocation_nodes_shape check (
    (node_type = 'AREA' and parent_id is null)
    or (node_type <> 'AREA' and parent_id is not null)
  ),
  constraint workforce_allocation_nodes_role_only_position check (
    role_id is null or node_type = 'POSITION'
  )
);

create unique index if not exists workforce_allocation_nodes_sibling_name_key
  on public.workforce_allocation_nodes (
    coalesce(parent_id, location_id),
    lower(btrim(name))
  )
  where node_type <> 'POSITION';

create index if not exists idx_workforce_allocation_nodes_parent
  on public.workforce_allocation_nodes (parent_id, sort_order, name);
create index if not exists idx_workforce_allocation_nodes_location
  on public.workforce_allocation_nodes (location_id, node_type, active);
create index if not exists idx_workforce_allocation_nodes_client
  on public.workforce_allocation_nodes (client_id, node_type, active);
create index if not exists idx_workforce_allocation_nodes_role
  on public.workforce_allocation_nodes (role_id);

drop trigger if exists workforce_allocation_nodes_set_updated_at
  on public.workforce_allocation_nodes;
create trigger workforce_allocation_nodes_set_updated_at
  before update on public.workforce_allocation_nodes
  for each row execute function public.set_updated_at();

-- Impede realocação na árvore antiga de quem já está na nova estrutura,
-- garantindo que a transferência atômica seja a única porta de entrada e que
-- não exista alocação dupla (nova + antiga).
create or replace function public.prevent_legacy_allocation_after_migration()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.allocation_position_id is not null
     and exists (
       select 1
         from public.workforce_allocation_links link
        where link.employee_id = new.id
          and link.ended_at is null
     ) then
    raise exception 'O funcionário já está alocado na nova estrutura. Use a transferência da nova estrutura.';
  end if;
  return new;
end;
$$;

drop trigger if exists employees_prevent_legacy_allocation_after_migration
  on public.employees;
create trigger employees_prevent_legacy_allocation_after_migration
  before insert or update of allocation_position_id on public.employees
  for each row execute function public.prevent_legacy_allocation_after_migration();

-- Valida a hierarquia e deriva obra/sub-obra do ancestral. A função é
-- security definer porque precisa ler referências da árvore antiga e cargos
-- mesmo quando o usuário de alocação não tem permissão de custos/recrutamento.
create or replace function public.validate_workforce_allocation_node()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_parent public.workforce_allocation_nodes%rowtype;
  v_location public.employee_allocation_nodes%rowtype;
  v_client public.employee_allocation_nodes%rowtype;
  v_role public.recruitment_approved_roles%rowtype;
begin
  new.name := btrim(new.name);
  new.leader := nullif(btrim(coalesce(new.leader, '')), '');
  new.supervisor := nullif(btrim(coalesce(new.supervisor, '')), '');

  if new.name = '' or char_length(new.name) > 120 then
    raise exception 'Informe um nome de até 120 caracteres.';
  end if;

  if tg_op = 'UPDATE' and (
    old.parent_id is distinct from new.parent_id
    or old.node_type is distinct from new.node_type
    or old.client_id is distinct from new.client_id
    or old.location_id is distinct from new.location_id
  ) then
    raise exception 'A estrutura de um item existente não pode ser alterada.';
  end if;

  if new.node_type = 'AREA' then
    if new.parent_id is not null then
      raise exception 'A área deve ser criada diretamente sob a sub-obra.';
    end if;
    if new.location_id is null then
      raise exception 'Selecione a sub-obra da área.';
    end if;

    select * into v_location
      from public.employee_allocation_nodes
     where id = new.location_id;
    if not found or v_location.node_type <> 'LOCATION' then
      raise exception 'A área deve ser vinculada a uma sub-obra.';
    end if;
    if v_location.parent_id is null then
      raise exception 'A sub-obra informada não pertence a uma obra.';
    end if;
    if tg_op = 'INSERT' and not v_location.active then
      raise exception 'Não é possível criar uma área em uma sub-obra inativa.';
    end if;

    select * into v_client
      from public.employee_allocation_nodes
     where id = v_location.parent_id;
    if not found or v_client.node_type <> 'CLIENT' then
      raise exception 'A sub-obra informada não pertence a uma obra.';
    end if;
    if tg_op = 'INSERT' and not v_client.active then
      raise exception 'Não é possível criar uma área em uma obra inativa.';
    end if;

    new.client_id := v_client.id;
    new.role_id := null;
  else
    if new.parent_id is null then
      raise exception 'Somente áreas podem ser criadas diretamente sob a sub-obra.';
    end if;

    select * into v_parent
      from public.workforce_allocation_nodes
     where id = new.parent_id;
    if not found then
      raise exception 'O item superior não existe.';
    end if;
    if tg_op = 'INSERT' and not v_parent.active then
      raise exception 'Não é possível adicionar um item sob uma estrutura inativa.';
    end if;
    if not (
      (v_parent.node_type = 'AREA' and new.node_type = 'SHIFT')
      or (v_parent.node_type = 'SHIFT' and new.node_type = 'WORK_CENTER')
      or (v_parent.node_type = 'WORK_CENTER' and new.node_type = 'POSITION')
    ) then
      raise exception 'O nível informado não pode ser criado sob este item.';
    end if;

    new.client_id := v_parent.client_id;
    new.location_id := v_parent.location_id;
    new.leader := null;
    new.supervisor := null;

    if new.node_type <> 'POSITION' then
      new.role_id := null;
    end if;
  end if;

  if new.node_type = 'POSITION' then
    if new.role_id is null then
      raise exception 'Selecione o cargo da posição.';
    end if;
    select * into v_role
      from public.recruitment_approved_roles
     where id = new.role_id;
    if not found then
      raise exception 'Cargo não encontrado.';
    end if;
    if v_role.client_id is null then
      raise exception 'O cargo deve pertencer à obra da posição.';
    end if;
    if v_role.client_id is distinct from new.client_id then
      raise exception 'O cargo pertence a outra obra.';
    end if;
    if not v_role.active then
      if tg_op = 'INSERT' then
        raise exception 'O cargo selecionado está inativo.';
      end if;
      if old.role_id is distinct from new.role_id then
        raise exception 'O cargo selecionado está inativo.';
      end if;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists workforce_allocation_nodes_validate
  on public.workforce_allocation_nodes;
create trigger workforce_allocation_nodes_validate
  before insert or update on public.workforce_allocation_nodes
  for each row execute function public.validate_workforce_allocation_node();

-- -------------------------------------------------------------
-- 2) Vínculo atual + histórico por funcionário
-- -------------------------------------------------------------
create table if not exists public.workforce_allocation_links (
  id                 uuid primary key default gen_random_uuid(),
  employee_id        uuid not null references public.employees (id) on delete cascade,
  position_id        uuid not null
    references public.workforce_allocation_nodes (id) on delete restrict,
  -- Posição da árvore antiga encerrada no momento da migração (auditoria).
  legacy_position_id uuid references public.employee_allocation_nodes (id) on delete set null,
  started_at         date not null default current_date,
  ended_at           date,
  end_reason         text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  created_by         uuid references public.profiles (id) on delete set null,
  updated_by         uuid references public.profiles (id) on delete set null,
  constraint workforce_allocation_links_period_valid check (
    ended_at is null or ended_at >= started_at
  ),
  constraint workforce_allocation_links_end_reason_not_blank check (
    ended_at is null or (end_reason is not null and btrim(end_reason) <> '')
  )
);

-- No máximo um vínculo aberto por funcionário e um ocupante por posição.
create unique index if not exists workforce_allocation_links_active_employee_key
  on public.workforce_allocation_links (employee_id)
  where ended_at is null;
create unique index if not exists workforce_allocation_links_active_position_key
  on public.workforce_allocation_links (position_id)
  where ended_at is null;

create index if not exists idx_workforce_allocation_links_employee_history
  on public.workforce_allocation_links (employee_id, started_at desc);
create index if not exists idx_workforce_allocation_links_position_history
  on public.workforce_allocation_links (position_id, started_at desc);

drop trigger if exists workforce_allocation_links_set_updated_at
  on public.workforce_allocation_links;
create trigger workforce_allocation_links_set_updated_at
  before update on public.workforce_allocation_links
  for each row execute function public.set_updated_at();

-- Demissão encerra o vínculo ativo da nova estrutura na mesma data, sem
-- deixar a posição ocupada indefinidamente. O histórico permanece.
create or replace function public.close_workforce_allocation_on_dismissal()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.dismissal_date is not null
     and old.dismissal_date is distinct from new.dismissal_date then
    update public.workforce_allocation_links
       set ended_at = greatest(current_date, started_at),
           end_reason = coalesce(nullif(btrim(end_reason), ''), 'DESMISSAO'),
           updated_by = auth.uid()
     where employee_id = new.id
       and ended_at is null;

    -- Uma exceção aberta de funcionário demitido não pode travar a
    -- conclusão da migração; ela é encerrada junto com o vínculo.
    update public.workforce_allocation_exceptions
       set status = 'RESOLVED',
           resolved_at = now(),
           resolved_by = auth.uid(),
           updated_by = auth.uid()
     where employee_id = new.id
       and status = 'OPEN';
  end if;
  return new;
end;
$$;

drop trigger if exists employees_close_workforce_allocation_on_dismissal
  on public.employees;
create trigger employees_close_workforce_allocation_on_dismissal
  after update of dismissal_date on public.employees
  for each row execute function public.close_workforce_allocation_on_dismissal();

-- -------------------------------------------------------------
-- 3) Exceções explícitas de migração
-- -------------------------------------------------------------
create table if not exists public.workforce_allocation_exceptions (
  id                   uuid primary key default gen_random_uuid(),
  employee_id          uuid not null references public.employees (id) on delete cascade,
  status               text not null default 'OPEN'
    check (status in ('OPEN', 'RESOLVED')),
  reason               text not null default 'SEM_POSICAO_ANTERIOR'
    check (reason in ('SEM_POSICAO_ANTERIOR', 'POSICAO_ANTERIOR_INVALIDA', 'OUTRO')),
  notes                text,
  resolved_position_id uuid references public.workforce_allocation_nodes (id) on delete set null,
  resolved_at          timestamptz,
  resolved_by          uuid references public.profiles (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  created_by           uuid references public.profiles (id) on delete set null,
  updated_by           uuid references public.profiles (id) on delete set null,
  constraint workforce_allocation_exceptions_notes_length check (
    notes is null or char_length(notes) <= 500
  ),
  constraint workforce_allocation_exceptions_resolution check (
    (status = 'OPEN' and resolved_at is null and resolved_position_id is null)
    or (status = 'RESOLVED' and resolved_at is not null)
  )
);

create unique index if not exists workforce_allocation_exceptions_open_employee_key
  on public.workforce_allocation_exceptions (employee_id)
  where status = 'OPEN';
create index if not exists idx_workforce_allocation_exceptions_status
  on public.workforce_allocation_exceptions (status, created_at);

drop trigger if exists workforce_allocation_exceptions_set_updated_at
  on public.workforce_allocation_exceptions;
create trigger workforce_allocation_exceptions_set_updated_at
  before update on public.workforce_allocation_exceptions
  for each row execute function public.set_updated_at();

create or replace function public.validate_workforce_allocation_exception()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_employee public.employees%rowtype;
begin
  select * into v_employee
    from public.employees
   where id = new.employee_id;
  if not found then
    raise exception 'Funcionário não encontrado.';
  end if;
  if v_employee.dismissal_date is not null then
    raise exception 'Somente funcionários ativos podem ser registrados como exceção.';
  end if;
  if v_employee.allocation_position_id is not null then
    raise exception 'O funcionário ainda possui posição na estrutura anterior.';
  end if;
  if exists (
    select 1
      from public.workforce_allocation_links link
     where link.employee_id = new.employee_id
       and link.ended_at is null
  ) then
    raise exception 'O funcionário já possui alocação na nova estrutura.';
  end if;

  new.status := 'OPEN';
  new.resolved_position_id := null;
  new.resolved_at := null;
  new.resolved_by := null;
  return new;
end;
$$;

drop trigger if exists workforce_allocation_exceptions_validate
  on public.workforce_allocation_exceptions;
create trigger workforce_allocation_exceptions_validate
  before insert on public.workforce_allocation_exceptions
  for each row execute function public.validate_workforce_allocation_exception();

-- -------------------------------------------------------------
-- 4) Operações transacionais
-- -------------------------------------------------------------

-- Inativação bloqueada enquanto houver funcionário alocado na subárvore.
create or replace function public.guard_workforce_allocation_deactivation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.active and not new.active and exists (
    with recursive descendants as (
      select id
        from public.workforce_allocation_nodes
       where id = old.id
      union all
      select child.id
        from public.workforce_allocation_nodes child
        join descendants parent on child.parent_id = parent.id
    )
    select 1
      from public.workforce_allocation_links link
      join descendants on descendants.id = link.position_id
     where link.ended_at is null
  ) then
    raise exception 'Transfira ou desaloque os funcionários antes de inativar esta estrutura.';
  end if;
  return new;
end;
$$;

drop trigger if exists workforce_allocation_nodes_guard_deactivation
  on public.workforce_allocation_nodes;
create trigger workforce_allocation_nodes_guard_deactivation
  before update of active on public.workforce_allocation_nodes
  for each row execute function public.guard_workforce_allocation_deactivation();

-- Transferência atômica: encerra o vínculo aberto, limpa a posição antiga
-- e grava o novo vínculo + histórico. Bloqueia posição ocupada.
create or replace function public.transfer_employee_workforce_allocation(
  p_employee_id uuid,
  p_position_id uuid,
  p_reason text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_employee public.employees%rowtype;
  v_position public.workforce_allocation_nodes%rowtype;
  v_current public.workforce_allocation_links%rowtype;
  v_legacy_position_id uuid;
  v_path_active boolean;
  v_link_id uuid;
  v_reason text;
begin
  if not (
    public.current_profile_has_permission('rh.allocations.assign')
    and public.current_profile_has_permission('rh.allocations.view')
  ) then
    raise exception 'Você não tem permissão para alterar alocações.';
  end if;

  if public.current_profile_is_external() then
    raise exception 'Usuários externos não podem alterar a alocação de funcionários.';
  end if;

  select * into v_employee
    from public.employees
   where id = p_employee_id
   for update;
  if not found then
    raise exception 'Funcionário não encontrado.';
  end if;
  if not public.current_profile_can_view_employee(p_employee_id) then
    raise exception 'O funcionário está fora do seu escopo de acesso.';
  end if;
  if v_employee.dismissal_date is not null then
    raise exception 'Não é possível alocar um funcionário inativo.';
  end if;

  select * into v_position
    from public.workforce_allocation_nodes
   where id = p_position_id
   for update;
  if not found or v_position.node_type <> 'POSITION' then
    raise exception 'Selecione uma posição válida.';
  end if;

  with recursive ancestors(id, parent_id, active) as (
    select id, parent_id, active
      from public.workforce_allocation_nodes
     where id = p_position_id
    union all
    select parent.id, parent.parent_id, parent.active
      from public.workforce_allocation_nodes parent
      join ancestors child on parent.id = child.parent_id
  )
  select bool_and(active) into v_path_active from ancestors;

  if not coalesce(v_path_active, false) then
    raise exception 'A posição ou um item superior está inativo.';
  end if;

  select * into v_current
    from public.workforce_allocation_links
   where employee_id = p_employee_id
     and ended_at is null
   for update;

  if found and v_current.position_id = p_position_id then
    return v_current.id;
  end if;

  if exists (
    select 1
      from public.workforce_allocation_links link
     where link.position_id = p_position_id
       and link.ended_at is null
       and link.employee_id <> p_employee_id
  ) then
    raise exception 'Esta posição já está ocupada. Escolha outra posição.';
  end if;

  v_legacy_position_id := v_employee.allocation_position_id;
  v_reason := nullif(btrim(coalesce(p_reason, '')), '');

  if found then
    update public.workforce_allocation_links
       set ended_at = current_date,
           end_reason = coalesce(v_reason, 'TRANSFERENCIA'),
           updated_by = auth.uid()
     where id = v_current.id;
  end if;

  -- Encerra a posição na árvore antiga: a partir daqui o funcionário é
  -- lido somente pela nova estrutura (sem alocação duplicada). A última
  -- posição antiga é mantida para o histórico de vagas/reposição.
  update public.employees
     set allocation_position_id = null,
         last_allocation_position_id = coalesce(last_allocation_position_id, v_legacy_position_id),
         client = null,
         location = null,
         area = null,
         shift = null,
         updated_by = auth.uid()
   where id = p_employee_id;

  insert into public.workforce_allocation_links (
    employee_id, position_id, legacy_position_id, started_at, created_by, updated_by
  ) values (
    p_employee_id, p_position_id, v_legacy_position_id, current_date, auth.uid(), auth.uid()
  )
  returning id into v_link_id;

  update public.workforce_allocation_exceptions
     set status = 'RESOLVED',
         resolved_position_id = p_position_id,
         resolved_at = now(),
         resolved_by = auth.uid(),
         updated_by = auth.uid()
   where employee_id = p_employee_id
     and status = 'OPEN';

  return v_link_id;
end;
$$;

-- Encerra a alocação atual sem transferir para outra posição.
create or replace function public.end_employee_workforce_allocation(
  p_employee_id uuid,
  p_reason text default 'DESALOCACAO'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reason text;
begin
  if not (
    public.current_profile_has_permission('rh.allocations.assign')
    and public.current_profile_has_permission('rh.allocations.view')
  ) then
    raise exception 'Você não tem permissão para alterar alocações.';
  end if;
  if public.current_profile_is_external() then
    raise exception 'Usuários externos não podem alterar a alocação de funcionários.';
  end if;

  if not public.current_profile_can_view_employee(p_employee_id) then
    raise exception 'O funcionário está fora do seu escopo de acesso.';
  end if;

  v_reason := nullif(btrim(coalesce(p_reason, '')), '');

  update public.workforce_allocation_links
     set ended_at = current_date,
         end_reason = coalesce(v_reason, 'DESALOCACAO'),
         updated_by = auth.uid()
   where employee_id = p_employee_id
     and ended_at is null;

  if not found then
    raise exception 'O funcionário não possui alocação ativa na nova estrutura.';
  end if;
end;
$$;

-- Exclusão em cascata da subárvore, bloqueada quando há vínculo ativo.
create or replace function public.delete_workforce_allocation_subtree(p_node_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_node public.workforce_allocation_nodes%rowtype;
  v_descendant record;
begin
  if not (
    public.current_profile_has_permission('rh.allocations.delete')
    and public.current_profile_has_permission('rh.allocations.view')
  ) then
    raise exception 'Você não tem permissão para excluir estrutura de alocação.';
  end if;
  if public.current_profile_is_external() then
    raise exception 'Usuários externos não podem excluir estrutura de alocação.';
  end if;

  select * into v_node
    from public.workforce_allocation_nodes
   where id = p_node_id
   for update;
  if not found then
    raise exception 'Item da estrutura não encontrado.';
  end if;

  if exists (
    with recursive subtree(id) as (
      select p_node_id
      union all
      select child.id
        from public.workforce_allocation_nodes child
        join subtree parent on child.parent_id = parent.id
    )
    select 1
      from public.workforce_allocation_links link
      join subtree on subtree.id = link.position_id
  ) then
    raise exception 'Esta estrutura possui histórico de alocação e não pode ser excluída. Inative-a para preservar o histórico.';
  end if;

  for v_descendant in
    with recursive subtree(id, depth) as (
      select p_node_id, 0
      union all
      select child.id, parent.depth + 1
        from public.workforce_allocation_nodes child
        join subtree parent on child.parent_id = parent.id
    )
    select id from subtree order by depth desc
  loop
    delete from public.workforce_allocation_nodes where id = v_descendant.id;
  end loop;
end;
$$;

revoke all on function public.transfer_employee_workforce_allocation(uuid, uuid, text)
  from public, anon;
grant execute on function public.transfer_employee_workforce_allocation(uuid, uuid, text)
  to authenticated;
revoke all on function public.end_employee_workforce_allocation(uuid, text)
  from public, anon;
grant execute on function public.end_employee_workforce_allocation(uuid, text)
  to authenticated;
revoke all on function public.delete_workforce_allocation_subtree(uuid)
  from public, anon;
grant execute on function public.delete_workforce_allocation_subtree(uuid)
  to authenticated;

-- -------------------------------------------------------------
-- 5) RLS e permissões
-- -------------------------------------------------------------
alter table public.workforce_allocation_nodes enable row level security;
alter table public.workforce_allocation_links enable row level security;
alter table public.workforce_allocation_exceptions enable row level security;

revoke all on public.workforce_allocation_nodes from public, anon, authenticated;
grant select, insert, update, delete on public.workforce_allocation_nodes to authenticated;

revoke all on public.workforce_allocation_links from public, anon, authenticated;
grant select on public.workforce_allocation_links to authenticated;

revoke all on public.workforce_allocation_exceptions from public, anon, authenticated;
grant select, insert on public.workforce_allocation_exceptions to authenticated;

drop policy if exists workforce_allocation_nodes_select on public.workforce_allocation_nodes;
create policy workforce_allocation_nodes_select on public.workforce_allocation_nodes
  for select to authenticated
  using (
    (
      public.current_profile_has_permission('rh.allocations.view')
      or (
        not public.current_profile_is_external()
        and (
          public.current_profile_has_permission('gerencial.dre.view')
          or public.current_profile_has_permission('gerencial.dre_costs.view')
        )
      )
    )
    and (
      not public.current_profile_is_external()
      or public.current_profile_can_access_node(client_id)
    )
  );

drop policy if exists workforce_allocation_nodes_insert on public.workforce_allocation_nodes;
create policy workforce_allocation_nodes_insert on public.workforce_allocation_nodes
  for insert to authenticated
  with check (
    public.current_profile_has_permission('rh.allocations.view')
    and case node_type
      when 'AREA' then public.current_profile_has_permission('rh.allocations.create_area')
      when 'SHIFT' then public.current_profile_has_permission('rh.allocations.create_shift')
      when 'WORK_CENTER' then public.current_profile_has_permission('rh.allocations.create_work_center')
      when 'POSITION' then public.current_profile_has_permission('rh.allocations.create_position')
      else false
    end
    and (
      not public.current_profile_is_external()
      or public.current_profile_can_access_node(client_id)
    )
  );

drop policy if exists workforce_allocation_nodes_update on public.workforce_allocation_nodes;
create policy workforce_allocation_nodes_update on public.workforce_allocation_nodes
  for update to authenticated
  using (
    public.current_profile_has_permission('rh.allocations.view')
    and (
      public.current_profile_has_permission('rh.allocations.edit')
      or public.current_profile_has_permission('rh.allocations.deactivate')
    )
    and not public.current_profile_is_external()
  )
  with check (
    public.current_profile_has_permission('rh.allocations.view')
    and (
      public.current_profile_has_permission('rh.allocations.edit')
      or public.current_profile_has_permission('rh.allocations.deactivate')
    )
    and not public.current_profile_is_external()
  );

drop policy if exists workforce_allocation_nodes_delete on public.workforce_allocation_nodes;
create policy workforce_allocation_nodes_delete on public.workforce_allocation_nodes
  for delete to authenticated
  using (
    public.current_profile_has_permission('rh.allocations.view')
    and public.current_profile_has_permission('rh.allocations.delete')
    and not public.current_profile_is_external()
  );

drop policy if exists workforce_allocation_links_select on public.workforce_allocation_links;
create policy workforce_allocation_links_select on public.workforce_allocation_links
  for select to authenticated
  using (
    (
      public.current_profile_has_permission('rh.allocations.view')
      or (
        not public.current_profile_is_external()
        and (
          public.current_profile_has_permission('gerencial.dre.view')
          or public.current_profile_has_permission('gerencial.dre_costs.view')
        )
      )
    )
    and (
      not public.current_profile_is_external()
      or public.current_profile_can_view_employee(employee_id)
    )
  );

drop policy if exists workforce_allocation_exceptions_select
  on public.workforce_allocation_exceptions;
create policy workforce_allocation_exceptions_select
  on public.workforce_allocation_exceptions
  for select to authenticated
  using (
    public.current_profile_has_permission('rh.allocations.manage_exceptions')
    and public.current_profile_has_permission('rh.allocations.view')
    and not public.current_profile_is_external()
    and public.current_profile_can_view_employee(employee_id)
  );

drop policy if exists workforce_allocation_exceptions_insert
  on public.workforce_allocation_exceptions;
create policy workforce_allocation_exceptions_insert
  on public.workforce_allocation_exceptions
  for insert to authenticated
  with check (
    public.current_profile_has_permission('rh.allocations.manage_exceptions')
    and public.current_profile_has_permission('rh.allocations.view')
    and not public.current_profile_is_external()
    and public.current_profile_can_view_employee(employee_id)
  );

-- A RLS não distingue colunas no UPDATE: a trigger garante que edição e
-- inativação usem a permissão correta.
create or replace function public.enforce_workforce_allocation_update_permission()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_edit_changed boolean;
  v_active_changed boolean;
begin
  v_edit_changed :=
    old.name is distinct from new.name
    or old.leader is distinct from new.leader
    or old.supervisor is distinct from new.supervisor
    or old.role_id is distinct from new.role_id
    or old.sort_order is distinct from new.sort_order;
  v_active_changed := old.active is distinct from new.active;

  if v_edit_changed and not (
    public.current_profile_has_permission('rh.allocations.edit')
    and public.current_profile_has_permission('rh.allocations.view')
  ) then
    raise exception 'Você não tem permissão para editar este item da estrutura.';
  end if;
  if v_active_changed and not (
    public.current_profile_has_permission('rh.allocations.deactivate')
    and public.current_profile_has_permission('rh.allocations.view')
  ) then
    raise exception 'Você não tem permissão para alterar o status deste item da estrutura.';
  end if;
  return new;
end;
$$;

drop trigger if exists workforce_allocation_nodes_enforce_update_permission
  on public.workforce_allocation_nodes;
create trigger workforce_allocation_nodes_enforce_update_permission
  before update on public.workforce_allocation_nodes
  for each row execute function public.enforce_workforce_allocation_update_permission();

-- Opções de cargo para a tela de alocação: expõe apenas id/nome/nível,
-- sem salário nem dados financeiros. O acesso continua restrito à obra.
create or replace view public.workforce_allocation_role_options as
  select
    role.id,
    role.client_id,
    role.name,
    role.level,
    role.active
  from public.recruitment_approved_roles role
  where role.client_id is not null
    and public.current_profile_has_permission('rh.allocations.view')
    and (
      not public.current_profile_is_external()
      or public.current_profile_can_access_node(role.client_id)
    );

revoke all on public.workforce_allocation_role_options from public, anon;
grant select on public.workforce_allocation_role_options to authenticated;

-- -------------------------------------------------------------
-- 6) Novas chaves de permissão
-- -------------------------------------------------------------
insert into public.access_profile_permissions (access_profile_id, permission_key)
select access.id, permission.permission_key
  from public.access_profiles access
  join (
    values
      ('ADMIN', 'rh.allocations.create_work_center'),
      ('ADMIN', 'rh.allocations.manage_exceptions'),
      ('GESTOR', 'rh.allocations.create_work_center'),
      ('GESTOR', 'rh.allocations.manage_exceptions')
  ) as permission(role_key, permission_key)
    on permission.role_key = access.role_key
on conflict (access_profile_id, permission_key) do nothing;

-- Usuários externos continuam podendo criar níveis da própria operação,
-- agora incluindo o centro de trabalho. Exceções de migração são internas.
create or replace function public.current_profile_has_permission(p_key text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select
      (
        profile.role = 'ADMIN'
        or coalesce(
          (select override.allowed
             from public.user_permission_overrides override
            where override.profile_id = profile.id
              and override.permission_key = p_key),
          exists (
            select 1
              from public.access_profile_permissions permission
             where permission.access_profile_id = profile.access_profile_id
               and permission.permission_key = p_key
          ),
          false
        )
      )
      and (p_key not in ('users.manage', 'settings.manage') or profile.role = 'ADMIN')
    from public.profiles profile
    where profile.id = auth.uid()
      and profile.active
  ), false)
  and (
    not public.current_profile_is_external()
    or p_key in (
      'rh.employees.view',
      'rh.allocations.view',
      'rh.allocations.create_location',
      'rh.allocations.create_shift',
      'rh.allocations.create_area',
      'rh.allocations.create_work_center',
      'rh.allocations.create_position',
      'rh.recruitment.view'
    )
  );
$$;

revoke all on function public.current_profile_has_permission(text) from public, anon;
grant execute on function public.current_profile_has_permission(text) to authenticated;

-- Usuários externos também reconhecem o funcionário transferido para a
-- nova estrutura (o vínculo antigo deixa de existir no cadastro).
create or replace function public.current_profile_can_view_employee(p_employee_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.employees employee
     where employee.id = p_employee_id
       and (
         (
           not public.current_profile_is_external()
           and (
             public.is_admin()
             or public.current_profile_company_allowed(employee.company_code)
           )
         )
         or (
           public.current_profile_is_external()
           and (
             (
               employee.allocation_position_id is not null
               and public.current_profile_can_access_node(employee.allocation_position_id)
             )
             or exists (
               select 1
                 from public.workforce_allocation_links link
                 join public.workforce_allocation_nodes position
                   on position.id = link.position_id
                where link.employee_id = employee.id
                  and link.ended_at is null
                  and public.current_profile_can_access_node(position.client_id)
             )
             or exists (
               select 1
                 from public.profile_client_access access
                 join public.employee_allocation_nodes client
                   on client.id = access.client_node_id
                  and client.node_type = 'CLIENT'
                  and client.parent_id is null
                 cross join lateral (
                   select
                     public.normalize_client_reference(client.name) as full_name,
                     public.normalize_client_reference(
                       regexp_replace(
                         client.name,
                         '[[:space:]]*[-–—/|,;][[:space:]]*.*$',
                         ''
                       )
                     ) as brand_name
                 ) client_ref
                where access.profile_id = auth.uid()
                  and employee.registered_client is not null
                  and (
                    (
                      client_ref.full_name <> ''
                      and position(
                        client_ref.full_name
                        in public.normalize_client_reference(employee.registered_client)
                      ) > 0
                    )
                    or (
                      length(client_ref.brand_name) >= 3
                      and position(
                        client_ref.brand_name
                        in public.normalize_client_reference(employee.registered_client)
                      ) > 0
                    )
                  )
             )
           )
         )
       )
  );
$$;

revoke all on function public.current_profile_can_view_employee(uuid) from public, anon;
grant execute on function public.current_profile_can_view_employee(uuid) to authenticated;

commit;
