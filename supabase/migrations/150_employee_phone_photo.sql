-- =============================================================
-- 150_employee_phone_photo.sql
-- Contato telefônico e foto do funcionário.
--
-- Regras:
--   * telefone é opcional e guardado exatamente como foi digitado;
--   * a foto fica em um bucket PRIVADO; a tabela guarda só o caminho;
--   * URLs assinadas são geradas sob demanda e nunca persistidas;
--   * leitura/escrita exige permissão interna e respeita o escopo de empresa;
--   * a importação da folha não altera telefone nem foto já cadastrados.
-- =============================================================
begin;

alter table public.employees
  add column if not exists phone text,
  add column if not exists photo_path text;

alter table public.employees
  drop constraint if exists employees_phone_length,
  drop constraint if exists employees_photo_path_length;

alter table public.employees
  add constraint employees_phone_length
    check (phone is null or char_length(phone) <= 40),
  add constraint employees_photo_path_length
    check (photo_path is null or char_length(photo_path) <= 400);

-- -------------------------------------------------------------
-- Atualização do caminho da foto por RPC.
--
-- O cadastro manual exige `rh.employees.create`; a edição exige
-- `rh.employees.edit`. A política de UPDATE da tabela, porém, exige
-- `rh.employees.edit`. A RPC aceita qualquer uma das duas permissões
-- (sempre com `rh.employees.view`) para que o usuário que acabou de
-- cadastrar também consiga anexar a foto do novo funcionário.
-- -------------------------------------------------------------
create or replace function public.set_employee_photo_path(
  p_employee_id uuid,
  p_photo_path text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not (
    public.current_profile_has_permission('rh.employees.view')
    and not public.current_profile_is_external()
  ) then
    raise exception 'Sem permissão para alterar a foto do funcionário.';
  end if;

  if p_photo_path is not null
    and (
      btrim(p_photo_path) = ''
      or char_length(p_photo_path) > 400
      or split_part(p_photo_path, '/', 1) <> p_employee_id::text
      or array_length(string_to_array(p_photo_path, '/'), 1) <> 2
    )
  then
    raise exception 'Caminho de foto inválido.';
  end if;

  update public.employees
     set photo_path = p_photo_path,
         updated_by = auth.uid()
   where id = p_employee_id
     and public.current_profile_company_allowed(company_code)
     and (
       public.current_profile_has_permission('rh.employees.edit')
       or (
         public.current_profile_has_permission('rh.employees.create')
         and created_by = auth.uid()
       )
     );

  if not found then
    raise exception 'Funcionário não encontrado ou fora do escopo da empresa.';
  end if;
end;
$$;

revoke all on function public.set_employee_photo_path(uuid, text) from public, anon;
grant execute on function public.set_employee_photo_path(uuid, text) to authenticated, service_role;

-- -------------------------------------------------------------
-- Bucket privado das fotos.
--
-- O bloco só executa quando o schema `storage` do Supabase existe
-- (o banco de testes local aplica as migrations sem o Storage).
-- -------------------------------------------------------------
do $migration$
begin
  if to_regclass('storage.buckets') is not null
    and to_regclass('storage.objects') is not null
  then
    execute $sql$
      insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
      values (
        'employee-photos',
        'employee-photos',
        false,
        5242880,
        array['image/jpeg', 'image/png', 'image/webp']
      )
      on conflict (id) do update
        set public = false,
            file_size_limit = excluded.file_size_limit,
            allowed_mime_types = excluded.allowed_mime_types
    $sql$;

    execute 'drop policy if exists "employee_photos_select" on storage.objects';
    execute $sql$
      create policy "employee_photos_select" on storage.objects
        for select to authenticated
        using (
          bucket_id = 'employee-photos'
          and not public.current_profile_is_external()
          and (select public.current_profile_has_permission('rh.employees.view'))
          and exists (
            select 1
              from public.employees employee
             where employee.id::text = split_part(storage.objects.name, '/', 1)
               and public.current_profile_company_allowed(employee.company_code)
               and public.current_profile_can_view_employee(employee.id)
          )
        )
    $sql$;

    execute 'drop policy if exists "employee_photos_insert" on storage.objects';
    execute $sql$
      create policy "employee_photos_insert" on storage.objects
        for insert to authenticated
        with check (
          bucket_id = 'employee-photos'
          and not public.current_profile_is_external()
          and (
            exists (
              select 1
                from public.employees employee
               where employee.id::text = split_part(storage.objects.name, '/', 1)
                 and public.current_profile_company_allowed(employee.company_code)
                 and (
                   public.current_profile_has_permission('rh.employees.edit')
                   or (
                     public.current_profile_has_permission('rh.employees.create')
                     and employee.created_by = auth.uid()
                   )
                 )
            )
          )
        )
    $sql$;

    execute 'drop policy if exists "employee_photos_update" on storage.objects';
    execute $sql$
      create policy "employee_photos_update" on storage.objects
        for update to authenticated
        using (
          bucket_id = 'employee-photos'
          and not public.current_profile_is_external()
          and (
            exists (
              select 1
                from public.employees employee
               where employee.id::text = split_part(storage.objects.name, '/', 1)
                 and public.current_profile_company_allowed(employee.company_code)
                 and (
                   public.current_profile_has_permission('rh.employees.edit')
                   or (
                     public.current_profile_has_permission('rh.employees.create')
                     and employee.created_by = auth.uid()
                   )
                 )
            )
          )
        )
        with check (
          bucket_id = 'employee-photos'
          and not public.current_profile_is_external()
          and exists (
            select 1
              from public.employees employee
             where employee.id::text = split_part(storage.objects.name, '/', 1)
               and public.current_profile_company_allowed(employee.company_code)
               and (
                 public.current_profile_has_permission('rh.employees.edit')
                 or (
                   public.current_profile_has_permission('rh.employees.create')
                   and employee.created_by = auth.uid()
                 )
               )
          )
        )
    $sql$;

    execute 'drop policy if exists "employee_photos_delete" on storage.objects';
    execute $sql$
      create policy "employee_photos_delete" on storage.objects
        for delete to authenticated
        using (
          bucket_id = 'employee-photos'
          and not public.current_profile_is_external()
          and (
            exists (
              select 1
                from public.employees employee
               where employee.id::text = split_part(storage.objects.name, '/', 1)
                 and public.current_profile_company_allowed(employee.company_code)
                 and (
                   public.current_profile_has_permission('rh.employees.edit')
                   or (
                     public.current_profile_has_permission('rh.employees.create')
                     and employee.created_by = auth.uid()
                   )
                 )
            )
          )
        )
    $sql$;
  end if;
end
$migration$;

commit;
