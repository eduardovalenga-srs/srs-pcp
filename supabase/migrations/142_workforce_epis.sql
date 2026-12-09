begin;

create table if not exists public.workforce_epis (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  ca text not null,
  estimated_value numeric(14, 2),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  constraint workforce_epis_name_not_blank check (btrim(name) <> ''),
  constraint workforce_epis_ca_not_blank check (btrim(ca) <> ''),
  constraint workforce_epis_value_non_negative check (estimated_value is null or estimated_value >= 0)
);

create unique index if not exists workforce_epis_name_ca_key
  on public.workforce_epis (lower(btrim(name)), lower(btrim(ca)));
create index if not exists idx_workforce_epis_active_name
  on public.workforce_epis (active, lower(name));

drop trigger if exists workforce_epis_set_updated_at on public.workforce_epis;
create trigger workforce_epis_set_updated_at
  before update on public.workforce_epis
  for each row execute function public.set_updated_at();

create table if not exists public.workforce_role_epis (
  id uuid primary key default gen_random_uuid(),
  role_id uuid not null references public.workforce_allocation_roles(id) on delete cascade,
  epi_id uuid not null references public.workforce_epis(id) on delete restrict,
  replacement_frequency text not null
    check (replacement_frequency in ('DIARIA', 'SEMANAL', 'MENSAL', 'TRIMESTRAL', 'SEMESTRAL')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  constraint workforce_role_epis_role_epi_key unique (role_id, epi_id)
);

create index if not exists idx_workforce_role_epis_epi
  on public.workforce_role_epis (epi_id);

drop trigger if exists workforce_role_epis_set_updated_at on public.workforce_role_epis;
create trigger workforce_role_epis_set_updated_at
  before update on public.workforce_role_epis
  for each row execute function public.set_updated_at();

alter table public.workforce_epis enable row level security;
alter table public.workforce_role_epis enable row level security;

revoke all on public.workforce_epis, public.workforce_role_epis
  from public, anon, authenticated;
grant select, insert, update, delete on public.workforce_epis,
  public.workforce_role_epis to authenticated;

create policy workforce_epis_select on public.workforce_epis
  for select to authenticated using (
    public.current_profile_has_permission('rh.epis.view')
    or (
      not public.current_profile_is_external()
      and public.current_profile_has_permission('gerencial.dre_costs.view')
    )
  );
create policy workforce_epis_insert on public.workforce_epis
  for insert to authenticated with check (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.epis.view')
    and public.current_profile_has_permission('rh.epis.manage')
  );
create policy workforce_epis_update on public.workforce_epis
  for update to authenticated using (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.epis.view')
    and public.current_profile_has_permission('rh.epis.manage')
  ) with check (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.epis.view')
    and public.current_profile_has_permission('rh.epis.manage')
  );
create policy workforce_epis_delete on public.workforce_epis
  for delete to authenticated using (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.epis.view')
    and public.current_profile_has_permission('rh.epis.manage')
  );

-- EPI managers need to browse the independent work and role catalogs even
-- when they are not otherwise granted access to allocation management.
drop policy if exists workforce_allocation_works_select on public.workforce_allocation_works;
create policy workforce_allocation_works_select on public.workforce_allocation_works
  for select to authenticated using (
    (
      public.current_profile_has_permission('rh.allocations.view')
      or public.current_profile_has_permission('rh.epis.view')
      or (
        not public.current_profile_is_external()
        and (
          public.current_profile_has_permission('gerencial.dre.view')
          or public.current_profile_has_permission('gerencial.dre_costs.view')
        )
      )
    )
    and public.current_profile_can_access_workforce_work(id)
  );

drop policy if exists workforce_allocation_roles_select on public.workforce_allocation_roles;
create policy workforce_allocation_roles_select on public.workforce_allocation_roles
  for select to authenticated using (
    (
      public.current_profile_has_permission('rh.cargos.view')
      or public.current_profile_has_permission('rh.epis.view')
      or (
        not public.current_profile_is_external()
        and (
          public.current_profile_has_permission('gerencial.dre.view')
          or public.current_profile_has_permission('gerencial.dre_costs.view')
        )
      )
    )
    and public.current_profile_can_access_workforce_work(work_id)
  );

create policy workforce_role_epis_select on public.workforce_role_epis
  for select to authenticated using (
    (
      public.current_profile_has_permission('rh.epis.view')
      or (
        not public.current_profile_is_external()
        and public.current_profile_has_permission('gerencial.dre_costs.view')
      )
    )
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_epis.role_id
         and public.current_profile_can_access_workforce_work(role.work_id)
    )
  );
create policy workforce_role_epis_insert on public.workforce_role_epis
  for insert to authenticated with check (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.epis.view')
    and public.current_profile_has_permission('rh.epis.manage')
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_epis.role_id
         and role.active
         and public.current_profile_can_access_workforce_work(role.work_id)
    )
  );
create policy workforce_role_epis_update on public.workforce_role_epis
  for update to authenticated using (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.epis.view')
    and public.current_profile_has_permission('rh.epis.manage')
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_epis.role_id
         and public.current_profile_can_access_workforce_work(role.work_id)
    )
  ) with check (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.epis.view')
    and public.current_profile_has_permission('rh.epis.manage')
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_epis.role_id
         and role.active
         and public.current_profile_can_access_workforce_work(role.work_id)
    )
  );
create policy workforce_role_epis_delete on public.workforce_role_epis
  for delete to authenticated using (
    not public.current_profile_is_external()
    and public.current_profile_has_permission('rh.epis.view')
    and public.current_profile_has_permission('rh.epis.manage')
    and exists (
      select 1
        from public.workforce_allocation_roles role
       where role.id = workforce_role_epis.role_id
         and public.current_profile_can_access_workforce_work(role.work_id)
    )
  );

-- A single transaction replaces the complete EPI list configured for a role.
create or replace function public.save_workforce_role_epis(
  p_role_id uuid,
  p_items jsonb
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  delete from public.workforce_role_epis
   where role_id = p_role_id;

  insert into public.workforce_role_epis (
    role_id, epi_id, replacement_frequency, created_by, updated_by
  )
  select
    p_role_id,
    item.epi_id,
    item.replacement_frequency,
    auth.uid(),
    auth.uid()
  from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb))
    as item(epi_id uuid, replacement_frequency text);
end;
$$;
revoke all on function public.save_workforce_role_epis(uuid, jsonb) from public, anon;
grant execute on function public.save_workforce_role_epis(uuid, jsonb) to authenticated;

-- Starting catalog transcribed from the PDF in public/. It lists inventory and
-- CA only, so estimated_value intentionally remains null until reviewed.
insert into public.workforce_epis (name, ca) values
  ('ABAFADOR CONCHA', '33135'),
  ('APITO', 'NA'),
  ('AVENTAL DE RASPA', '42248'),
  ('AVENTAL DE RASPA HIGIENIZADO', 'NA'),
  ('BLUSÃO DE RASPA', '44794'),
  ('BLUSÃO DE RASPA HIGIENIZADO', 'NA'),
  ('BOTA HIGIENIZADA 34', 'NA'),
  ('BOTA HIGIENIZADA 35', 'NA'),
  ('BOTA HIGIENIZADA 38', 'NA'),
  ('BOTA HIGIENIZADA 42', 'NA'),
  ('BOTA HIGIENIZADA 43', 'NA'),
  ('BOTA HIGIENIZADA 44', 'NA'),
  ('BOTA N° 34', 'DIVERSOS'),
  ('BOTA N° 36', '42130'),
  ('BOTA N° 38', '42130'),
  ('BOTA N° 39', '42130'),
  ('BOTA N° 40', '42130'),
  ('BOTA N° 41', '42130'),
  ('BOTA N° 42', '42130'),
  ('BOTA N° 43', '42130'),
  ('BOTA N° 44', 'DIVERSOS'),
  ('BOTA N° 45', 'DIVERSOS'),
  ('BOTA N° 46', 'DIVERSOS'),
  ('BOTA PVC 38', '422914'),
  ('BOTA PVC 39', 'N/A'),
  ('BOTA PVC 40', '35400'),
  ('BOTA PVC 40', 'N/A'),
  ('BOTA PVC 41', '35400'),
  ('BOTA PVC 43', '35400'),
  ('BOTA PVC HIG N° 44', 'NA'),
  ('BOTA PVC N° 42', 'DIVERSOS'),
  ('BOTA PVC N° 45', 'NA'),
  ('BOTA SEGURANÇA 46 HIG.', 'N/A'),
  ('CALÇA CAPA DE CHUVA HIG', 'NA'),
  ('CALÇA EG', 'NA'),
  ('CALÇA G', 'NA'),
  ('CALÇA GG', 'NA'),
  ('CALÇA HIG.GG', 'NA'),
  ('CALÇA HIGIENIZADA M', 'N/A'),
  ('CALÇA M', 'NA'),
  ('CALÇA M ELÉTRICA', 'NA'),
  ('CALÇA P', 'NA'),
  ('CALÇA XXG', 'N/A'),
  ('CAMISA BRIM G', 'NA'),
  ('CAMISA BRIM GG', 'NA'),
  ('CAMISA BRIM HIG.G', 'NA'),
  ('CAMISA BRIM HIG.GG', 'NA'),
  ('CAMISA BRIM XGG', 'NA'),
  ('CAMISETA G', 'NA'),
  ('CAMISETA GG', 'NA'),
  ('CAMISETA HIG.G', 'NA'),
  ('CAMISETA HIG.REFL G', 'NA'),
  ('CAMISETA HIG.REFL. G/EXG', 'NA'),
  ('CAMISETA HIGIENIZADA M', 'NA'),
  ('CAMISETA HIGIENIZADA P', 'NA'),
  ('CAMISETA HIGIENIZADA REFL.M', 'NA'),
  ('CAMISETA HIGIENIZADA REFL.P', 'NA'),
  ('CAMISETA M', 'NA'),
  ('CAMISETA P', 'NA'),
  ('CAMISETA XG', 'N/A'),
  ('CAPACETE AMARELO', '12389'),
  ('CAPACETE AMARELO HIG', '34414'),
  ('CAPACETE BRANCO', '34414'),
  ('CAPACETE BRANCO HIG', '34414'),
  ('CAPACETE CINZA', '34414'),
  ('CAPACETE CINZA HIG.', 'NA'),
  ('CAPACETE VERDE', '12389'),
  ('CAPACETE VERDE', '12354'),
  ('CAPACETE VERDE HIG.', 'NA'),
  ('CAPACETE VERMELHO', '12354'),
  ('CAPACETE VERMELHO HIG.', 'NA'),
  ('CARNEIRA', '12354'),
  ('CARTUCHO 48816', '48816'),
  ('CONJUNTO CAPA DE CHUVA', 'SEM CA'),
  ('FACIAL BOLHA VERDE', '46083'),
  ('FILTRO CONTRA VAPORES P2S', 'SEM CA'),
  ('FILTRO MECANICO 2078 -3M', '4115'),
  ('GUARDA CHUVA', 'SEM CA'),
  ('JALECO G', 'NA'),
  ('JALECO GG', 'NA'),
  ('JALECO GG HIG.', 'N/A'),
  ('JALECO M', 'NA'),
  ('JALECO P', 'NA'),
  ('JAQUETA CAPA DE CHUVA', 'SEM CA'),
  ('LUVA DE RASPA FORRADA', '46315'),
  ('LUVA DE RASPA KEVLAR', '28750'),
  ('LUVA GORILA', '38257'),
  ('LUVA NEOPRENE', '46919'),
  ('LUVA NITRIL FULL', '25280'),
  ('LUVA NITRIL HANDEX', '49892'),
  ('LUVA RUBBER', '34370'),
  ('LUVA TATIL', '46932'),
  ('LUVA VAQUETA', '46958'),
  ('LUVA VAQUETA MISTA 20 CM', '43311'),
  ('MACACÃO TAYVEC BRANCO', '36783'),
  ('MASCARA DE SOLDA', 'NA'),
  ('MASCARA PFF2', '43742'),
  ('MASCARA RESP. SEMI-FACIAL', '4115'),
  ('ÓCULO ESCURO', '10346'),
  ('ÓCULOS AMARELO', '11268'),
  ('ÓCULOS DE SOBREPOR', '10344'),
  ('ÓCULOS INCOLOR', '11268 E 48017'),
  ('PROTETOR AURICULAR', '49710 E 28534'),
  ('PROTETOR SOLAR 1 L', 'N/A'),
  ('SLOT PARA MASCARA', 'SEM CA'),
  ('SUPORTE', 'SEM CA'),
  ('TOUCA ÁRABE', 'NA'),
  ('TOUCA ÁRABE HIG.', 'N/A'),
  ('TRENA 3M', 'NS'),
  ('TRENA 5M', 'NA'),
  ('VISEIRA', 'NA')
on conflict do nothing;

commit;
