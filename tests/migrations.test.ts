import { readFileSync } from "node:fs";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PGlite } from "@electric-sql/pglite";

import { asSuperUser, asUser, createTestDatabase, createUser } from "./helpers/test-db";

let db: PGlite;
let close: () => Promise<void>;

const PROCESS_CODES = [
  "LASER",
  "DB_CH",
  "SERRA",
  "DB_TB",
  "PUNC",
  "METALEIRA",
  "FICEP",
  "KIT",
  "PRE_MTG",
  "SOLDA",
  "ACAB",
  "QUALITY",
  "EXP",
];

beforeAll(async () => {
  const created = await createTestDatabase();
  db = created.db;
  close = created.close;
});

afterAll(async () => {
  await close();
});

async function tableExists(name: string): Promise<boolean> {
  const { rows } = await db.query<{ exists: boolean }>(
    `select exists (
       select 1 from information_schema.tables
       where table_schema = 'public' and table_name = $1
     ) as exists`,
    [name],
  );
  return Boolean(rows[0]?.exists);
}

describe("migrations", () => {
  it("167 calcula EXP em lote sobre candidatos e limita processos aos itens raiz", async () => {
    await asSuperUser(db);
    const { rows } = await db.query<{ definition: string }>(
      `select pg_get_functiondef(
         'public.get_production_rows(text,text,text,text,text,date,text,text,integer,integer,text,text,text,text,text,numeric,numeric,numeric,numeric,date,date,integer,text)'::regprocedure
       ) as definition`,
    );
    const definition = rows[0]?.definition ?? "";

    expect(definition).toContain("public.order_exp_concluded_bulk(");
    expect(definition).not.toContain("public.order_exp_concluded(");
    expect(definition).toContain("scope_oi.parent_order_item_id is null");
    expect(definition).toContain("from candidate_rows candidate");
  });

  it("163/176 mantêm opções de cargo seguras no contexto do usuário", async () => {
    await asSuperUser(db);

    const { rows: viewRows } = await db.query<{ reloptions: string[] | null }>(
      `select reloptions
         from pg_class relation
         join pg_namespace schema on schema.oid = relation.relnamespace
        where schema.nspname = 'public'
          and relation.relname = 'workforce_allocation_role_options'`,
    );
    expect(viewRows[0]?.reloptions).toContain("security_invoker=true");

    const { rows: workRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_works (name)
       values ('Opções de cargo seguras 163')
       returning id`,
    );
    const workId = workRows[0]?.id as string;
    const { rows: roleRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_roles
         (work_id, name, level, base_salary)
       values ($1, 'Cargo visível 163', 'Nível 1', 9876.54)
       returning id`,
      [workId],
    );
    const roleId = roleRows[0]?.id as string;
    const allocationOnlyUser = await createUser(db, "allocation-only-163@test.local", "VISUALIZADOR");

    await db.query(
      `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
       values
         ($1, 'rh.allocations.view', true),
         ($1, 'rh.cargos.view', false)`,
      [allocationOnlyUser],
    );

    await asUser(db, "authenticated", allocationOnlyUser);
    const { rows: roleOptions } = await db.query<{
      id: string;
      name: string;
      base_salary?: number;
    }>(
      `select id, name
         from public.workforce_allocation_role_options
        where id = $1`,
      [roleId],
    );
    expect(roleOptions).toEqual([{ id: roleId, name: "Cargo visível 163" }]);

    const { rows: directRoleRows } = await db.query<{ id: string; base_salary: number }>(
      `select id, base_salary
         from public.workforce_allocation_roles
        where id = $1`,
      [roleId],
    );
    expect(directRoleRows).toHaveLength(0);

    await asSuperUser(db);
  });

  it("162 cobre a agregação de romaneios confirmados usada na produção", async () => {
    await asSuperUser(db);
    const { rows } = await db.query<{ indexname: string; indexdef: string }>(
      `select indexname, indexdef
         from pg_indexes
        where schemaname = 'public'
          and indexname in (
            'idx_romaneios_confirmed_id',
            'idx_romaneio_items_shipped_aggregate',
            'idx_production_processes_process_item_state'
          )`,
    );
    const indexes = new Map(rows.map((row) => [row.indexname, row.indexdef]));

    expect(indexes.get("idx_romaneios_confirmed_id")).toContain("WHERE (status = 'CONFIRMADO'::text)");
    expect(indexes.get("idx_romaneio_items_shipped_aggregate")).toContain(
      "(romaneio_id, order_item_id) INCLUDE (quantity)",
    );
    expect(indexes.get("idx_production_processes_process_item_state")).toContain(
      "(process_id, order_item_id) INCLUDE (status, completed_at)",
    );
  });

  it("132 limita as telas de fábrica às OFs abertas por padrão", async () => {
    await asSuperUser(db);
    const { rows } = await db.query<{ proname: string; definition: string }>(
      `select p.proname, pg_get_functiondef(p.oid) as definition
         from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public'
          and p.proname in (
            'get_production_rows',
            'get_child_item_groups',
            'get_child_items_totals',
            'get_child_item_groups_page',
            'get_child_items_kit_overdue_totals'
          )`,
    );
    const byName = new Map(rows.map((row) => [row.proname, row.definition]));
    expect(byName.get("get_production_rows")).toContain("o.status in ('PLANEJADO', 'EM_PRODUCAO')");
    expect(byName.get("get_production_rows")).toContain("$2 = '__ALL__'");
    expect(byName.get("get_production_rows")).toContain("scope_oi.id = pp.order_item_id");
    expect(byName.get("get_production_rows")).toContain("scope_ship_o.status");
    for (const name of [
      "get_child_item_groups",
      "get_child_items_totals",
      "get_child_item_groups_page",
      "get_child_items_kit_overdue_totals",
    ]) {
      expect(byName.get(name), name).toContain("o.status in ('PLANEJADO', 'EM_PRODUCAO')");
    }
    expect(byName.get("get_child_item_groups")).toContain("scope_parent_o.status");
    expect(byName.get("get_child_items_totals")).toContain("scope_parent_o.status");
    expect(byName.get("get_child_item_groups")).toContain("selected_process.code = 'EXP'");
    expect(byName.get("get_child_items_totals")).toContain("selected_process.code = 'EXP'");
  });

  it("cria todas as tabelas do schema", async () => {
    for (const table of [
      "profiles",
      "orders",
      "order_items",
      "processes",
      "production_processes",
      "production_events",
      "employees",
      "recruitment_vacancies",
      "recruitment_candidates",
      "legacy_allocation_archive",
      "workforce_allocation_works",
      "workforce_allocation_subworks",
      "workforce_allocation_nodes",
      "workforce_allocation_links",
      "workforce_allocation_roles",
      "profile_workforce_allocation_work_access",
      "import_batches",
      "import_errors",
      "product_groups",
      "product_group_process_capacities",
      "product_group_items",
      "product_group_item_process_capacities",
      "order_process_schedules",
      "process_schedule_settings",
      "workforce_allocation_simulations",
      "workforce_allocation_simulation_subworks",
      "workforce_allocation_simulation_nodes",
      "workforce_allocation_simulation_assignments",
    ]) {
      expect(await tableExists(table), `tabela ${table}`).toBe(true);
    }
    expect(await tableExists("employee_allocation_nodes")).toBe(false);
    expect(await tableExists("recruitment_approved_roles")).toBe(false);
  });

  it("111 adiciona o campo de entrevistador ao agendamento de candidatos", async () => {
    const { rows } = await db.query<{ exists: boolean }>(
      `select exists (
         select 1
           from information_schema.columns
          where table_schema = 'public'
            and table_name = 'recruitment_candidates'
            and column_name = 'interviewer_name'
       ) as exists`,
    );
    expect(rows[0]?.exists).toBe(true);
  });

  it("150 adiciona telefone e caminho da foto como dados opcionais", async () => {
    const { rows } = await db.query<{ column_name: string; is_nullable: string }>(
      `select column_name, is_nullable
         from information_schema.columns
        where table_schema = 'public'
          and table_name = 'employees'
          and column_name in ('phone', 'photo_path')
        order by column_name`,
    );

    expect(rows).toEqual([
      { column_name: "phone", is_nullable: "YES" },
      { column_name: "photo_path", is_nullable: "YES" },
    ]);

    const { rows: functionRows } = await db.query<{ definition: string }>(
      `select pg_get_functiondef('public.set_employee_photo_path(uuid,text)'::regprocedure) as definition`,
    );
    expect(functionRows[0]?.definition).toContain("rh.employees.edit");
    expect(functionRows[0]?.definition).toContain("rh.employees.create");
    expect(functionRows[0]?.definition).toContain("current_profile_company_allowed");

    // O esquema de teste não traz Supabase Storage. Simule suas tabelas e
    // reaplique a migration idempotente para validar o SQL das políticas.
    await db.exec(`
      create schema storage;
      create table storage.buckets (
        id text primary key,
        name text not null,
        public boolean not null default false,
        file_size_limit bigint,
        allowed_mime_types text[]
      );
      create table storage.objects (
        id uuid primary key default gen_random_uuid(),
        bucket_id text not null,
        name text not null
      );
      alter table storage.objects enable row level security;
    `);
    await db.exec(
      readFileSync(
        path.join(process.cwd(), "supabase", "migrations", "150_employee_phone_photo.sql"),
        "utf8",
      ),
    );

    const { rows: bucketRows } = await db.query<{
      id: string;
      public: boolean;
      file_size_limit: number;
      allowed_mime_types: string[];
    }>(
      `select id, public, file_size_limit, allowed_mime_types
         from storage.buckets
        where id = 'employee-photos'`,
    );
    expect(bucketRows).toEqual([
      {
        id: "employee-photos",
        public: false,
        file_size_limit: 5242880,
        allowed_mime_types: ["image/jpeg", "image/png", "image/webp"],
      },
    ]);

    const { rows: policies } = await db.query<{ policyname: string; cmd: string }>(
      `select policyname, cmd
         from pg_policies
        where schemaname = 'storage'
          and tablename = 'objects'
        order by policyname`,
    );
    expect(policies).toEqual([
      { policyname: "employee_photos_delete", cmd: "DELETE" },
      { policyname: "employee_photos_insert", cmd: "INSERT" },
      { policyname: "employee_photos_select", cmd: "SELECT" },
      { policyname: "employee_photos_update", cmd: "UPDATE" },
    ]);
  });

  it("112 reabre a vaga quando todos os candidatos são reprovados e preserva o histórico", async () => {
    await asSuperUser(db);
    const { rows: works } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_works (name)
       values ('Work vacancy reopen') returning id`,
    );
    const { rows: subworks } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_subworks (work_id, name)
       values ($1, 'Subwork vacancy reopen') returning id`,
      [works[0]?.id],
    );
    const { rows: roles } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_roles (work_id, name, level)
       values ($1, 'Role vacancy reopen', 'I') returning id`,
      [works[0]?.id],
    );
    const { rows: vacancies } = await db.query<{ id: string }>(
      `insert into public.recruitment_vacancies (
         title, customer, department, workforce_work_id, workforce_subwork_id,
         workforce_role_id, status
       )
       values ('Vaga para reabertura automática', 'Work vacancy reopen', 'Produção',
               $1, $2, $3, 'ENTREVISTA')
       returning id`,
      [works[0]?.id, subworks[0]?.id, roles[0]?.id],
    );
    const vacancyId = vacancies[0]?.id as string;
    const { rows: candidates } = await db.query<{ id: string }>(
      `insert into public.recruitment_candidates (vacancy_id, name, stage)
       values ($1, 'Candidato reprovado primeiro', 'TRIAGEM'),
              ($1, 'Candidato ainda em processo', 'TRIAGEM')
       returning id`,
      [vacancyId],
    );
    const rejectedCandidateId = candidates[0]?.id as string;
    const remainingCandidateId = candidates[1]?.id as string;
    await db.query(
      `update public.recruitment_vacancies
          set selected_candidate_id = $2
        where id = $1`,
      [vacancyId, remainingCandidateId],
    );

    await db.query(
      `update public.recruitment_candidates
          set stage = 'REPROVADO'
        where id = $1`,
      [rejectedCandidateId],
    );
    const { rows: notYetReopened } = await db.query<{ status: string }>(
      `select status from public.recruitment_vacancies where id = $1`,
      [vacancyId],
    );
    expect(notYetReopened[0]?.status).toBe("ENTREVISTA");

    await db.query(
      `update public.recruitment_candidates
          set stage = 'REPROVADO'
        where id = $1`,
      [remainingCandidateId],
    );

    const { rows: reopenedVacancy } = await db.query<{
      status: string;
      selected_candidate_id: string | null;
    }>(
      `select status, selected_candidate_id
         from public.recruitment_vacancies
        where id = $1`,
      [vacancyId],
    );
    expect(reopenedVacancy[0]).toEqual({
      status: "VAGAS_ABERTAS",
      selected_candidate_id: null,
    });
    const { rows: preservedCandidates } = await db.query<{
      count: number;
      rejected_count: number;
    }>(
      `select count(*)::int as count,
              count(*) filter (where stage = 'REPROVADO')::int as rejected_count
         from public.recruitment_candidates
        where vacancy_id = $1`,
      [vacancyId],
    );
    expect(preservedCandidates[0]).toEqual({ count: 2, rejected_count: 2 });
    expect(rejectedCandidateId).toBeTruthy();

    await db.query(`delete from public.recruitment_vacancies where id = $1`, [vacancyId]);
  });

  it("081/082 cria o cadastro e importa a base inicial conciliada", async () => {
    const { rows } = await db.query<{
      total: number;
      active: number;
      inactive: number;
      with_location: number;
      with_registered_client: number;
      missing_admission: number;
      manual_fields_empty: number;
      unique_keys: number;
    }>(`
      select
        count(*)::int as total,
        count(*) filter (where status = 'ATIVO')::int as active,
        count(*) filter (where status = 'INATIVO')::int as inactive,
        count(*) filter (where location is not null)::int as with_location,
        count(*) filter (where registered_client is not null)::int as with_registered_client,
        count(*) filter (where admission_date is null)::int as missing_admission,
        count(*) filter (
          where shift is null and area is null and client is null
            and responsible_1 is null and responsible_2 is null
        )::int as manual_fields_empty,
        count(distinct (company_code, registration))::int as unique_keys
      from public.employees
    `);
    expect(rows[0]).toMatchObject({
      total: 633,
      active: 310,
      inactive: 323,
      with_location: 0,
      with_registered_client: 303,
      missing_admission: 91,
      manual_fields_empty: 633,
      unique_keys: 633,
    });

    await db.exec(`
      update public.employees
      set dismissal_date = '2026-11-18'
      where company_code = '752' and registration = '2'
    `);
    const { rows: status } = await db.query<{ status: string }>(
      `select status from public.employees where company_code = '752' and registration = '2'`,
    );
    expect(status[0]?.status).toBe("INATIVO");
  });

  it("import_employees atualiza campos de origem sem apagar dados complementares", async () => {
    await asSuperUser(db);
    await db.query(
      `update public.employees
       set shift = 'Noturno', area = 'Solda', location = 'LOCAL DE ALOCAÇÃO',
           registered_client = 'CENTRO DE CUSTO ANTIGO',
           admission_date = '2020-01-02', dismissal_date = '2021-02-03'
       where company_code = '752' and registration = '2'`,
    );
    const adminId = await createUser(db, "rh-import-admin@test.local", "ADMIN");
    await asUser(db, "authenticated", adminId);
    const { rows } = await db.query<{ imported: number }>(
      `select public.import_employees($1::jsonb) as imported`,
      [JSON.stringify([{
        company_code: "752",
        company_name: "SRS DESENVOLVIMENTO LTDA",
        registration: "2",
        name: "ADRIANO CARDOSO DE OLIVEIRA",
        admission_date: "2023-04-13",
        dismissal_date: null,
        registered_client: "GERAL/BRAFER",
        registered_function: "AUXILIAR DE PRODUÇÃO I",
      }])],
    );
    expect(Number(rows[0]?.imported)).toBe(1);

    await asSuperUser(db);
    const { rows: saved } = await db.query<{
      shift: string | null;
      area: string | null;
      location: string | null;
      registered_client: string | null;
      registered_function: string | null;
      admission_date: string | null;
      dismissal_date: string | null;
    }>(
      `select shift, area, location, registered_client, registered_function, admission_date::text, dismissal_date::text
         from public.employees
       where company_code = '752' and registration = '2'`,
    );
    expect(saved[0]).toEqual({
      shift: "Noturno",
      area: "Solda",
      location: "LOCAL DE ALOCAÇÃO",
      registered_client: "GERAL/BRAFER",
      registered_function: "AUXILIAR DE PRODUÇÃO I",
      admission_date: "2023-04-13",
      dismissal_date: "2021-02-03",
    });

    await asUser(db, "authenticated", adminId);
    await db.query(
      `select public.import_employees($1::jsonb)`,
      [JSON.stringify([{
        company_code: "752",
        company_name: "SRS DESENVOLVIMENTO LTDA",
        registration: "2",
        name: "ADRIANO CARDOSO DE OLIVEIRA",
        admission_date: null,
        dismissal_date: "2024-05-06",
        registered_client: null,
        registered_function: null,
      }])],
    );

    await asSuperUser(db);
    const { rows: updatedDates } = await db.query<{
      admission_date: string | null;
      dismissal_date: string | null;
      registered_function: string | null;
    }>(
      `select admission_date::text, dismissal_date::text, registered_function from public.employees
        where company_code = '752' and registration = '2'`,
    );
    expect(updatedDates[0]).toEqual({
      admission_date: "2023-04-13",
      dismissal_date: "2024-05-06",
      registered_function: "AUXILIAR DE PRODUÇÃO I",
    });
  });

  it.skip("a árvore de alocação aposentada alocava uma pessoa por posição", async () => {
    await asSuperUser(db);
    const { rows: companyRoots } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.employee_allocation_nodes
        where node_type = 'COMPANY'`,
    );
    expect(companyRoots[0]?.count).toBe(0);
    const insertNode = async (
      parentId: string | null,
      type: string,
      name: string,
    ): Promise<string> => {
      const { rows } = await db.query<{ id: string }>(
        `insert into public.employee_allocation_nodes (
           company_code, company_name, parent_id, node_type, name
         ) values ('CLIENTES', 'Clientes', $1, $2, $3)
         returning id`,
        [parentId, type, name],
      );
      return rows[0]?.id as string;
    };
    const clientId = await insertNode(null, "CLIENT", "Cliente teste alocação");
    const locationId = await insertNode(clientId, "LOCATION", "Unidade teste");
    await db.query(
      `update public.employee_allocation_nodes
          set location_leader = 'Líder do local',
              location_supervisor = 'Encarregado do local'
        where id = $1`,
      [locationId],
    );
    const shiftId = await insertNode(locationId, "SHIFT", "1º turno");
    const areaId = await insertNode(shiftId, "AREA", "Solda");
    const firstPosition = await insertNode(areaId, "POSITION", "Posição 1");
    const secondPosition = await insertNode(areaId, "POSITION", "Posição 2");
    const duplicatePosition = await insertNode(areaId, "POSITION", "Posição 2");
    await expect(insertNode(locationId, "AREA", "Área fora da ordem")).rejects.toThrow(
      /nível informado não pode ser criado/i,
    );
    await expect(insertNode(shiftId, "AREA", "Solda")).rejects.toThrow(
      /employee_allocation_nodes_unique_sibling/i,
    );

    const { rows: employees } = await db.query<{ id: string }>(
        `insert into public.employees (
          company_code, company_name, registration, name
        ) values
          ('752', 'SRS DESENVOLVIMENTO LTDA', 'ALOC-085-1', 'Funcionário Alocação Um'),
          ('750', 'SRS PROJETOS E DESENVOLVIMENTOS LTDA', 'ALOC-085-2', 'Funcionário Alocação Dois')
        returning id`,
      );
    const firstEmployee = employees[0]?.id as string;
    const secondEmployee = employees[1]?.id as string;
    const gestorId = await createUser(db, "rh-allocation-manager@test.local", "GESTOR");

    await asUser(db, "authenticated", gestorId);
    await db.query(
      `select public.assign_employee_allocation($1::uuid, $2::uuid)`,
      [firstEmployee, firstPosition],
    );
    await db.query(
      `select public.assign_employee_allocation($1::uuid, $2::uuid)`,
      [firstEmployee, secondPosition],
    );
    await expect(
      db.query(
        `select public.assign_employee_allocation($1::uuid, $2::uuid)`,
        [secondEmployee, secondPosition],
      ),
    ).rejects.toThrow(/posição já está ocupada/i);
    await db.query(
      `select public.assign_employee_allocation($1::uuid, $2::uuid)`,
      [secondEmployee, duplicatePosition],
    );

    await asSuperUser(db);
    const { rows: sameNamedPositions } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.employee_allocation_nodes
        where parent_id = $1 and node_type = 'POSITION' and name = 'Posição 2'`,
      [areaId],
    );
    expect(sameNamedPositions[0]?.count).toBe(2);
    const { rows: saved } = await db.query<{
      allocation_position_id: string | null;
      client: string | null;
      location: string | null;
      area: string | null;
      shift: string | null;
      responsible_1: string | null;
      responsible_2: string | null;
    }>(
      `select allocation_position_id, client, location, area, shift, responsible_1, responsible_2
         from public.employees where id = $1`,
      [firstEmployee],
    );
    expect(saved[0]).toEqual({
      allocation_position_id: secondPosition,
      client: "Cliente teste alocação",
      location: "Unidade teste",
      area: "Solda",
      shift: "1º turno",
      responsible_1: "Líder do local",
      responsible_2: "Encarregado do local",
    });

    const { rows: previousPositionOccupants } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.employees where allocation_position_id = $1`,
      [firstPosition],
    );
    expect(previousPositionOccupants[0]?.count).toBe(0);

    await asUser(db, "authenticated", gestorId);
    await db.query(
      `update public.employee_allocation_nodes
          set name = 'Cliente atualizado'
        where id = $1`,
      [clientId],
    );
    // GESTOR não tem rh.employees.view no perfil-modelo; asserções do
    // snapshot sincronizado devem consultar como dono da tabela.
    await asSuperUser(db);
    const { rows: renamedSnapshot } = await db.query<{ client: string | null }>(
      `select client from public.employees where id = $1`,
      [firstEmployee],
    );
    expect(renamedSnapshot[0]?.client).toBe("Cliente atualizado");
    await db.query(
      `update public.employee_allocation_nodes
          set location_leader = 'Líder atualizado',
              location_supervisor = 'Encarregado atualizado'
        where id = $1`,
      [locationId],
    );
    const { rows: leadershipSnapshot } = await db.query<{
      responsible_1: string | null;
      responsible_2: string | null;
    }>(
      `select responsible_1, responsible_2 from public.employees where id = $1`,
      [firstEmployee],
    );
    expect(leadershipSnapshot[0]).toEqual({
      responsible_1: "Líder atualizado",
      responsible_2: "Encarregado atualizado",
    });

    await asSuperUser(db);
    await db.exec(`
      alter table public.employee_allocation_nodes
        disable trigger employee_allocation_nodes_validate;
      update public.employee_allocation_nodes set parent_id = '${locationId}' where id = '${areaId}';
      update public.employee_allocation_nodes set parent_id = '${areaId}' where id = '${shiftId}';
      update public.employee_allocation_nodes set parent_id = '${shiftId}'
       where id in ('${firstPosition}', '${secondPosition}', '${duplicatePosition}');
      alter table public.employee_allocation_nodes
        enable trigger employee_allocation_nodes_validate;
    `);
    await db.exec(
      readFileSync(
        path.join(process.cwd(), "supabase", "migrations", "086_employee_allocation_shift_before_area.sql"),
        "utf8",
      ),
    );
    await db.exec(
      readFileSync(
        path.join(process.cwd(), "supabase", "migrations", "091_employee_allocation_clients_root.sql"),
        "utf8",
      ),
    );
    const { rows: migratedTree } = await db.query<{
      location_parent: string;
      shift_parent: string;
      area_parent: string;
      employee_position: string | null;
    }>(
      `select
         shift.parent_id as location_parent,
         area.parent_id as shift_parent,
         position.parent_id as area_parent,
         employee.allocation_position_id as employee_position
       from public.employee_allocation_nodes shift
       join public.employee_allocation_nodes area on area.id = $1
       join public.employee_allocation_nodes position on position.id = $2
       join public.employees employee on employee.id = $3
       where shift.id = $4`,
       [areaId, secondPosition, firstEmployee, shiftId],
    );
    expect(migratedTree[0]).toEqual({
      location_parent: locationId,
      shift_parent: shiftId,
      area_parent: areaId,
      employee_position: secondPosition,
    });

    await asUser(db, "authenticated", gestorId);
    await expect(
      db.query(
        `select public.delete_employee_allocation_subtree($1::uuid)`,
        [clientId],
      ),
    ).rejects.toThrow(/desaloque ou transfira/i);
    await expect(
      db.query(
        `update public.employee_allocation_nodes set active = false where id = $1`,
        [clientId],
      ),
    ).rejects.toThrow(/transfira os funcionários/i);
    await db.query(
      `select public.assign_employee_allocation($1::uuid, null)`,
      [firstEmployee],
    );
    await db.query(
      `select public.assign_employee_allocation($1::uuid, null)`,
      [secondEmployee],
    );
    await db.query(
      `update public.employee_allocation_nodes set active = false where id = $1`,
      [clientId],
    );
    await db.query(
      `select public.delete_employee_allocation_subtree($1::uuid)`,
      [clientId],
    );

    await asSuperUser(db);
    const { rows: deletedSubtree } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.employee_allocation_nodes
        where id = any($1::uuid[])`,
      [[clientId, locationId, shiftId, areaId, firstPosition, secondPosition, duplicatePosition]],
    );
    expect(deletedSubtree[0]?.count).toBe(0);
    const { rows: synchronized } = await db.query<{
      client: string | null;
      responsible_1: string | null;
      responsible_2: string | null;
    }>(
      `select client, responsible_1, responsible_2 from public.employees where id = $1`,
      [firstEmployee],
    );
    expect(synchronized[0]).toEqual({
      client: null,
      responsible_1: null,
      responsible_2: null,
    });
  });

  it.skip("a árvore aposentada liberava uma posição ao demitir um funcionário", async () => {
    await asSuperUser(db);
    const insertNode = async (parentId: string | null, type: string, name: string): Promise<string> => {
      const { rows } = await db.query<{ id: string }>(
        `insert into public.employee_allocation_nodes (
           company_code, company_name, parent_id, node_type, name
         ) values ('CLIENTES', 'Clientes', $1, $2, $3)
         returning id`,
        [parentId, type, name],
      );
      return rows[0]?.id as string;
    };
    const clientId = await insertNode(null, "CLIENT", "Cliente demissão teste");
    const locationId = await insertNode(clientId, "LOCATION", "Unidade demissão teste");
    const shiftId = await insertNode(locationId, "SHIFT", "Turno demissão teste");
    const areaId = await insertNode(shiftId, "AREA", "Área demissão teste");
    const positionId = await insertNode(areaId, "POSITION", "Posição demissão teste");
    const { rows: employees } = await db.query<{ id: string }>(
      `insert into public.employees (
         company_code, company_name, registration, name
       ) values ('752', 'SRS DESENVOLVIMENTO LTDA', 'DISMISS-110', 'Funcionário desligado')
       returning id`,
    );
    const employeeId = employees[0]?.id as string;
    const managerId = await createUser(db, "rh-dismissal-manager@test.local", "GESTOR");

    await asUser(db, "authenticated", managerId);
    await db.query(
      `select public.assign_employee_allocation($1::uuid, $2::uuid)`,
      [employeeId, positionId],
    );

    await asSuperUser(db);
    await db.query(
      `update public.employees set dismissal_date = '2026-11-25' where id = $1`,
      [employeeId],
    );
    const { rows: dismissedEmployee } = await db.query<{
      allocation_position_id: string | null;
      last_allocation_position_id: string | null;
      status: string;
    }>(
      `select allocation_position_id, last_allocation_position_id, status
         from public.employees where id = $1`,
      [employeeId],
    );
    expect(dismissedEmployee[0]).toEqual({
      allocation_position_id: null,
      last_allocation_position_id: positionId,
      status: "INATIVO",
    });
    const { rows: positionOccupancy } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.employees where allocation_position_id = $1`,
      [positionId],
    );
    expect(positionOccupancy[0]?.count).toBe(0);
  });

  it("065 escala filhos, materiais e espelho MP uma vez, sem alterar pesos recebidos", async () => {
    await asSuperUser(db);
    const { rows: order } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('OF-065-SET', 'OF') returning id`,
    );
    const orderId = order[0]?.id as string;
    const { rows: parent } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, description, quantity, unit_weight_kg)
       values ($1, 'Conjunto', 2, 5) returning id`,
      [orderId],
    );
    const parentId = parent[0]?.id as string;
    const { rows: child } = await db.query<{ id: string }>(
      `insert into public.order_items (
         order_id, parent_order_item_id, parent_item, description, quantity, unit_weight_kg
       ) values ($1, $2, 'KIT-065', 'Peça', 1, 5) returning id`,
      [orderId, parentId],
    );
    const childId = child[0]?.id as string;
    const { rows: mp } = await db.query<{ id: string }>(
      `select id from public.processes where code = 'MP'`,
    );
    const mpId = mp[0]?.id as string;

    await db.query(
      `insert into public.order_item_materials (order_item_id, description, quantity, unit)
       values ($1, 'Aço teste', 5, 'KG')`,
      [childId],
    );
    await db.query(
      `insert into public.production_processes
         (order_item_id, process_id, quantity_planned, quantity_completed)
       values ($1, $3, 5, 1), ($2, $3, 5, 1)`,
      [parentId, childId, mpId],
    );

    const migration = readFileSync(
      path.join(process.cwd(), "supabase", "migrations", "065_child_quantity_by_set_fix.sql"),
      "utf8",
    );
    await db.exec(migration);

    const { rows: corrected } = await db.query<{
      quantity: number;
      total_weight_kg: number;
      parent_quantity: number;
      parent_total_weight_kg: number;
      material_quantity: number;
      quantity_planned: number;
      quantity_completed: number;
    }>(
      `select c.quantity, c.total_weight_kg,
              p.quantity as parent_quantity, p.total_weight_kg as parent_total_weight_kg,
              m.quantity as material_quantity,
              pp.quantity_planned, pp.quantity_completed
         from public.order_items c
         join public.order_items p on p.id = c.parent_order_item_id
         join public.order_item_materials m on m.order_item_id = c.id
         join public.production_processes pp on pp.order_item_id = c.id
         join public.processes pr on pr.id = pp.process_id and pr.code = 'MP'
        where c.id = $1`,
      [childId],
    );
    expect(corrected[0]).toBeDefined();
    expect(Number(corrected[0]?.quantity)).toBe(2);
    expect(Number(corrected[0]?.total_weight_kg)).toBe(10);
    expect(Number(corrected[0]?.parent_quantity)).toBe(2);
    expect(Number(corrected[0]?.parent_total_weight_kg)).toBe(10);
    expect(Number(corrected[0]?.material_quantity)).toBe(10);
    expect(Number(corrected[0]?.quantity_planned)).toBe(10);
    expect(Number(corrected[0]?.quantity_completed)).toBe(1);

    // Idempotência: a assinatura deixa de valer após escalar os filhos.
    await db.exec(migration);
    const { rows: rerun } = await db.query<{ quantity: number; material_quantity: number }>(
      `select c.quantity, m.quantity as material_quantity
         from public.order_items c
         join public.order_item_materials m on m.order_item_id = c.id
        where c.id = $1`,
      [childId],
    );
    expect(Number(rerun[0]?.quantity)).toBe(2);
    expect(Number(rerun[0]?.material_quantity)).toBe(10);

    await db.query(`delete from public.orders where id = $1`, [orderId]);
  });

  it("popula o catálogo: MP na frente + os 13 processos do seed (021)", async () => {
    const { rows } = await db.query<{ code: string }>(
      "select code from public.processes order by display_order",
    );
    // MP (display_order 5) abre a lista — era a posição da coluna INICIO F1.
    expect(rows.map((row) => row.code)).toEqual(["MP", ...PROCESS_CODES]);
  });

  it("MP é controlável como os demais e o backfill preserva a situação (021)", async () => {
    await asSuperUser(db);

    // Catálogo: MP ativo, 1 dia de duração, antes da LASER (posição da
    // antiga coluna INICIO F1 — primeira coluna de processos).
    const { rows: mp } = await db.query<{
      active: boolean;
      display_order: number;
      duration_days: number;
    }>(`select active, display_order, duration_days from public.processes where code = 'MP'`);
    expect(mp).toHaveLength(1);
    expect(mp[0]?.active).toBe(true);
    expect(mp[0]?.duration_days).toBe(1);
    const { rows: laser } = await db.query<{ display_order: number }>(
      `select display_order from public.processes where code = 'LASER'`,
    );
    expect(mp[0]?.display_order).toBeLessThan(laser[0]?.display_order ?? 0);

    // Item cujos processos estão TODOS concluídos (situação derivada =
    // CONCLUIDO): a linha do MP, recriada pela migração, nasce CONCLUIDO.
    const { rows: order } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('OF-MP-021', 'OF') returning id`,
    );
    const { rows: item } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, description, quantity)
       values ($1, 'Item MP', 1) returning id`,
      [order[0]?.id],
    );
    const itemId = item[0]?.id as string;

    await db.query(`select public.backfill_process(null)`);
    await db.query(
      `update public.production_processes set status = 'CONCLUIDO' where order_item_id = $1`,
      [itemId],
    );
    // Simula o estado anterior à 021: item concluído ainda sem a linha do MP.
    await db.query(
      `delete from public.production_processes
        where order_item_id = $1
          and process_id = (select id from public.processes where code = 'MP')`,
      [itemId],
    );

    const migration = readFileSync(
      path.join(process.cwd(), "supabase", "migrations", "021_mp_process.sql"),
      "utf8",
    );
    await db.exec(migration);

    const { rows: restored } = await db.query<{ status: string }>(
      `select pp.status
         from public.production_processes pp
         join public.processes p on p.id = pp.process_id
        where pp.order_item_id = $1 and p.code = 'MP'`,
      [itemId],
    );
    expect(restored).toHaveLength(1);
    expect(restored[0]?.status).toBe("CONCLUIDO");

    // Limpeza: o comportamento da migração foi verificado; o item de
    // apoio não deve pesar nas contagens dos próximos testes.
    await db.query(`delete from public.orders where code = 'OF-MP-021'`);

    await asSuperUser(db);
  });

  it("cria o profile automaticamente ao cadastrar usuário", async () => {
    const userId = await createUser(db, "operador@serralheria.com");
    const { rows } = await db.query<{ role: string; email: string }>(
      "select role, email from public.profiles where id = $1",
      [userId],
    );
    expect(rows[0]?.role).toBe("OPERADOR_F1");
    expect(rows[0]?.email).toBe("operador@serralheria.com");
  });

  it("possui constraint única em (order_item_id, process_id)", async () => {
    const { rows } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from pg_indexes
        where tablename = 'production_processes'
          and indexdef ilike '%unique%'`,
    );
    expect(Number(rows[0]?.count)).toBeGreaterThan(0);
  });

  it("cria os índices de performance", async () => {
    const { rows } = await db.query<{ indexname: string }>(
      `select indexname from pg_indexes where schemaname = 'public'`,
    );
    const indexes = rows.map((row) => row.indexname);
    expect(indexes).toContain("idx_orders_delivery_date");
    expect(indexes).toContain("idx_orders_status");
    expect(indexes).toContain("idx_order_items_family");
    expect(indexes).toContain("idx_order_items_delivery_date");
    expect(indexes).toContain("idx_production_processes_status");
    expect(indexes).toContain("idx_production_processes_process_id");
  });

  it("processos têm local e duração em dias (008)", async () => {
    await asSuperUser(db);

    const { rows: columns } = await db.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'processes'
          and column_name in ('location', 'duration_days')`,
    );
    expect(columns).toHaveLength(2);

    // Registro novo nasce com 1 dia de duração e sem local.
    const inserted = await db.query<{ duration_days: number; location: string | null }>(
      `insert into public.processes (code, name, display_order)
       values ('DUR_TEST', 'DUR_TEST', 900)
       returning duration_days, location`,
    );
    expect(inserted.rows[0].duration_days).toBe(1);
    expect(inserted.rows[0].location).toBeNull();

    // Local é preenchido normalmente…
    await db.query(`update public.processes set location = 'Fábrica 1' where code = 'DUR_TEST'`);

    // …mas a duração respeita a faixa de 1 a 365 dias.
    await expect(
      db.query(`update public.processes set duration_days = 0 where code = 'DUR_TEST'`),
    ).rejects.toThrow();
    await expect(
      db.query(`update public.processes set duration_days = 400 where code = 'DUR_TEST'`),
    ).rejects.toThrow();
    await asSuperUser(db);
  });

  it("reordena a cadeia de processos sem mudar os códigos (009)", async () => {
    await asSuperUser(db);

    const { rows } = await db.query<{ id: string; code: string }>(
      "select id, code from public.processes order by display_order limit 3",
    );
    expect(rows).toHaveLength(3);

    // Inverte as três primeiras posições (posição vira 1..N).
    const reversed = [...rows].reverse();
    const idList = reversed.map((row) => `'${row.id}'`).join(", ");
    await db.query(`select public.reorder_processes(array[${idList}]::uuid[])`);

    const { rows: after } = await db.query<{ code: string; display_order: number }>(
      `select code, display_order from public.processes
        where id in (${idList}) order by display_order`,
    );
    expect(after.map((row) => row.code)).toEqual(reversed.map((row) => row.code));
    expect(after.map((row) => row.display_order)).toEqual([1, 2, 3]);

    // Lista inválida (id desconhecido) não altera nada.
    await expect(
      db.query(`select public.reorder_processes(array['00000000-0000-0000-0000-000000000000']::uuid[])`),
    ).rejects.toThrow();

    // Lista vazia também é recusada.
    await expect(db.query(`select public.reorder_processes(array[]::uuid[])`)).rejects.toThrow();

    await asSuperUser(db);
  });

  it("preenche itens órfãos com NAO_INICIADO e é idempotente (010)", async () => {
    await asSuperUser(db);

    const { rows: order } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('OF-BACKFILL-1', 'OF') returning id`,
    );
    const { rows: item } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, description, quantity)
       values ($1, 'Item backfill', 1) returning id`,
      [order[0]?.id],
    );
    const itemId = item[0]?.id as string;

    const { rows: proc } = await db.query<{ id: string }>(
      `select id from public.processes where active order by display_order limit 1`,
    );
    const processId = proc[0]?.id as string;
    expect(processId).toBeTruthy();

    // 1ª chamada cria a linha com status padrão…
    const { rows: first } = await db.query<{ created: number }>(
      `select public.backfill_process($1) as created`,
      [processId],
    );
    expect(Number(first[0]?.created)).toBe(1);

    // 022: linha nova nasce NAO_APLICAVEL — processo de catálogo não
    // atravessa sozinho todos os itens; quem marca é o pedido.
    const { rows: status } = await db.query<{ status: string }>(
      `select status from public.production_processes
        where order_item_id = $1 and process_id = $2`,
      [itemId, processId],
    );
    expect(status[0]?.status).toBe("NAO_APLICAVEL");

    // …status já avançado nunca é sobrescrito…
    await db.query(
      `update public.production_processes set status = 'CONCLUIDO' where order_item_id = $1`,
      [itemId],
    );

    // …e a 2ª chamada não cria nem mexe em nada (idempotente).
    const { rows: second } = await db.query<{ created: number }>(
      `select public.backfill_process($1) as created`,
      [processId],
    );
    expect(Number(second[0]?.created)).toBe(0);

    // Global (null) completa os demais processos ativos do item.
    const { rows: active } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.processes where active`,
    );
    const { rows: global } = await db.query<{ created: number }>(
      `select public.backfill_process(null) as created`,
    );
    expect(Number(global[0]?.created)).toBe(Number(active[0]?.count) - 1);

    const { rows: missing } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.processes p
        where p.active and not exists (
          select 1 from public.production_processes pp
           where pp.process_id = p.id and pp.order_item_id = $1)`,
      [itemId],
    );
    expect(Number(missing[0]?.count)).toBe(0);

    // O CONCLUIDO gravado antes do backfill global permanece.
    const { rows: preserved } = await db.query<{ status: string }>(
      `select status from public.production_processes
        where order_item_id = $1 and process_id = $2`,
      [itemId, processId],
    );
    expect(preserved[0]?.status).toBe("CONCLUIDO");

    await asSuperUser(db);
  });

  it("MP nasce NAO_INICIADO no backfill — os demais nascem desmarcados (022)", async () => {
    await asSuperUser(db);

    const { rows: order } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('OF-BACKFILL-2', 'OF') returning id`,
    );
    const { rows: item } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, description, quantity)
       values ($1, 'Item backfill 022', 1) returning id`,
      [order[0]?.id],
    );
    const itemId = item[0]?.id as string;

    // Processo novo no catálogo: entra como "não se aplica" no item.
    const { rows: novo } = await db.query<{ id: string }>(
      `insert into public.processes (code, name, display_order, active)
       values ('BF_NOVO', 'BF_NOVO', 902, true) returning id`,
    );
    await db.query(`select public.backfill_process($1)`, [novo[0]?.id]);

    const { rows: novoStatus } = await db.query<{ status: string }>(
      `select status from public.production_processes
        where order_item_id = $1 and process_id = $2`,
      [itemId, novo[0]?.id],
    );
    expect(novoStatus[0]?.status).toBe("NAO_APLICAVEL");

    // MP (021) é pré-requisito para iniciar a produção: é o único que
    // nasce aplicável, mesmo no backfill global.
    await db.query(`select public.backfill_process(null)`);

    const { rows: porProcesso } = await db.query<{ code: string; status: string }>(
      `select p.code, pp.status
         from public.production_processes pp
         join public.processes p on p.id = pp.process_id
        where pp.order_item_id = $1
          and p.code in ('MP', 'LASER', 'BF_NOVO')
        order by p.code`,
      [itemId],
    );
    expect(porProcesso).toEqual([
      { code: "BF_NOVO", status: "NAO_APLICAVEL" },
      { code: "LASER", status: "NAO_APLICAVEL" },
      { code: "MP", status: "NAO_INICIADO" },
    ]);

    // Limpeza: catálogo de teste não pode vazar (o FK para processes é
    // restrict — as linhas criadas nos demais itens saem primeiro).
    await db.query(
      `delete from public.production_processes
        where process_id = (select id from public.processes where code = 'BF_NOVO')`,
    );
    await db.query(`delete from public.production_processes where order_item_id = $1`, [itemId]);
    await db.query(`delete from public.processes where code = 'BF_NOVO'`);

    await asSuperUser(db);
  });

  it("recusa processo inexistente ou inativo no backfill (010)", async () => {
    await asSuperUser(db);

    await expect(
      db.query(`select public.backfill_process('00000000-0000-0000-0000-000000000000')`),
    ).rejects.toThrow(/inválido|inativo/i);

    const { rows } = await db.query<{ id: string }>(
      `insert into public.processes (code, name, display_order, active)
       values ('BF_INATIVO', 'BF_INATIVO', 901, false) returning id`,
    );
    await expect(
      db.query(`select public.backfill_process($1)`, [rows[0]?.id]),
    ).rejects.toThrow(/inválido|inativo/i);

    await asSuperUser(db);
  });

  it("anon não executa o backfill (010)", async () => {
    await asUser(db, "anon", null);
    await expect(db.query(`select public.backfill_process(null)`)).rejects.toThrow();
    await asSuperUser(db);
  });

  it("VISUALIZADOR não preenche linhas (RLS 010)", async () => {
    const userId = await createUser(db, "viz-backfill@serralheria.com", "VISUALIZADOR");
    await asUser(db, "authenticated", userId);
    await expect(db.query(`select public.backfill_process(null)`)).rejects.toThrow();
    await asSuperUser(db);
  });

  it("cria a tabela de materiais e troca a lista por item (011)", async () => {
    await asSuperUser(db);

    expect(await tableExists("order_item_materials")).toBe(true);

    const { rows: order } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('OF-MAT-1', 'OF') returning id`,
    );
    const { rows: item } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, description, quantity)
       values ($1, 'Item materiais', 1) returning id`,
      [order[0]?.id],
    );
    const itemId = item[0]?.id as string;

    const materials = [
      { description: "Chapa xadrez 3 mm", quantity: 12.5, unit: "KG", notes: "" },
      { description: "Tubo 40x40", quantity: 8, unit: "M", notes: "corte 2 m" },
    ];

    const { rows: first } = await db.query<{ created: number }>(
      `select public.replace_item_materials($1, $2::jsonb) as created`,
      [itemId, JSON.stringify(materials)],
    );
    expect(Number(first[0]?.created)).toBe(2);

    const { rows: rows1 } = await db.query<{
      description: string;
      quantity: string | number;
      unit: string;
      notes: string | null;
    }>(
      `select description, quantity, unit, notes
         from public.order_item_materials where order_item_id = $1`,
      [itemId],
    );
    expect(rows1).toHaveLength(2);
    const chapa = rows1.find((row) => row.description === "Chapa xadrez 3 mm");
    expect(chapa?.unit).toBe("KG");
    expect(Number(chapa?.quantity)).toBe(12.5);

    // Substituição: a lista antiga sai por inteiro (mesmo padrão do save do pedido).
    const { rows: second } = await db.query<{ created: number }>(
      `select public.replace_item_materials($1, $2::jsonb) as created`,
      [itemId, JSON.stringify([{ description: "Parafuso M8", quantity: 100, unit: "UN" }])],
    );
    expect(Number(second[0]?.created)).toBe(1);

    const { rows: rows2 } = await db.query<{ description: string }>(
      `select description from public.order_item_materials where order_item_id = $1`,
      [itemId],
    );
    expect(rows2).toHaveLength(1);
    expect(rows2[0]?.description).toBe("Parafuso M8");

    // Lista vazia zera o item.
    await db.query(`select public.replace_item_materials($1, '[]'::jsonb)`, [itemId]);
    const { rows: empty } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.order_item_materials where order_item_id = $1`,
      [itemId],
    );
    expect(Number(empty[0]?.count)).toBe(0);

    await asSuperUser(db);
  });

  it("valida descrição, quantidade, formato e item na RPC (011)", async () => {
    await asSuperUser(db);

    const { rows: order } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('OF-MAT-2', 'OF') returning id`,
    );
    const { rows: item } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, description, quantity)
       values ($1, 'Item validação', 1) returning id`,
      [order[0]?.id],
    );
    const itemId = item[0]?.id as string;

    await expect(
      db.query(`select public.replace_item_materials($1, $2::jsonb)`, [
        itemId,
        JSON.stringify([{ description: "Chapa", quantity: 0, unit: "KG" }]),
      ]),
    ).rejects.toThrow(/quantidade/i);

    await expect(
      db.query(`select public.replace_item_materials($1, $2::jsonb)`, [
        itemId,
        JSON.stringify([{ description: "   ", quantity: 1, unit: "KG" }]),
      ]),
    ).rejects.toThrow(/descrição/i);

    await expect(
      db.query(`select public.replace_item_materials($1, '{"nao": "e array"}'::jsonb)`, [itemId]),
    ).rejects.toThrow(/lista/i);

    const many = Array.from({ length: 51 }, (_, index) => ({
      description: `Material ${index + 1}`,
      quantity: 1,
      unit: "UN",
    }));
    await expect(
      db.query(`select public.replace_item_materials($1, $2::jsonb)`, [itemId, JSON.stringify(many)]),
    ).rejects.toThrow(/50/);

    await expect(
      db.query(`select public.replace_item_materials('00000000-0000-0000-0000-000000000000', '[]'::jsonb)`),
    ).rejects.toThrow(/não encontrado/i);

    await asSuperUser(db);
  });

  it("RLS 011: GESTOR grava; OPERADOR_F1, VISUALIZADOR e anon não", async () => {
    await asSuperUser(db);

    const { rows: order } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('OF-MAT-3', 'OF') returning id`,
    );
    const { rows: item } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, description, quantity)
       values ($1, 'Item RLS', 1) returning id`,
      [order[0]?.id],
    );
    const itemId = item[0]?.id as string;
    const payload = JSON.stringify([{ description: "Aço carbono", quantity: 2, unit: "KG" }]);

    // GESTOR substitui a lista (delete + insert passam pelo has_role).
    const gestorId = await createUser(db, "gestor-mat@serralheria.com", "GESTOR");
    await asUser(db, "authenticated", gestorId);
    const { rows: ok } = await db.query<{ created: number }>(
      `select public.replace_item_materials($1, $2::jsonb) as created`,
      [itemId, payload],
    );
    expect(Number(ok[0]?.created)).toBe(1);
    await asSuperUser(db);

    // OPERADOR_F1 não edita pedidos (falha no delete da substituição).
    const operadorId = await createUser(db, "operador-mat@serralheria.com", "OPERADOR_F1");
    await asUser(db, "authenticated", operadorId);
    await expect(
      db.query(`select public.replace_item_materials($1, $2::jsonb)`, [itemId, payload]),
    ).rejects.toThrow();
    await asSuperUser(db);

    // VISUALIZADOR é somente leitura.
    const vizId = await createUser(db, "viz-mat@serralheria.com", "VISUALIZADOR");
    await asUser(db, "authenticated", vizId);
    await expect(
      db.query(`select public.replace_item_materials($1, $2::jsonb)`, [itemId, payload]),
    ).rejects.toThrow();
    await asSuperUser(db);

    // anon não tem nem execute.
    await asUser(db, "anon", null);
    await expect(
      db.query(`select public.replace_item_materials($1, $2::jsonb)`, [itemId, payload]),
    ).rejects.toThrow();

    await asSuperUser(db);
  });

  it("adiciona status e troca de senha; blinda colunas sensíveis (012 + 026)", async () => {
    await asSuperUser(db);

    // Colunas novas existem no profile.
    const { rows: columns } = await db.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'profiles'
          and column_name in ('active', 'must_change_password')`,
    );
    expect(columns).toHaveLength(2);

    // Perfil novo nasce ativo e sem aviso de troca de senha.
    const uid = await createUser(db, "flag-012@serralheria.com");
    const { rows: initial } = await db.query<{
      active: boolean;
      must_change_password: boolean;
    }>(
      `select active, must_change_password from public.profiles where id = $1`,
      [uid],
    );
    expect(initial[0]?.active).toBe(true);
    expect(initial[0]?.must_change_password).toBe(false);

    // O próprio usuário não altera role/status: sem grant de coluna para
    // a sessão comum (026) — falha antes até de chegar no trigger 012.
    await asUser(db, "authenticated", uid);
    await expect(
      db.query(`update public.profiles set role = 'ADMIN' where id = $1`, [uid]),
    ).rejects.toThrow(/permission denied/i);
    await expect(
      db.query(`update public.profiles set active = false where id = $1`, [uid]),
    ).rejects.toThrow(/permission denied/i);

    // …mas pode ajustar nome e marcar/limpar o aviso de senha temporária.
    await db.query(
      `update public.profiles set name = 'Nome Ajustado', must_change_password = true
        where id = $1`,
      [uid],
    );
    const { rows: selfOk } = await db.query<{ name: string; must_change_password: boolean }>(
      `select name, must_change_password from public.profiles where id = $1`,
      [uid],
    );
    expect(selfOk[0]?.name).toBe("Nome Ajustado");
    expect(selfOk[0]?.must_change_password).toBe(true);

    await asSuperUser(db);

    // role/active não têm grant nem para a sessão de um ADMIN (026: o
    // grant é por papel de banco, não por usuário)…
    const admin = await createUser(db, "admin-012@serralheria.com", "ADMIN");
    await asUser(db, "authenticated", admin);
    await expect(
      db.query(`update public.profiles set role = 'GESTOR' where id = $1`, [uid]),
    ).rejects.toThrow(/permission denied/i);

    // …a troca de papel sai pelo caminho de serviço (client service-role
    // em users.service), que segue gravando normalmente.
    await asSuperUser(db);
    await db.query(`update public.profiles set role = 'GESTOR' where id = $1`, [uid]);
    const { rows: changed } = await db.query<{ role: string }>(
      `select role from public.profiles where id = $1`,
      [uid],
    );
    expect(changed[0]?.role).toBe("GESTOR");
    await asSuperUser(db);
  });

  it("013: order_items ganha a coluna op com validação de 1 a 50 caracteres", async () => {
    await asSuperUser(db);

    const { rows: columns } = await db.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'order_items' and column_name = 'op'`,
    );
    expect(columns).toHaveLength(1);

    const { rows: orderRows } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('OF-OP-1', 'OF') returning id`,
    );
    const orderId = orderRows[0]?.id as string;
    const { rows: itemRows } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, description, quantity, op)
       values ($1, 'Item com OP', 2, 'OP-123') returning id`,
      [orderId],
    );
    const itemId = itemRows[0]?.id as string;

    // Em branco (null) = em espera: aceito.
    await db.query(`update public.order_items set op = null where id = $1`, [itemId]);

    // Valor vazio e acima de 50 caracteres: recusados pelo check.
    await expect(
      db.query(`update public.order_items set op = '' where id = $1`, [itemId]),
    ).rejects.toThrow();
    await expect(
      db.query(`update public.order_items set op = $1 where id = $2`, ["X".repeat(51), itemId]),
    ).rejects.toThrow();

    // Limite de 50 caracteres: aceito.
    await db.query(`update public.order_items set op = $1 where id = $2`, ["X".repeat(50), itemId]);
    const { rows: final } = await db.query<{ op: string }>(
      `select op from public.order_items where id = $1`,
      [itemId],
    );
    expect(final[0]?.op).toHaveLength(50);
  });

  it("015: order_items ganha total_weight_kg e o catálogo ganha METALEIRA", async () => {
    await asSuperUser(db);

    // Coluna nova: hoje DERIVADA (023) — o valor enviado é ignorado.
    const { rows: orderRows } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('OF-KG-1', 'OF') returning id`,
    );
    const orderId = orderRows[0]?.id as string;
    const { rows: itemRows } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, description, quantity, unit_weight_kg, total_weight_kg)
       values ($1, 'Item com peso total', 2, 12.75, 25.5) returning id`,
      [orderId],
    );
    const itemId = itemRows[0]?.id as string;

    // Tentar gravar negativo não estoura mais: o trigger (023) recalcula
    // a partir de qtd × peso unit. antes do check constraint.
    await db.query(`update public.order_items set total_weight_kg = -1 where id = $1`, [itemId]);
    const { rows: afterNegative } = await db.query<{ total_weight_kg: string | null }>(
      `select total_weight_kg::text as total_weight_kg from public.order_items where id = $1`,
      [itemId],
    );
    expect(afterNegative[0]?.total_weight_kg).toBe("25.5");

    // Processo METALEIRA cadastrado, ativo e na posição 55 (entre PUNC e FICEP).
    const { rows: processes } = await db.query<{
      code: string;
      active: boolean;
      display_order: number;
    }>(
      `select code, active, display_order from public.processes where code = 'METALEIRA'`,
    );
    expect(processes).toHaveLength(1);
    expect(processes[0]?.active).toBe(true);
    expect(processes[0]?.display_order).toBe(55);
  });

  it("016: vínculo pai/filho com cascade e a RPC apply_of_import", async () => {
    await asSuperUser(db);

    // Coluna nova em order_items.
    const { rows: columns } = await db.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'order_items'
          and column_name = 'parent_order_item_id'`,
    );
    expect(columns).toHaveLength(1);

    // Índice usado pela grade de produção (filtro por itens pai).
    const { rows: indexes } = await db.query<{ indexname: string }>(
      `select indexname from pg_indexes
        where schemaname = 'public' and tablename = 'order_items'
          and indexname = 'order_items_parent_order_item_id_idx'`,
    );
    expect(indexes).toHaveLength(1);

    // RPC do novo plano existe, com grant para authenticated e revoke de anon.
    const { rows: functions } = await db.query<{ count: string }>(
      `select count(*)::text as count
         from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'apply_of_import'`,
    );
    expect(functions[0]?.count).toBe("1");

    // Grant para authenticated (anon cai na checagem de sessão da própria RPC).
    const { rows: grants } = await db.query<{ authenticated: boolean }>(
      `select has_function_privilege('authenticated', 'public.apply_of_import(jsonb)', 'EXECUTE') as authenticated`,
    );
    expect(grants[0]?.authenticated).toBe(true);

    // Policy de DELETE de itens agora aceita GESTOR (a 002 era só ADMIN e
    // o DELETE da importação era silenciosamente ignorado).
    const { rows: policies } = await db.query<{
      policyname: string;
      cmd: string;
      roles: string[];
      qual: string | null;
    }>(
      `select policyname, cmd, roles, qual from pg_policies
        where schemaname = 'public' and tablename = 'order_items'`,
    );
    expect(
      policies.filter(
        (entry) =>
          entry.policyname === "order_items_delete" &&
          entry.cmd.toUpperCase() === "DELETE" &&
          entry.roles.includes("authenticated") &&
          (entry.qual ?? "").includes("GESTOR"),
      ),
    ).toHaveLength(1);

    // Vínculo filho -> pai com ON DELETE CASCADE.
    const { rows: orderRows } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('OF-016', 'OF') returning id`,
    );
    const orderId = orderRows[0]?.id as string;
    const { rows: parentRows } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, parent_item, description, quantity)
       values ($1, 'P-016', 'Pai 016', 1) returning id`,
      [orderId],
    );
    const parentId = parentRows[0]?.id as string;
    const { rows: childRows } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, parent_item, description, quantity, parent_order_item_id)
       values ($1, 'C-016', 'Filho 016', 1, $2) returning id`,
      [orderId, parentId],
    );
    const childId = childRows[0]?.id as string;

    // Exclusão do pai remove o filho junto (mesmo caminho da exclusão da OF).
    await db.query("delete from public.order_items where id = $1", [parentId]);
    const { rows: child } = await db.query<{ id: string }>(
      "select id from public.order_items where id = $1",
      [childId],
    );
    expect(child).toHaveLength(0);
  });

  it("023: peso total é DERIVADO (qtd × peso unit.) em insert e update", async () => {
    await asSuperUser(db);

    const { rows: orderRows } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('OF-023', 'OF') returning id`,
    );
    const orderId = orderRows[0]?.id as string;

    // INSERT manual (pedido criado no formulário): nenhum total é enviado.
    const { rows: manual } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, description, quantity, unit_weight_kg)
       values ($1, 'Manual', 4, 12.5) returning id`,
      [orderId],
    );
    const manualId = manual[0]?.id as string;

    // INSERT com valor divergente (pos_PesoTotal da planilha): prevalece a fórmula.
    await db.query(
      `insert into public.order_items (order_id, description, quantity, unit_weight_kg, total_weight_kg)
       values ($1, 'Planilha', 2, 3, 999)`,
      [orderId],
    );

    // Item sem peso unitário fica com o total nulo (exibição: "—").
    await db.query(
      `insert into public.order_items (order_id, description, quantity) values ($1, 'Sem peso', 1)`,
      [orderId],
    );

    const { rows: afterInsert } = await db.query<{ description: string; total_weight_kg: string | null }>(
      `select description, total_weight_kg::text as total_weight_kg
         from public.order_items where order_id = $1 order by description`,
      [orderId],
    );
    expect(afterInsert).toEqual([
      { description: "Manual", total_weight_kg: "50" },
      { description: "Planilha", total_weight_kg: "6" },
      { description: "Sem peso", total_weight_kg: null },
    ]);

    // UPDATE de quantidade recalcula (antes o coalesce mantinha o valor antigo).
    await db.query(`update public.order_items set quantity = 10 where id = $1`, [manualId]);
    const { rows: afterUpdate } = await db.query<{ total_weight_kg: string | null }>(
      `select total_weight_kg::text as total_weight_kg from public.order_items where id = $1`,
      [manualId],
    );
    expect(afterUpdate[0]?.total_weight_kg).toBe("125");

    // UPDATE do peso unitário também recalcula.
    await db.query(`update public.order_items set unit_weight_kg = 1.5 where id = $1`, [manualId]);
    const { rows: afterWeight } = await db.query<{ total_weight_kg: string | null }>(
      `select total_weight_kg::text as total_weight_kg from public.order_items where id = $1`,
      [manualId],
    );
    expect(afterWeight[0]?.total_weight_kg).toBe("15");

    // Índices de performance (itens raiz + FK de pai) existem.
    const { rows: indexes } = await db.query<{ indexname: string }>(
      `select indexname from pg_indexes
        where schemaname = 'public' and tablename = 'order_items'
          and indexname in ('idx_order_items_root', 'idx_order_items_parent_item_id')`,
    );
    expect(indexes.map((row) => row.indexname).sort()).toEqual([
      "idx_order_items_parent_item_id",
      "idx_order_items_root",
    ]);

    await db.query(`delete from public.orders where id = $1`, [orderId]);
  });

  it("024: get_production_rows soma PESO TOTAL (qtd × peso unit.)", async () => {
    await asSuperUser(db);

    const { rows: orderRows } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('OF-024', 'OF') returning id`,
    );
    const orderId = orderRows[0]?.id as string;
    // 3 × 10 kg = 30 kg  +  2 × 5 kg = 10 kg  =>  40 kg no card.
    await db.query(
      `insert into public.order_items (order_id, parent_item, description, quantity, unit_weight_kg)
       values ($1, 'P-1', 'OF-024 pai 1', 3, 10),
              ($1, 'P-2', 'OF-024 pai 2', 2, 5)`,
      [orderId],
    );

    const { rows } = await db.query<{ weight_total: string; qty_total: string; total_count: string }>(
      `select * from public.get_production_rows(p_search => 'OF-024')`,
    );
    expect(rows).toHaveLength(2);
    expect(Number(rows[0]?.weight_total)).toBe(40);
    expect(Number(rows[0]?.qty_total)).toBe(5);
    expect(Number(rows[0]?.total_count)).toBe(2);

    // Filtro estreito: só o item 1 (30 kg).
    const { rows: filtrado } = await db.query<{ weight_total: string }>(
      `select * from public.get_production_rows(p_search => 'OF-024 pai 1')`,
    );
    expect(Number(filtrado[0]?.weight_total)).toBe(30);

    await db.query(`delete from public.orders where id = $1`, [orderId]);
  });

  it("024: get_production_stats usa peso total e get_dashboard_orders agrega no banco", async () => {
    await asSuperUser(db);

    type Stats = { delivery: { overdue: number; overdueQty: number; overdueWeight: number } };
    const readStats = async (): Promise<Stats> => {
      const { rows } = await db.query<{ stats: Stats | string }>(`select public.get_production_stats() as stats`);
      const raw = rows[0]?.stats;
      return (typeof raw === "string" ? JSON.parse(raw) : raw) as Stats;
    };

    const before = await readStats();

    const { rows: orderRows } = await db.query<{ id: string }>(
      `insert into public.orders (code, type, status, order_date)
       values ('OF-STATS', 'OF', 'PLANEJADO', current_date) returning id`,
    );
    const orderId = orderRows[0]?.id as string;
    await db.query(
      `insert into public.order_items (order_id, parent_item, description, quantity, unit_weight_kg, delivery_date)
       values ($1, 'P-STATS', 'Item de stats', 4, 12.5, current_date - 2)`,
      [orderId],
    );

    // Card "Atrasados" soma o PESO TOTAL do item (4 × 12,5 = 50 kg),
    // não o peso unitário (12,5 kg).
    const after = await readStats();
    expect(Number(after.delivery.overdue) - Number(before.delivery.overdue)).toBe(1);
    expect(Number(after.delivery.overdueQty) - Number(before.delivery.overdueQty)).toBe(4);
    expect(Number(after.delivery.overdueWeight) - Number(before.delivery.overdueWeight)).toBe(50);

    // Dashboard: agregação no banco (top clientes + envelhecimento).
    const { rows: dashRows } = await db.query<{ data: { topCustomers: unknown[]; aging: Record<string, number> } }>(
      `select public.get_dashboard_orders() as data`,
    );
    const dash = dashRows[0]?.data;
    expect(Array.isArray(dash?.topCustomers)).toBe(true);
    expect(dash?.topCustomers.length).toBeGreaterThan(0);
    // O pedido de hoje (em aberto) cai na faixa "0 a 7 dias".
    expect(Number(dash?.aging["0-7"])).toBeGreaterThan(0);

    await db.query(`delete from public.orders where id = $1`, [orderId]);
  });

  it("025: cria get_production_rows_by_order (consolidada por OF) + índice por pedido", async () => {
    await asSuperUser(db);

    // A RPC antiga (get_production_rows) continua intacta — é ela que
    // sustenta a Fábrica 2; a nova é uma função DIFERENTE.
    const { rows: functions } = await db.query<{ by_order: string; item: string }>(
      `select
         (select count(*)::text
            from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'get_production_rows_by_order') as by_order,
         (select count(*)::text
            from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'get_production_rows') as item`,
    );
    expect(Number(functions[0]?.by_order)).toBeGreaterThanOrEqual(1);
    expect(Number(functions[0]?.item)).toBeGreaterThanOrEqual(1);

    // Permissões na régua das RPCs de produção: authenticated executa.
    // (anon perde o grant direto — no PGlite ele ainda herda o EXECUTE
    // default de PUBLIC, então a checagem de "revoke" é só do grant.)
    // 038: assinatura vigente = 18 params + p_seq.
    const sig =
      "public.get_production_rows_by_order(text, text, text, text, text, date, text, text, integer, integer, text, text, numeric, numeric, numeric, numeric, date, date, integer)";
    const { rows: grants } = await db.query<{ authenticated: boolean }>(
      `select has_function_privilege('authenticated', $1, 'EXECUTE') as authenticated`,
      [sig],
    );
    expect(grants[0]?.authenticated).toBe(true);

    // Índice de apoio da consolidação (agrupa itens por pedido).
    const { rows: indexes } = await db.query<{ count: string }>(
      `select count(*)::text as count from pg_indexes
        where schemaname = 'public' and indexname = 'idx_order_items_order_id'`,
    );
    expect(Number(indexes[0]?.count)).toBe(1);

    // Pedido manual com 2 itens raiz vira UMA linha, com qtd/peso somados
    // e a entrega vindo do PEDIDO (orders.delivery_date).
    const { rows: orderRows } = await db.query<{ id: string }>(
      `insert into public.orders (code, type, customer_name, delivery_date)
       values ('OF-025', 'OF', 'Cliente 025', current_date + 5) returning id`,
    );
    const orderId = orderRows[0]?.id as string;
    // 3 × 10 kg = 30 kg  +  2 × 5 kg = 10 kg  =>  40 kg e 5 peças na linha.
    await db.query(
      `insert into public.order_items (order_id, parent_item, description, quantity, unit_weight_kg)
       values ($1, 'P-025-1', 'OF-025 pai 1', 3, 10),
              ($1, 'P-025-2', 'OF-025 pai 2', 2, 5)`,
      [orderId],
    );

    const { rows } = await db.query<{
      total_count: string;
      qty_total: string;
      weight_total: string;
      quantity: string;
      weight_kg: string | null;
      delivery_date: string;
      processes: Record<string, unknown>;
    }>(`select * from public.get_production_rows_by_order(p_search => 'OF-025')`);

    expect(rows).toHaveLength(1);
    expect(Number(rows[0]?.total_count)).toBe(1);
    expect(Number(rows[0]?.quantity)).toBe(5);
    expect(Number(rows[0]?.weight_kg)).toBe(40);
    expect(Number(rows[0]?.qty_total)).toBe(5);
    expect(Number(rows[0]?.weight_total)).toBe(40);
    // Sem processos cadastrados a OF ainda aparece (células vazias).
    expect(rows[0]?.processes).toMatchObject({});

    await db.query(`delete from public.orders where id = $1`, [orderId]);
  });

  it("033: cria get_child_item_groups (página de grupos) com os 11 filtros", async () => {
    // Exatamente 1 função — a 033 não redefine nenhuma outra.
    const { rows: functions } = await db.query<{ count: string }>(
      `select count(*)::text as count
         from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'get_child_item_groups'`,
    );
    expect(functions[0]?.count).toBe("1");

    // 22 argumentos = os 11 filtros + paginação (p_offset, p_limit) + os
    // 7 filtros de grupo da 038 (seq e faixas de qtd/peso/peso un.) + os
    // 2 de ordenação (p_sort, p_sort_dir — 043).
    const { rows: args } = await db.query<{ count: string }>(
      `select count(*)::text as count
         from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'get_child_item_groups'
          and p.pronargs = 22`,
    );
    expect(args[0]?.count).toBe("1");

    // Grant na régua das RPCs de produção: authenticated executa.
    const sig =
      "public.get_child_item_groups(text, text, text, text, text, text, uuid[], date, date, uuid, text, integer, integer, integer, numeric, numeric, numeric, numeric, numeric, numeric, text, text)";
    const { rows: grants } = await db.query<{ authenticated: boolean }>(
      `select has_function_privilege('authenticated', $1, 'EXECUTE') as authenticated`,
      [sig],
    );
    expect(grants[0]?.authenticated).toBe(true);
  });

  it("035: totais por família nas RPCs (F1 = filhos, F2 = raízes)", async () => {
    await asSuperUser(db);

    type FamilyEntry = { family: string | null; qty: number; weight: number };

    // DROP + recriação da get_production_rows: 1 função, 23 params (21 da
    // 035/036 + p_seq + p_op da 038) e grants refeitos (o DROP leva o
    // EXECUTE junto).
    const { rows: fns } = await db.query<{ total: string; same_args: string }>(
      `select (select count(*)
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'get_production_rows')::text as total,
              (select count(*)
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'get_production_rows'
                  and p.pronargs = 23)::text as same_args`,
    );
    expect(fns[0]?.total).toBe("1");
    expect(fns[0]?.same_args).toBe("1");

    const { rows: grants } = await db.query<{ rows_prod: boolean; rows_totals: boolean }>(
      `select
         has_function_privilege('authenticated',
           'public.get_production_rows(text, text, text, text, text, date, text, text, integer, integer, text, text, text, text, text, numeric, numeric, numeric, numeric, date, date, integer, text)',
           'EXECUTE') as rows_prod,
         has_function_privilege('authenticated',
           'public.get_child_items_totals(text, text, text, text, text, text, uuid[], date, date, uuid, text, integer, numeric, numeric, numeric, numeric, numeric, numeric)',
           'EXECUTE') as rows_totals`,
    );
    expect(grants[0]?.rows_prod).toBe(true);
    expect(grants[0]?.rows_totals).toBe(true);

    // OF com duas famílias nos RAÍZES e três FILHOS (TP, TP e sem família).
    const { rows: orderRows } = await db.query<{ id: string }>(
      `insert into public.orders (code, type, customer_name, delivery_date)
       values ('OF-035', 'OF', 'Cliente 035', current_date + 9) returning id`,
    );
    const orderId = orderRows[0]?.id as string;
    const { rows: roots } = await db.query<{ id: string; parent_item: string }>(
      `insert into public.order_items (order_id, family, parent_item, description, quantity, unit_weight_kg)
       values ($1, 'GC', 'P-035-1', 'Guarda-corpo', 2, 5),
              ($1, 'EB', 'P-035-2', 'Estante bazar', 10, 1.5)
       returning id, parent_item`,
      [orderId],
    );
    const gcRootId = roots.find((root) => root.parent_item === "P-035-1")?.id as string;
    await db.query(
      `insert into public.order_items (order_id, parent_order_item_id, family, parent_item, description, quantity, unit_weight_kg)
       values ($1, $2, 'TP', 'F-035-1', 'Tampo 1', 3, 2),
              ($1, $2, 'TP', 'F-035-2', 'Tampo 2', 4, 2),
              ($1, $2, null, 'F-035-3', 'Parafuso', 1, 3)`,
      [orderId, gcRootId],
    );

    // F2 (raízes): ordenação por qtd. desc e mesma janela do limite pequeno.
    const { rows: prodRows } = await db.query<{ family_totals: FamilyEntry[] }>(
      `select family_totals from public.get_production_rows(p_search => 'OF-035', p_limit => 1)`,
    );
    expect(prodRows).toHaveLength(1);
    expect(prodRows[0]?.family_totals).toEqual([
      { family: "EB", qty: 10, weight: 15 },
      { family: "GC", qty: 2, weight: 10 },
    ]);

    // Sem limit, TODAS as linhas carregam o conjunto inteiro (não só a página).
    const { rows: allProdRows } = await db.query<{ family_totals: FamilyEntry[] }>(
      `select family_totals from public.get_production_rows(p_search => 'OF-035')`,
    );
    expect(allProdRows).toHaveLength(2);
    for (const row of allProdRows) {
      expect(row.family_totals).toEqual(prodRows[0]?.family_totals);
    }

    // F1 (filhos): TP = 3 + 4 un / 6 + 8 kg; sem família = 1 un / 3 kg.
    const { rows: totals } = await db.query<{
      totals: {
        total: number | string;
        qtyTotal: number | string;
        weightTotal: number | string;
        families: FamilyEntry[];
      };
    }>(`select public.get_child_items_totals(p_order_code => 'OF-035') as totals`);
    expect(Number(totals[0]?.totals.total)).toBe(3);
    expect(Number(totals[0]?.totals.qtyTotal)).toBe(8);
    expect(Number(totals[0]?.totals.weightTotal)).toBe(17);
    expect(totals[0]?.totals.families).toEqual([
      { family: "TP", qty: 7, weight: 14 },
      { family: null, qty: 1, weight: 3 },
    ]);

    // Conjunto sem correspondência: 'families' vira [] (o card exibe "—").
    const { rows: empty } = await db.query<{ totals: { families: FamilyEntry[] } }>(
      `select public.get_child_items_totals(p_search => 'zzz-035-nada') as totals`,
    );
    expect(empty[0]?.totals.families).toEqual([]);

    await db.query(`delete from public.orders where code = 'OF-035'`);
  });

  it("036: seq de fabricação na coluna e nas três RPCs (F1 grupos, F2 itens, Gestão OF)", async () => {
    await asSuperUser(db);

    // Coluna nova + check (>= 1 ou null).
    const { rows: columns } = await db.query<{ data_type: string; is_nullable: string }>(
      `select data_type, is_nullable from information_schema.columns
        where table_schema = 'public' and table_name = 'order_items' and column_name = 'seq'`,
    );
    expect(columns).toHaveLength(1);
    expect(columns[0]?.data_type).toBe("integer");
    expect(columns[0]?.is_nullable).toBe("YES");

    // DROP + recriação das RPCs de produção: 1 função cada, assinaturas
    // vigentes (23 e 19 params — a 038 acrescentou p_seq/p_op; o groups subiu
    // de 20 para 22 na 043 com p_sort/p_sort_dir) e grants refeitos.
    const { rows: fns } = await db.query<{
      rows_23: string;
      by_order_19: string;
      groups_22: string;
      grants: boolean;
    }>(
      `select (select count(*)
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'get_production_rows'
                  and p.pronargs = 23)::text as rows_23,
              (select count(*)
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'get_production_rows_by_order'
                  and p.pronargs = 19)::text as by_order_19,
              (select count(*)
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'get_child_item_groups'
                  and p.pronargs = 22)::text as groups_22,
              has_function_privilege('authenticated',
                'public.get_production_rows_by_order(text, text, text, text, text, date, text, text, integer, integer, text, text, numeric, numeric, numeric, numeric, date, date, integer)',
                'EXECUTE') as grants`,
    );
    expect(fns[0]?.rows_23).toBe("1");
    expect(fns[0]?.by_order_19).toBe("1");
    expect(fns[0]?.groups_22).toBe("1");
    expect(fns[0]?.grants).toBe(true);

    // OF-036 com dois pais (seq 2 e 1) e um sem número; um filho por pai.
    const { rows: orderRows } = await db.query<{ id: string }>(
      `insert into public.orders (code, type, customer_name, delivery_date)
       values ('OF-036', 'OF', 'Cliente 036', current_date + 9) returning id`,
    );
    const orderId = orderRows[0]?.id as string;
    const { rows: roots } = await db.query<{ id: string; parent_item: string }>(
      `insert into public.order_items (order_id, parent_item, description, quantity, seq)
       values ($1, 'P-036-1', 'Guarda-corpo', 2, 2),
              ($1, 'P-036-2', 'Estante bazar', 10, 1),
              ($1, 'P-036-3', 'Mesa grande', 1, null)
       returning id, parent_item`,
      [orderId],
    );
    const p1Id = roots.find((root) => root.parent_item === "P-036-1")?.id as string;
    await db.query(
      `insert into public.order_items (order_id, parent_order_item_id, parent_item, description, quantity, seq)
       values ($1, $2, 'F-036-B', 'Tampo B', 3, 1),
              ($1, $2, 'F-036-A', 'Tampo A', 4, 3)`,
      [orderId, p1Id],
    );

    // F2 (itens raiz): coluna seq exposta e ordenação 'seq' com nulls last
    // — 1, 2 e por último o item sem número.
    const { rows: prodRows } = await db.query<{ parent_item: string; seq: number | null }>(
      `select parent_item, seq from public.get_production_rows(p_search => 'OF-036', p_sort => 'seq')`,
    );
    expect(prodRows.map((row) => row.parent_item)).toEqual(["P-036-2", "P-036-1", "P-036-3"]);
    expect(prodRows.map((row) => row.seq)).toEqual([1, 2, null]);

    // F1 (grupos de filhos): ordena pelo MENOR seq do grupo.
    const { rows: groupsPage } = await db.query<{
      page: { total: number; groups: { key: string; itemIds: string[] }[] };
    }>(`select public.get_child_item_groups(p_order_code => 'OF-036') as page`);
    expect((groupsPage[0]?.page.groups ?? []).map((group) => group.key)).toEqual(["F-036-B", "F-036-A"]);

    // Gestão por OF: seq = MENOR entre os itens raiz; segunda OF com seq 5
    // vem depois; OF sem itens numerados vem por último.
    const { rows: orderBRows } = await db.query<{ id: string }>(
      `insert into public.orders (code, type, delivery_date)
       values ('OF-036-B', 'OF', current_date + 12) returning id`,
    );
    await db.query(
      `insert into public.order_items (order_id, parent_item, description, quantity, seq)
       values ($1, 'P-036-B-1', 'Rack servidor', 1, 5)`,
      [orderBRows[0]?.id],
    );
    const { rows: byOrder } = await db.query<{ order_code: string; seq: number | null }>(
      `select order_code, seq
         from public.get_production_rows_by_order(p_search => 'OF-036', p_sort => 'seq')`,
    );
    expect(byOrder.map((row) => row.order_code)).toEqual(["OF-036", "OF-036-B"]);
    expect(byOrder.map((row) => row.seq)).toEqual([1, 5]);

    // Check: seq 0 (ou negativo) é rejeitado pelo banco.
    await expect(
      db.query(
        `insert into public.order_items (order_id, description, quantity, seq)
         values ($1, 'Item inválido', 1, 0)`,
        [orderId],
      ),
    ).rejects.toThrow(/order_items_seq_check/);

    await db.query(`delete from public.orders where code in ('OF-036', 'OF-036-B')`);
  });

  it("037: quebra por família nos cards (stats global e Gestão por OF)", async () => {
    await asSuperUser(db);

    type FamilyEntry = { family: string | null; qty: number; weight: number };
    type Stats = {
      delivery: { overdue: number };
      expedition: { count: number };
      overdueFamilies: FamilyEntry[];
      expeditionFamilies: FamilyEntry[];
    };
    const readStats = async (): Promise<Stats> => {
      const { rows } = await db.query<{ stats: Stats | string }>(
        `select public.get_production_stats(p_today => current_date) as stats`,
      );
      const raw = rows[0]?.stats;
      return (typeof raw === "string" ? JSON.parse(raw) : raw) as Stats;
    };
    const qtyOf = (list: FamilyEntry[] | undefined, family: string | null): number =>
      Number(list?.find((entry) => entry.family === family)?.qty ?? 0);
    const weightOf = (list: FamilyEntry[] | undefined, family: string | null): number =>
      Number(list?.find((entry) => entry.family === family)?.weight ?? 0);

    // Grants refeitos após o DROP da by_order (037/038) e chaves novas do stats.
    const { rows: meta } = await db.query<{ stats_grants: boolean; by_order_grants: boolean }>(
      `select has_function_privilege('authenticated', 'public.get_production_stats(date)', 'EXECUTE') as stats_grants,
              has_function_privilege('authenticated',
                'public.get_production_rows_by_order(text, text, text, text, text, date, text, text, integer, integer, text, text, numeric, numeric, numeric, numeric, date, date, integer)',
                'EXECUTE') as by_order_grants`,
    );
    expect(meta[0]?.stats_grants).toBe(true);
    expect(meta[0]?.by_order_grants).toBe(true);

    // Baseline: as duas listas existem e são arrays (com a 037 aplicada).
    const before = await readStats();
    expect(Array.isArray(before.overdueFamilies)).toBe(true);
    expect(Array.isArray(before.expeditionFamilies)).toBe(true);

    // Duas OFs: A atrasada (sem expedição), B com EXPEDIÇÃO concluída.
    const { rows: orderRows } = await db.query<{ id: string; code: string }>(
      `insert into public.orders (code, type, customer_name, delivery_date)
       values ('OF-037-A', 'OF', 'Cliente 037', current_date - 2),
              ('OF-037-B', 'OF', 'Cliente 037', current_date + 9)
       returning id, code`,
    );
    const orderA = orderRows.find((order) => order.code === "OF-037-A")?.id as string;
    const orderB = orderRows.find((order) => order.code === "OF-037-B")?.id as string;

    // Raízes de A: GC 2×5 + GC 3×1 (5 un / 13 kg) e sem família 1×3.
    await db.query(
      `insert into public.order_items (order_id, family, parent_item, description, quantity, unit_weight_kg)
       values ($1, 'GC', 'P-037-A1', 'Guarda-corpo', 2, 5),
              ($1, 'GC', 'P-037-A2', 'Estante', 3, 1),
              ($1, null, 'P-037-A3', 'Parafuso', 1, 3)`,
      [orderA],
    );
    // Raízes de B: TP 4×2 e TB 1×10.
    const { rows: rootsB } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, family, parent_item, description, quantity, unit_weight_kg)
       values ($1, 'TP', 'P-037-B1', 'Tampo', 4, 2),
              ($1, 'TB', 'P-037-B2', 'Barraca', 1, 10)
       returning id`,
      [orderB],
    );
    const { rows: expRows } = await db.query<{ id: string }>(
      `select id from public.processes where code = 'EXP'`,
    );
    const expId = expRows[0]?.id as string;
    for (const root of rootsB) {
      await db.query(
        `insert into public.production_processes (order_item_id, process_id, status)
         values ($1, $2, 'CONCLUIDO')`,
        [root.id, expId],
      );
    }

    // Stats global: as duas listas somam os MESMOS conjuntos dos números
    // (comparadas por delta — o banco pode ter dados de outros testes).
    const after = await readStats();
    expect(qtyOf(after.overdueFamilies, "GC") - qtyOf(before.overdueFamilies, "GC")).toBe(5);
    expect(weightOf(after.overdueFamilies, "GC") - weightOf(before.overdueFamilies, "GC")).toBe(13);
    expect(qtyOf(after.overdueFamilies, null) - qtyOf(before.overdueFamilies, null)).toBe(1);
    expect(weightOf(after.overdueFamilies, null) - weightOf(before.overdueFamilies, null)).toBe(3);
    expect(qtyOf(after.expeditionFamilies, "TP") - qtyOf(before.expeditionFamilies, "TP")).toBe(4);
    expect(weightOf(after.expeditionFamilies, "TP") - weightOf(before.expeditionFamilies, "TP")).toBe(8);
    expect(qtyOf(after.expeditionFamilies, "TB") - qtyOf(before.expeditionFamilies, "TB")).toBe(1);
    expect(weightOf(after.expeditionFamilies, "TB") - weightOf(before.expeditionFamilies, "TB")).toBe(10);
    expect(Number(after.expedition.count) - Number(before.expedition.count)).toBe(2);

    // Gestão por OF: family_totals cobre os ITENS RAIZ das OFs filtradas e
    // bate com o qty_total do card (2+3+1+4+1 = 11), ordenado por qtd. desc.
    const { rows: byOrder } = await db.query<{
      order_code: string;
      qty_total: string;
      family_totals: FamilyEntry[];
    }>(`select order_code, qty_total, family_totals
          from public.get_production_rows_by_order(p_search => 'OF-037')
          order by order_code`);
    expect(byOrder.map((row) => row.order_code)).toEqual(["OF-037-A", "OF-037-B"]);
    expect(Number(byOrder[0]?.qty_total)).toBe(11);
    const expectedFamilies: FamilyEntry[] = [
      { family: "GC", qty: 5, weight: 13 },
      { family: "TP", qty: 4, weight: 8 },
      { family: "TB", qty: 1, weight: 10 },
      { family: null, qty: 1, weight: 3 },
    ];
    expect(byOrder[0]?.family_totals).toEqual(expectedFamilies);
    expect(byOrder[1]?.family_totals).toEqual(expectedFamilies);

    // Busca sem correspondência: nenhuma linha (sem conjunto, sem lista).
    const { rows: noRows } = await db.query(
      `select * from public.get_production_rows_by_order(p_search => 'zzz-037-nada')`,
    );
    expect(noRows).toHaveLength(0);

    await db.query(`delete from public.orders where code in ('OF-037-A', 'OF-037-B')`);
  });

  it("038: filtros por coluna (seq/OP/faixas de grupo) + unicidade de seq por OF", async () => {
    await asSuperUser(db);

    type GroupPage = { total: number; groups: { key: string; itemIds: string[] }[] };
    type Totals = {
      total: number | string;
      qtyTotal: number | string;
      weightTotal: number | string;
      families: { family: string | null; qty: number; weight: number }[];
    };

    // 1 função cada RPC nas assinaturas NOVAS (23/19/22/18 params); as
    // assinaturas antigas não sobram (DROP da 038) e o trigger existe.
    const { rows: meta } = await db.query<{
      trigger_count: string;
      rows_23: string;
      by_order_19: string;
      groups_22: string;
      totals_18: string;
      old_rows: string;
      old_by_order: string;
      old_groups: string;
      old_totals: string;
    }>(
      `select (select count(*)::text from pg_trigger where tgname = 'order_items_seq_unique_per_order') as trigger_count,
              (select count(*)::text
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'get_production_rows'
                  and p.pronargs = 23) as rows_23,
              (select count(*)::text
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'get_production_rows_by_order'
                  and p.pronargs = 19) as by_order_19,
              (select count(*)::text
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'get_child_item_groups'
                  and p.pronargs = 22) as groups_22,
              (select count(*)::text
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'get_child_items_totals'
                  and p.pronargs = 18) as totals_18,
              (select count(*)::text
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'get_production_rows'
                  and p.pronargs = 21) as old_rows,
              (select count(*)::text
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'get_production_rows_by_order'
                  and p.pronargs = 18) as old_by_order,
              (select count(*)::text
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'get_child_item_groups'
                  and p.pronargs = 13) as old_groups,
              (select count(*)::text
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'get_child_items_totals'
                  and p.pronargs = 11) as old_totals`,
    );
    expect(meta[0]?.trigger_count).toBe("1");
    expect(meta[0]?.rows_23).toBe("1");
    expect(meta[0]?.by_order_19).toBe("1");
    expect(meta[0]?.groups_22).toBe("1");
    expect(meta[0]?.totals_18).toBe("1");
    expect(meta[0]?.old_rows).toBe("0");
    expect(meta[0]?.old_by_order).toBe("0");
    expect(meta[0]?.old_groups).toBe("0");
    expect(meta[0]?.old_totals).toBe("0");

    // Índice parcial de seq — apoio do trigger, do filtro por igualdade e
    // da ordenação default `seq nulls last`.
    const { rows: indexes } = await db.query<{ count: string }>(
      `select count(*)::text as count from pg_indexes
        where schemaname = 'public' and indexname = 'idx_order_items_seq'`,
    );
    expect(Number(indexes[0]?.count)).toBe(1);

    // Dados: OF-038-A com raiz (seq 2, OP-777) + filhos em 3 grupos;
    // OF-038-B com um raiz (seq 1).
    const { rows: orderRows } = await db.query<{ id: string; code: string }>(
      `insert into public.orders (code, type, customer_name, delivery_date)
       values ('OF-038-A', 'OF', 'Cliente 038', current_date + 5),
              ('OF-038-B', 'OF', 'Cliente 038', current_date + 7)
       returning id, code`,
    );
    const orderA = orderRows.find((order) => order.code === "OF-038-A")?.id as string;
    const orderB = orderRows.find((order) => order.code === "OF-038-B")?.id as string;
    const { rows: rootRows } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, family, parent_item, description, quantity, unit_weight_kg, seq, op)
       values ($1, 'GC', 'P-038-1', 'Guarda-corpo', 1, 10, 2, 'OP-777') returning id`,
      [orderA],
    );
    const rootA = rootRows[0]?.id as string;
    // Grupos do filho: X (2 itens, peso unit. uniforme, seq 3 e 5),
    // Y (unit. uniforme, sem seq) e Z (unit. divergente; exibe o maior = 2).
    await db.query(
      `insert into public.order_items (order_id, parent_order_item_id, family, parent_item, description, quantity, unit_weight_kg, seq)
       values ($1, $2, 'TP', 'F-038-X', 'Tampo X', 4, 2.5, 3),
              ($1, $2, 'TP', 'F-038-X', 'Tampo X', 6, 2.5, 5),
              ($1, $2, 'GC', 'F-038-Y', 'Tampo Y', 2, 7, null),
              ($1, $2, null, 'F-038-Z', 'Régua Z', 1, 1, null),
              ($1, $2, null, 'F-038-Z', 'Régua Z', 1, 2, null)`,
      [orderA, rootA],
    );
    const { rows: rootBRows } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, parent_item, description, quantity, unit_weight_kg, seq)
       values ($1, 'P-038-B1', 'Rack servidor', 3, 4, 1) returning id`,
      [orderB],
    );
    const rootB = rootBRows[0]?.id as string;

    // --- Unicidade de seq por OF (trigger 038) ---
    // Mesma OF: segundo item com o MESMO número (2) é liberado.
    await db.query(
      `insert into public.order_items (order_id, parent_item, description, quantity, seq)
       values ($1, 'P-038-2', 'Mesa redonda', 1, 2)`,
      [orderA],
    );
    // Outra OF: número em uso é recusado com a mensagem pt-BR.
    await expect(
      db.query(
        `insert into public.order_items (order_id, parent_item, description, quantity, seq)
         values ($1, 'P-038-B2', 'Coluna B', 1, 2)`,
        [orderB],
      ),
    ).rejects.toThrow(/outra OF/);
    // UPDATE que colide também recusa (o caminho de edição por tela).
    await expect(
      db.query(`update public.order_items set seq = 3 where id = $1`, [rootB]),
    ).rejects.toThrow(/outra OF/);
    // Update sem colisão segue liberado (B passa a valer 7).
    await db.query(`update public.order_items set seq = 7 where id = $1`, [rootB]);

    // --- F2: p_seq por igualdade (só RAÍZES; seq 3 é de filho) ---
    // A mesma OF pode compartilhar o número: os dois ramos com seq 2 casam.
    const f2Seq = await db.query<{ parent_item: string }>(
      `select parent_item from public.get_production_rows(p_search => 'OF-038', p_seq => 2)`,
    );
    expect(f2Seq.rows.map((row) => row.parent_item)).toEqual(["P-038-1", "P-038-2"]);
    const f2SeqFilho = await db.query(
      `select * from public.get_production_rows(p_search => 'OF-038', p_seq => 3)`,
    );
    expect(f2SeqFilho.rows).toHaveLength(0);

    // --- F2: p_op "contém" (insensível a maiúsculas) ---
    const f2Op = await db.query<{ parent_item: string }>(
      `select parent_item from public.get_production_rows(p_search => 'OF-038', p_op => 'op-77')`,
    );
    expect(f2Op.rows.map((row) => row.parent_item)).toEqual(["P-038-1"]);
    const f2OpVazio = await db.query(
      `select * from public.get_production_rows(p_search => 'OF-038', p_op => 'zzz-038')`,
    );
    expect(f2OpVazio.rows).toHaveLength(0);

    // --- Gestão: p_seq sobre o MENOR seq dos itens raiz da OF ---
    const byOrderSeq = await db.query<{ order_code: string }>(
      `select order_code from public.get_production_rows_by_order(p_search => 'OF-038', p_seq => 2)`,
    );
    expect(byOrderSeq.rows.map((row) => row.order_code)).toEqual(["OF-038-A"]);
    const byOrderSeq7 = await db.query<{ order_code: string }>(
      `select order_code from public.get_production_rows_by_order(p_search => 'OF-038', p_seq => 7)`,
    );
    expect(byOrderSeq7.rows.map((row) => row.order_code)).toEqual(["OF-038-B"]);

    // --- F1: filtros pós-agrupamento (menor seq, Σ qtd, Σ peso, peso un.) ---
    const groupKeys = async (extra: string): Promise<{ keys: string[]; total: number }> => {
      const { rows } = await db.query<{ page: GroupPage }>(
        `select public.get_child_item_groups(p_order_code => 'OF-038-A'${extra}) as page`,
      );
      return {
        keys: (rows[0]?.page.groups ?? []).map((group) => group.key),
        total: Number(rows[0]?.page.total ?? 0),
      };
    };
    expect(await groupKeys("")).toEqual({
      keys: ["F-038-X", "F-038-Y", "F-038-Z"],
      total: 3,
    });
    // Seq por igualdade = MENOR seq do grupo (5 do segundo membro não casa).
    expect(await groupKeys(", p_seq => 3")).toEqual({ keys: ["F-038-X"], total: 1 });
    expect(await groupKeys(", p_seq => 5")).toEqual({ keys: [], total: 0 });
    // Faixa de Qtd. sobre o Σ dos membros (X = 4 + 6 = 10; Y/Z = 2).
    expect(await groupKeys(", p_qty_min => 10")).toEqual({ keys: ["F-038-X"], total: 1 });
    expect(await groupKeys(", p_qty_max => 2")).toEqual({
      keys: ["F-038-Y", "F-038-Z"],
      total: 2,
    });
    // Faixa de Peso total (X = 10 + 15 = 25 kg; Z = 1 + 2 = 3 kg).
    expect(await groupKeys(", p_weight_min => 20")).toEqual({ keys: ["F-038-X"], total: 1 });
    expect(await groupKeys(", p_weight_max => 5")).toEqual({ keys: ["F-038-Z"], total: 1 });
    // Peso unitário exibido = maior dos membros (X = 5, Y = 7, Z = 2).
    expect(await groupKeys(", p_weight_unit_min => 7")).toEqual({
      keys: ["F-038-Y"],
      total: 1,
    });
    expect(await groupKeys(", p_weight_unit_max => 3")).toEqual({
      keys: ["F-038-X", "F-038-Z"],
      total: 2,
    });

    // A RPC paginada usa o mesmo max para filtro e ordenação por peso unitário.
    const { rows: pageByMaxWeight } = await db.query<{ page: GroupPage }>(
      `select public.get_child_item_groups_page(
         p_order_code => 'OF-038-A',
         p_weight_unit_max => 5,
         p_sort => 'unit_weight_kg',
         p_sort_dir => 'desc'
       ) as page`,
    );
    expect(pageByMaxWeight[0]?.page.groups.map((group) => group.key)).toEqual([
      "F-038-X",
      "F-038-Z",
    ]);

    // O resumo KIT também filtra pelo maior peso unitário exibido.
    const { rows: kitProcess } = await db.query<{ id: string }>(
      `select id from public.processes where code = 'KIT'`,
    );
    await db.query(
      `insert into public.production_processes (order_item_id, process_id, status)
       select id, $2, 'NAO_INICIADO'
         from public.order_items
        where order_id = $1 and parent_item in ('F-038-X', 'F-038-Z')`,
      [orderA, kitProcess[0]?.id],
    );
    const { rows: overdueTotals } = await db.query<{
      totals: { records: number | string; qty: number | string; weight: number | string };
    }>(
      `select public.get_child_items_kit_overdue_totals(
         p_order_code => 'OF-038-A',
         p_weight_unit_max => 3,
         p_today => current_date + 100
       ) as totals`,
    );
    expect(Number(overdueTotals[0]?.totals.records)).toBe(2);
    expect(Number(overdueTotals[0]?.totals.qty)).toBe(12);
    expect(Number(overdueTotals[0]?.totals.weight)).toBe(28);

    // --- Totais do card casam com a lista filtrada ---
    const readTotals = async (extra: string): Promise<Totals> => {
      const { rows } = await db.query<{ totals: Totals }>(
        `select public.get_child_items_totals(p_order_code => 'OF-038-A'${extra}) as totals`,
      );
      return rows[0]?.totals as Totals;
    };
    // Sem filtro de grupo: caminho rápido (5 itens, Σ qtd 14, Σ peso 42 kg).
    const fastTotals = await readTotals("");
    expect(Number(fastTotals.total)).toBe(5);
    expect(Number(fastTotals.qtyTotal)).toBe(14);
    expect(Number(fastTotals.weightTotal)).toBe(42);
    expect(fastTotals.families).toEqual([
      { family: "TP", qty: 10, weight: 25 },
      { family: "GC", qty: 2, weight: 14 },
      { family: null, qty: 2, weight: 3 },
    ]);
    // Com filtro de grupo: agrupa por (OF, código) — bate com a lista (X).
    const groupedTotals = await readTotals(", p_qty_min => 10");
    expect(Number(groupedTotals.total)).toBe(2);
    expect(Number(groupedTotals.qtyTotal)).toBe(10);
    expect(Number(groupedTotals.weightTotal)).toBe(25);
    expect(groupedTotals.families).toEqual([{ family: "TP", qty: 10, weight: 25 }]);

    await db.query(`delete from public.orders where code in ('OF-038-A', 'OF-038-B')`);
  });

  it("039: KIT agregado dos filhos na F2 e na Gestão (somente leitura na F2)", async () => {
    await asSuperUser(db);

    // A assinatura NÃO muda (create or replace): 23 params na F2 e 19 na
    // gestão — a 039 só mexe no corpo. Nenhuma assinatura antiga sobra.
    const { rows: fns } = await db.query<{
      rows_23: string;
      by_order_19: string;
      rows_21: string;
      by_order_18: string;
    }>(
      `select (select count(*)::text
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'get_production_rows'
                  and p.pronargs = 23) as rows_23,
              (select count(*)::text
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'get_production_rows_by_order'
                  and p.pronargs = 19) as by_order_19,
              (select count(*)::text
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'get_production_rows'
                  and p.pronargs = 21) as rows_21,
              (select count(*)::text
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'get_production_rows_by_order'
                  and p.pronargs = 18) as by_order_18`,
    );
    expect(fns[0]?.rows_23).toBe("1");
    expect(fns[0]?.by_order_19).toBe("1");
    expect(fns[0]?.rows_21).toBe("0");
    expect(fns[0]?.by_order_18).toBe("0");

    // --- OF com pai + 2 filhos, cada um com seu KIT ---
    const { rows: orderRows } = await db.query<{ id: string }>(
      `insert into public.orders (code, type, customer_name, delivery_date)
       values ('OF-039', 'OF', 'Cliente 039', current_date + 10) returning id`,
    );
    const orderId = orderRows[0]?.id as string;
    // Raiz (pai) — o KIT do RAIZ nasce NAO_APLICAVEL no import; aqui criamos
    // explicitamente para provar que a agregação IGNORA a raiz.
    const { rows: roots } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, parent_item, description, quantity, unit_weight_kg)
       values ($1, 'P-039', 'Pai 039', 1, 5) returning id`,
      [orderId],
    );
    const rootId = roots[0]?.id as string;
    // 2 filhos.
    const { rows: children } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, parent_order_item_id, parent_item, description, quantity, unit_weight_kg)
       values ($1, $2, 'F-039-1', 'Filho 1', 3, 2),
              ($1, $2, 'F-039-2', 'Filho 2', 4, 2)
       returning id`,
      [orderId, rootId],
    );
    const child1 = children[0]?.id as string;
    const child2 = children[1]?.id as string;

    const { rows: kitRows } = await db.query<{ id: string }>(
      `select id from public.processes where code = 'KIT'`,
    );
    const kitId = kitRows[0]?.id as string;

    // --- Cenário 1: filhos NAO_INICIADO + NAO_APLICAVEL => agregado NAO_INICIADO ---
    // Raiz com KIT NAO_APLICAVEL (deve ser ignorado pela agregação).
    await db.query(
      `insert into public.production_processes (order_item_id, process_id, status)
       values ($1, $2, 'NAO_APLICAVEL')`,
      [rootId, kitId],
    );
    // Filho 1 aplicável NAO_INICIADO; filho 2 fora (NAO_APLICAVEL).
    await db.query(
      `insert into public.production_processes (order_item_id, process_id, status)
       values ($1, $2, 'NAO_INICIADO')`,
      [child1, kitId],
    );
    await db.query(
      `insert into public.production_processes (order_item_id, process_id, status)
       values ($1, $2, 'NAO_APLICAVEL')`,
      [child2, kitId],
    );

    type KitCell = {
      id: string | null;
      status: string;
      aggregated?: boolean;
      quantityPlanned: number | null;
      quantityCompleted: number | null;
    };

    // F2 (linha do pai): KIT agregado dos filhos = NAO_INICIADO (não o da raiz).
    const { rows: f2 } = await db.query<{ processes: Record<string, KitCell> }>(
      `select processes from public.get_production_rows(p_search => 'OF-039')`,
    );
    const f2Kit = f2[0]?.processes?.KIT;
    expect(f2Kit?.status).toBe("NAO_INICIADO");
    expect(f2Kit?.aggregated).toBe(true);
    expect(f2Kit?.id).toBeNull();

    // Gestão (uma linha por OF): mesmo agregado vindo dos filhos.
    const { rows: gestao } = await db.query<{ processes: Record<string, KitCell> }>(
      `select processes from public.get_production_rows_by_order(p_search => 'OF-039')`,
    );
    const gestaoKit = gestao[0]?.processes?.KIT;
    expect(gestaoKit?.status).toBe("NAO_INICIADO");
    // A célula da gestão é a agregada de escopo (done/applicable), sem id.
    expect(Number(gestaoKit?.quantityPlanned ?? 0)).toBeGreaterThanOrEqual(0);

    // --- Cenário 2: os DOIS filhos aplicáveis CONCLUIDOS => agregado CONCLUIDO ---
    await db.query(
      `update public.production_processes set status = 'CONCLUIDO'
        where order_item_id = any($1::uuid[]) and process_id = $2`,
      [[child1, child2], kitId],
    );
    const { rows: f2done } = await db.query<{ processes: Record<string, KitCell> }>(
      `select processes from public.get_production_rows(p_search => 'OF-039')`,
    );
    expect(f2done[0]?.processes?.KIT?.status).toBe("CONCLUIDO");

    // --- Cenário 3: nenhum filho aplicável => NAO_APLICAVEL (célula "—") ---
    await db.query(
      `update public.production_processes set status = 'NAO_APLICAVEL'
        where order_item_id = any($1::uuid[]) and process_id = $2`,
      [[child1, child2], kitId],
    );
    const { rows: f2na } = await db.query<{ processes: Record<string, KitCell> }>(
      `select processes from public.get_production_rows(p_search => 'OF-039')`,
    );
    expect(f2na[0]?.processes?.KIT?.status).toBe("NAO_APLICAVEL");

    await db.query(`delete from public.production_processes where order_item_id = any($1::uuid[])`, [
      [rootId, child1, child2],
    ]);
    await db.query(`delete from public.orders where id = $1`, [orderId]);
  });

  it("041: cards Atrasados/Expedição contam o conjunto FILTRADO (itens)", async () => {
    await asSuperUser(db);

    // DROP + recriação (mudou o tipo de retorno): continua UMA função por
    // nome e com a mesma aridade (23 params na F2, 19 na gestão).
    const { rows: fns } = await db.query<{
      rows_23: string;
      by_order_19: string;
      rows_all: string;
      by_order_all: string;
    }>(
      `select (select count(*)::text
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'get_production_rows'
                  and p.pronargs = 23) as rows_23,
              (select count(*)::text
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'get_production_rows_by_order'
                  and p.pronargs = 19) as by_order_19,
              (select count(*)::text
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'get_production_rows') as rows_all,
              (select count(*)::text
                 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'get_production_rows_by_order') as by_order_all`,
    );
    expect(fns[0]?.rows_23).toBe("1");
    expect(fns[0]?.by_order_19).toBe("1");
    expect(fns[0]?.rows_all).toBe("1");
    expect(fns[0]?.by_order_all).toBe("1");

    // --- Duas OFs: A com item atrasado + item expedido; B futura ---
    const { rows: orders } = await db.query<{ id: string; code: string }>(
      `insert into public.orders (code, type, customer_name, delivery_date)
       values ('OF-041-A', 'OF', 'Cliente 041', current_date - 2),
              ('OF-041-B', 'OF', 'Cliente 041', current_date + 10)
       returning id, code`,
    );
    const orderA = orders.find((o) => o.code === "OF-041-A")?.id as string;
    const orderB = orders.find((o) => o.code === "OF-041-B")?.id as string;

    // Itens raiz: A1 atrasado (sem linha de EXP), A2 expedido, B1 futuro.
    const { rows: items } = await db.query<{ id: string; parent_item: string }>(
      `insert into public.order_items (order_id, parent_item, description, quantity, unit_weight_kg)
       values ($1, 'A1-041', 'Atrasado 041', 2, 3),
              ($1, 'A2-041', 'Expedido 041', 4, 5),
              ($2, 'B1-041', 'Futuro 041', 1, 1)
       returning id, parent_item`,
      [orderA, orderB],
    );
    const itemA2 = items.find((i) => i.parent_item === "A2-041")?.id as string;

    const { rows: expRows } = await db.query<{ id: string }>(
      `select id from public.processes where code = 'EXP'`,
    );
    const expId = expRows[0]?.id as string;
    await db.query(
      `insert into public.production_processes (order_item_id, process_id, status)
       values ($1, $2, 'CONCLUIDO')`,
      [itemA2, expId],
    );

    type Totals = {
      total_count: number | string;
      overdue_count: number | string;
      overdue_qty: number | string;
      overdue_weight: number | string;
      expedition_count: number | string;
      expedition_qty: number | string;
      expedition_weight: number | string;
    };
    const totals = (row: Totals | undefined) => ({
      total: Number(row?.total_count ?? 0),
      overdueCount: Number(row?.overdue_count ?? 0),
      overdueQty: Number(row?.overdue_qty ?? 0),
      overdueWeight: Number(row?.overdue_weight ?? 0),
      expeditionCount: Number(row?.expedition_count ?? 0),
      expeditionQty: Number(row?.expedition_qty ?? 0),
      expeditionWeight: Number(row?.expedition_weight ?? 0),
    });

    // --- Fábrica 2 (linha = item): 3 itens, 1 atrasado, 1 expedido ---
    const { rows: f2All } = await db.query<Totals>(
      `select total_count, overdue_count, overdue_qty, overdue_weight,
              expedition_count, expedition_qty, expedition_weight
         from public.get_production_rows(p_search => 'OF-041')`,
    );
    expect(totals(f2All[0])).toEqual({
      total: 3,
      overdueCount: 1,
      overdueQty: 2,
      overdueWeight: 6,
      expeditionCount: 1,
      expeditionQty: 4,
      expeditionWeight: 20,
    });

    // Filtro reduz o recorte => os cards acompanham (eram globais antes).
    const { rows: f2B } = await db.query<Totals>(
      `select total_count, overdue_count, overdue_qty, overdue_weight,
              expedition_count, expedition_qty, expedition_weight
         from public.get_production_rows(p_search => 'OF-041-B')`,
    );
    expect(totals(f2B[0])).toEqual({
      total: 1,
      overdueCount: 0,
      overdueQty: 0,
      overdueWeight: 0,
      expeditionCount: 0,
      expeditionQty: 0,
      expeditionWeight: 0,
    });

    // Janela OVERDUE: lista = só o item atrasado (o expedido fica de fora).
    const { rows: f2Overdue } = await db.query<Totals>(
      `select total_count, overdue_count, overdue_qty, overdue_weight,
              expedition_count, expedition_qty, expedition_weight
         from public.get_production_rows(p_search => 'OF-041', p_delivery_filter => 'OVERDUE')`,
    );
    expect(totals(f2Overdue[0])).toEqual({
      total: 1,
      overdueCount: 1,
      overdueQty: 2,
      overdueWeight: 6,
      expeditionCount: 0,
      expeditionQty: 0,
      expeditionWeight: 0,
    });

    // --- Gestão (linha = OF, cards contam ITENS das OFs filtradas) ---
    const { rows: gAll } = await db.query<Totals>(
      `select total_count, overdue_count, overdue_qty, overdue_weight,
              expedition_count, expedition_qty, expedition_weight
         from public.get_production_rows_by_order(p_search => 'OF-041')`,
    );
    expect(totals(gAll[0])).toEqual({
      total: 2, // duas OFs na lista…
      overdueCount: 1, // …mas os cards contam ITENS (A1 atrasado).
      overdueQty: 2,
      overdueWeight: 6,
      expeditionCount: 1, // A2 expedido.
      expeditionQty: 4,
      expeditionWeight: 20,
    });

    // Filtro pela OF-041-B: lista = 1 OF e os cards zeram junto.
    const { rows: gB } = await db.query<Totals>(
      `select total_count, overdue_count, overdue_qty, overdue_weight,
              expedition_count, expedition_qty, expedition_weight
         from public.get_production_rows_by_order(p_search => 'OF-041-B')`,
    );
    expect(totals(gB[0])).toEqual({
      total: 1,
      overdueCount: 0,
      overdueQty: 0,
      overdueWeight: 0,
      expeditionCount: 0,
      expeditionQty: 0,
      expeditionWeight: 0,
    });

    // Janela OVERDUE na gestão: só a OF-041-A passa (B é futura) — e o
    // card de Expedição continua contando o ITEM expedido de dentro dela.
    const { rows: gOverdue } = await db.query<Totals>(
      `select total_count, overdue_count, overdue_qty, overdue_weight,
              expedition_count, expedition_qty, expedition_weight
         from public.get_production_rows_by_order(p_search => 'OF-041', p_delivery_filter => 'OVERDUE')`,
    );
    expect(totals(gOverdue[0])).toEqual({
      total: 1,
      overdueCount: 1,
      overdueQty: 2,
      overdueWeight: 6,
      expeditionCount: 1,
      expeditionQty: 4,
      expeditionWeight: 20,
    });

    await db.query(
      `delete from public.production_processes where order_item_id = any($1::uuid[])`,
      [items.map((i) => i.id)],
    );
    await db.query(`delete from public.orders where code in ('OF-041-A', 'OF-041-B')`);
  });

  it("051: matéria-prima de item COM PESO vira KG — e é idempotente", async () => {
    await asSuperUser(db);

    const { rows: order } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('OF-BF-051', 'OF') returning id`,
    );
    const orderId = order[0]?.id as string;

    const insertItem = async (
      description: string,
      quantity: number,
      unitWeightKg: number | null,
    ): Promise<string> => {
      const { rows } = await db.query<{ id: string }>(
        `insert into public.order_items (order_id, description, quantity, unit_weight_kg)
         values ($1, $2, $3, $4) returning id`,
        [orderId, description, quantity, unitWeightKg],
      );
      return rows[0]!.id;
    };

    const insertMaterial = (itemId: string, description: string, quantity: number, unit: string) =>
      db.query(
        `insert into public.order_item_materials (order_item_id, description, quantity, unit)
         values ($1, $2, $3, $4)`,
        [itemId, description, quantity, unit],
      );

    // (a) caso da importação de PLANILHA: UMA linha de MP em "UN" com a
    //     QUANTIDADE DE PEÇAS = quantidade do item (3 × 4,16 = 12,48 kg).
    const imported = await insertItem("Item importado", 3, 4.16);
    await insertMaterial(imported, "TB42.20X3.56", 3, "UN");

    // (b) item SEM peso: a MP continua em peças.
    const semPeso = await insertItem("Item sem peso", 2, null);
    await insertMaterial(semPeso, "Parafuso M8", 2, "UN");

    // (c) MP manual em "UN" que NÃO é a contagem do item (100 ≠ 2):
    //     não tem relação com o peso do item, fica intocada.
    const manual = await insertItem("Item manual", 2, 5);
    await insertMaterial(manual, "Parafuso M8", 100, "UN");

    // (d) item com VÁRIOS materiais: não dá para saber a fatia de peso
    //     de cada um — as duas linhas ficam como estão.
    const varios = await insertItem("Item com vários", 1, 10);
    await insertMaterial(varios, "Chapa 3mm", 1, "UN");
    await insertMaterial(varios, "Parafuso M8", 50, "UN");

    const migration = readFileSync(
      path.join(process.cwd(), "supabase", "migrations", "051_backfill_material_unit_kg.sql"),
      "utf8",
    );

    const state = async () => {
      const { rows } = await db.query<{
        description: string;
        quantity: string | number;
        unit: string;
      }>(
        `select m.description, m.quantity, m.unit
           from public.order_item_materials m
           join public.order_items i on i.id = m.order_item_id
          where i.order_id = $1
          order by i.description, m.description`,
        [orderId],
      );
      return rows.map((row) => ({
        description: row.description,
        quantity: Number(row.quantity),
        unit: row.unit,
      }));
    };

    await db.exec(migration);

    expect(await state()).toEqual([
      // (d) múltiplos materiais: nada muda.
      { description: "Chapa 3mm", quantity: 1, unit: "UN" },
      { description: "Parafuso M8", quantity: 50, unit: "UN" },
      // (a) vira KG com o PESO TOTAL do item (12,48) — mesma fonte do
      //     fallback de peso que a tela já usava (qtd × peso unit.).
      { description: "TB42.20X3.56", quantity: 12.48, unit: "KG" },
      // (c) quantidade ≠ quantidade do item: continua em peças.
      { description: "Parafuso M8", quantity: 100, unit: "UN" },
      // (b) sem peso no item: continua em peças.
      { description: "Parafuso M8", quantity: 2, unit: "UN" },
    ]);

    // Idempotente: rodar de novo não muda nada (a linha já saiu de "UN").
    await db.exec(migration);
    expect(await state()).toEqual([
      { description: "Chapa 3mm", quantity: 1, unit: "UN" },
      { description: "Parafuso M8", quantity: 50, unit: "UN" },
      { description: "TB42.20X3.56", quantity: 12.48, unit: "KG" },
      { description: "Parafuso M8", quantity: 100, unit: "UN" },
      { description: "Parafuso M8", quantity: 2, unit: "UN" },
    ]);

    await db.query(`delete from public.orders where code = 'OF-BF-051'`);
    await asSuperUser(db);
  });

  it("052: save_romaneio_conference grava materiais com upsert", async () => {
    const { rows } = await db.query<{ prosrc: string | null }>(
      `select prosrc from pg_proc
        where proname = 'save_romaneio_conference'
          and pronamespace = 'public'::regnamespace`,
    );
    expect(rows).toHaveLength(1);

    // A 048 só atualizava linhas EXISTENTES em romaneio_materials
    // (silent-ignore — a recebida da ficha se perdia); a 052 faz
    // upsert pela chave unique (romaneio_id, description, unit).
    // O comportamento é coberto de ponta a ponta em romaneio.test.ts.
    const source = rows[0]?.prosrc ?? "";
    expect(source).toContain("insert into public.romaneio_materials");
    expect(source).toContain("on conflict (romaneio_id, description, unit)");
    expect(source).not.toContain(
      "update public.romaneio_materials",
    );
  });
});

describe("RLS", () => {
  it("anon não lê dados operacionais", async () => {
    await asUser(db, "anon", null);
    await expect(db.query("select id from public.orders")).rejects.toThrow();
    await asSuperUser(db);
  });

  it("OPERADOR_F1 não insere pedidos (42501)", async () => {
    const operador = await createUser(db, "op2@serralheria.com", "OPERADOR_F1");
    await asUser(db, "authenticated", operador);
    await expect(
      db.query(`insert into public.orders (code, type) values ('OF-RLS-1', 'OF')`),
    ).rejects.toThrow();
    await asSuperUser(db);
  });

  it("GESTOR insere pedidos e itens", async () => {
    const gestor = await createUser(db, "gestor@serralheria.com", "GESTOR");
    await asUser(db, "authenticated", gestor);
    const { rows } = await db.query<{ id: string }>(
      `insert into public.orders (code, type, customer_name, status)
       values ('OF-RLS-2', 'OF', 'Cliente', 'PLANEJADO') returning id`,
    );
    expect(rows[0]?.id).toBeTruthy();
    await asSuperUser(db);
  });

  it("GESTOR com orders.delete exclui uma OF e seus itens", async () => {
    await asSuperUser(db);
    const { rows: orders } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('OF-RLS-DELETE-GESTOR', 'OF') returning id`,
    );
    const orderId = orders[0]?.id as string;
    const { rows: items } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, description, quantity)
       values ($1, 'Item removido em cascata', 1) returning id`,
      [orderId],
    );
    const itemId = items[0]?.id as string;
    const gestor = await createUser(db, "gestor-delete@serralheria.com", "GESTOR");

    await asUser(db, "authenticated", gestor);
    const deleted = await db.query<{ id: string }>(
      "delete from public.orders where id = $1 returning id",
      [orderId],
    );
    expect(deleted.rows.map((row) => row.id)).toEqual([orderId]);

    await asSuperUser(db);
    const { rows: remainingItems } = await db.query<{ id: string }>(
      "select id from public.order_items where id = $1",
      [itemId],
    );
    expect(remainingItems).toHaveLength(0);
  });

  it("RLS não exclui pedido quando orders.delete foi negada", async () => {
    await asSuperUser(db);
    const { rows: orders } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('OF-RLS-DELETE-DENIED', 'OF') returning id`,
    );
    const orderId = orders[0]?.id as string;
    const gestor = await createUser(db, "gestor-delete-denied@serralheria.com", "GESTOR");
    await db.query(
      `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
       values ($1, 'orders.delete', false)`,
      [gestor],
    );

    await asUser(db, "authenticated", gestor);
    const deleted = await db.query<{ id: string }>(
      "delete from public.orders where id = $1 returning id",
      [orderId],
    );
    expect(deleted.rows).toHaveLength(0);

    await asSuperUser(db);
    const { rows: remainingOrders } = await db.query<{ id: string }>(
      "select id from public.orders where id = $1",
      [orderId],
    );
    expect(remainingOrders).toHaveLength(1);
  });

  it("VISUALIZADOR sem orders.delete não exclui pedidos", async () => {
    await asSuperUser(db);
    const { rows: orders } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('OF-RLS-DELETE-VIEWER', 'OF') returning id`,
    );
    const orderId = orders[0]?.id as string;
    const viewer = await createUser(db, "viewer-delete@serralheria.com", "VISUALIZADOR");

    await asUser(db, "authenticated", viewer);
    const deleted = await db.query<{ id: string }>(
      "delete from public.orders where id = $1 returning id",
      [orderId],
    );
    expect(deleted.rows).toHaveLength(0);

    await asSuperUser(db);
    const { rows: remainingOrders } = await db.query<{ id: string }>(
      "select id from public.orders where id = $1",
      [orderId],
    );
    expect(remainingOrders).toHaveLength(1);
  });

  it("ADMIN gerencia processos; GESTOR não", async () => {
    const admin = await createUser(db, "admin@serralheria.com", "ADMIN");
    const gestor = await createUser(db, "gestor2@serralheria.com", "GESTOR");

    await asUser(db, "authenticated", gestor);
    await expect(
      db.query(`insert into public.processes (code, name) values ('PINTURA', 'PINTURA')`),
    ).rejects.toThrow();
    await asSuperUser(db);

    await asUser(db, "authenticated", admin);
    const { rows } = await db.query<{ id: string }>(
      `insert into public.processes (code, name, display_order)
       values ('PINTURA', 'PINTURA', 130) returning id`,
    );
    expect(rows[0]?.id).toBeTruthy();
    await asSuperUser(db);
  });

  it("não é possível editar o histórico de eventos", async () => {
    const gestor = await createUser(db, "gestor3@serralheria.com", "GESTOR");
    await asUser(db, "authenticated", gestor);
    await expect(db.query(`update public.production_events set notes = 'x'`)).rejects.toThrow();
    await asSuperUser(db);
  });

  it("VISUALIZADOR é somente leitura (nenhuma linha alterada)", async () => {
    await asSuperUser(db);
    const { rows: orderRows } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('OF-READ-1', 'OF') returning id`,
    );
    const orderId = orderRows[0]?.id as string;
    const { rows: itemRows } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, description, quantity)
       values ($1, 'Item leitura', 1) returning id`,
      [orderId],
    );
    const { rows: processRows } = await db.query<{ id: string }>(
      `insert into public.processes (code, name, display_order)
       values ('TESTPROC', 'TESTPROC', 999) returning id`,
    );
    await db.query(
      `insert into public.production_processes (order_item_id, process_id, status)
       values ($1, $2, 'NAO_INICIADO')`,
      [itemRows[0]?.id, processRows[0]?.id],
    );

    const viewer = await createUser(db, "viewer@serralheria.com", "VISUALIZADOR");
    await asUser(db, "authenticated", viewer);
    const result = await db.query(`update public.production_processes set status = 'CONCLUIDO'`);
    expect(result.affectedRows).toBe(0);
    await asSuperUser(db);
  });

  it("055: perfis por fábrica — CHECK com os 5 valores e escrita de produção do OPERADOR_F2", async () => {
    await asSuperUser(db);

    const f1 = await createUser(db, "op-f1@serralheria.com", "OPERADOR_F1");
    const f2 = await createUser(db, "op-f2@serralheria.com", "OPERADOR_F2");
    await db.query(
      `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
       values ($1, 'production.update_status', true)`,
      [f1],
    );

    // O valor antigo 'OPERADOR' deixou de existir na constraint (055).
    await expect(
      db.query(`update public.profiles set role = 'OPERADOR' where id = $1`, [f2]),
    ).rejects.toThrow();
    const { rows: roleAfter } = await db.query<{ role: string }>(
      `select role from public.profiles where id = $1`,
      [f2],
    );
    expect(roleAfter[0]?.role).toBe("OPERADOR_F2");

    // OPERADOR_F2 escreve em production_processes/production_events (RLS 055).
    const { rows: orderRows } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('OF-055-RLS', 'OF') returning id`,
    );
    const { rows: itemRows } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, description, quantity)
       values ($1, 'Item 055', 1) returning id`,
      [orderRows[0]?.id],
    );
    const { rows: processRows } = await db.query<{ id: string }>(
      `insert into public.processes (code, name, display_order)
       values ('PROC055', 'PROC055', 998) returning id`,
    );
    const { rows: ppRows } = await db.query<{ id: string }>(
      `insert into public.production_processes (order_item_id, process_id, status)
       values ($1, $2, 'NAO_INICIADO') returning id`,
      [itemRows[0]?.id, processRows[0]?.id],
    );

    await asUser(db, "authenticated", f2);
    const updated = await db.query(
      `update public.production_processes set status = 'CONCLUIDO' where id = $1`,
      [ppRows[0]?.id],
    );
    expect(updated.affectedRows).toBe(1);
    await db.query(
      `insert into public.production_events (production_process_id, user_id, event_type, new_status)
       values ($1, $2, 'STATUS', 'CONCLUIDO')`,
      [ppRows[0]?.id, f2],
    );
    await asSuperUser(db);

    // OPERADOR_F1 mantém os mesmos direitos de escrita de produção.
    await asUser(db, "authenticated", f1);
    const updatedF1 = await db.query(
      `update public.production_processes set status = 'NAO_APLICAVEL' where id = $1`,
      [ppRows[0]?.id],
    );
    expect(updatedF1.affectedRows).toBe(1);
    await asSuperUser(db);
  });
});

describe("075_weight_two_decimals", () => {
  it("arredonda cálculos proporcionais nas RPCs vigentes", async () => {
    const { rows } = await db.query<{ proname: string; prosrc: string }>(
      `select p.proname, p.prosrc
         from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public'
          and p.proname in (
            'get_romaneios_page',
            'get_production_rows',
            'get_child_item_groups',
            'get_completed_weight_stats'
          )`,
    );
    const source = Object.fromEntries(rows.map((row) => [row.proname, row.prosrc]));
    expect(source.get_romaneios_page).toContain("round(coalesce(sum(case");
    expect(source.get_production_rows).toContain("round(greatest(oi.total_weight_kg");
    expect(source.get_child_item_groups).toContain(
      "round(oi.total_weight_kg * pb.qty / pb.planned, 2)",
    );
    expect(source.get_completed_weight_stats).toContain("), 2) as weight_kg");
  });

  it("arredonda pesos novos, corrige o histórico e elimina saldo MP de 0,001 kg", async () => {
    await asSuperUser(db);
    const { rows: orderRows } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('OF-075-WEIGHT', 'OF') returning id`,
    );
    const orderId = orderRows[0]?.id as string;
    const { rows: itemRows } = await db.query<{ id: string; unit_weight_kg: string; total_weight_kg: string }>(
      `insert into public.order_items (order_id, description, quantity, unit_weight_kg)
       values ($1, 'Item peso', 2, 1.005)
       returning id, unit_weight_kg, total_weight_kg`,
      [orderId],
    );
    const itemId = itemRows[0]?.id as string;
    expect(Number(itemRows[0]?.unit_weight_kg)).toBe(1.01);
    expect(Number(itemRows[0]?.total_weight_kg)).toBe(2.02);

    const { rows: materialRows } = await db.query<{ id: string; quantity: string }>(
      `insert into public.order_item_materials (order_item_id, description, quantity, unit)
       values ($1, 'Chapa 075', 20.001, 'KG')
       returning id, quantity`,
      [itemId],
    );
    expect(Number(materialRows[0]?.quantity)).toBe(20);

    const { rows: receiptRows } = await db.query<{ id: string }>(
      `insert into public.mp_receipts (order_id, entry_number, entry_date)
       values ($1, 'NF-075', current_date) returning id`,
      [orderId],
    );
    const { rows: receiptMaterialRows } = await db.query<{ id: string; quantity_kg: string }>(
      `insert into public.mp_receipt_materials (
         mp_receipt_id, material_key, material_description, material_unit, quantity_kg
       ) values ($1, 'CHAPA 075::KG', 'Chapa 075', 'KG', 20.001)
       returning id, quantity_kg`,
      [receiptRows[0]?.id],
    );
    expect(Number(receiptMaterialRows[0]?.quantity_kg)).toBe(20);

    const { rows: balanceRows } = await db.query<{ need_kg: string; received_kg: string; balance_kg: string }>(
      `select need_kg, received_kg, balance_kg
         from public.mp_order_materials($1)
        where material_key = 'CHAPA 075::KG'`,
      [orderId],
    );
    expect(balanceRows[0]).toEqual({ need_kg: "20", received_kg: "20", balance_kg: "0" });

    const { rows: selectorRows } = await db.query<{ pending: string }>(
      `select count(*)::text as pending
         from public.get_mp_receipt_customers() c
        where c.ofs @> '[{"code":"OF-075-WEIGHT"}]'::jsonb`,
    );
    expect(selectorRows[0]?.pending).toBe("0");

    // O histórico anterior à 075 pode conter 3 casas; o backfill arredonda
    // unitário e recalcula o total com o unitário já normalizado.
    await db.exec(`alter table public.order_items disable trigger order_items_total_weight`);
    await db.exec(`alter table public.order_item_materials disable trigger order_item_materials_weight_scale`);
    await db.exec(`alter table public.mp_receipt_materials disable trigger mp_receipt_materials_weight_scale`);
    await db.query(
      `update public.order_items
          set unit_weight_kg = 1.005, total_weight_kg = 2.01
        where id = $1`,
      [itemId],
    );
    await db.query(
      `update public.order_item_materials set quantity = 20.001 where id = $1`,
      [materialRows[0]?.id],
    );
    await db.query(
      `update public.mp_receipt_materials set quantity_kg = 20.001 where id = $1`,
      [receiptMaterialRows[0]?.id],
    );
    await db.exec(`alter table public.order_items enable trigger order_items_total_weight`);
    await db.exec(`alter table public.order_item_materials enable trigger order_item_materials_weight_scale`);
    await db.exec(`alter table public.mp_receipt_materials enable trigger mp_receipt_materials_weight_scale`);
    const migration = readFileSync(
      path.join(process.cwd(), "supabase", "migrations", "075_weight_two_decimals.sql"),
      "utf8",
    );
    await db.exec(migration);

    const { rows: historyRows } = await db.query<{ unit_weight_kg: string; total_weight_kg: string }>(
      `select unit_weight_kg, total_weight_kg from public.order_items where id = $1`,
      [itemId],
    );
    expect(Number(historyRows[0]?.unit_weight_kg)).toBe(1.01);
    expect(Number(historyRows[0]?.total_weight_kg)).toBe(2.02);
    const { rows: backfilledMaterials } = await db.query<{ quantity: string }>(
      `select quantity from public.order_item_materials where id = $1`,
      [materialRows[0]?.id],
    );
    const { rows: backfilledReceipt } = await db.query<{ quantity_kg: string }>(
      `select quantity_kg from public.mp_receipt_materials where id = $1`,
      [receiptMaterialRows[0]?.id],
    );
    expect(Number(backfilledMaterials[0]?.quantity)).toBe(20);
    expect(Number(backfilledReceipt[0]?.quantity_kg)).toBe(20);
    await db.query(`delete from public.orders where id = $1`, [orderId]);
  });

  it("mantém quantidades não ponderais e unidades de material diferentes de KG intactas", async () => {
    await asSuperUser(db);
    const { rows: orderRows } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('OF-075-UNITS', 'OF') returning id`,
    );
    const { rows: itemRows } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, description, quantity)
       values ($1, 'Item unidades', 1) returning id`,
      [orderRows[0]?.id],
    );
    const { rows: materialRows } = await db.query<{ quantity: string }>(
      `insert into public.order_item_materials (order_item_id, description, quantity, unit)
       values ($1, 'Perfil', 1.234, 'M')
       returning quantity`,
      [itemRows[0]?.id],
    );
    expect(Number(materialRows[0]?.quantity)).toBe(1.234);
    await db.query(`delete from public.orders where id = $1`, [orderRows[0]?.id]);
  });
});

describe("claim_first_admin", () => {
  it("promove o primeiro usuário quando não há administrador", async () => {
    // garante cenário: nenhum ADMIN existente
    await asSuperUser(db);
    await db.query(`update public.profiles set role = 'OPERADOR_F1' where role = 'ADMIN'`);

    const uid = await createUser(db, "primeiro@serralheria.com");
    await asUser(db, "authenticated", uid);

    const { rows } = await db.query<{ result: { claimed: boolean } }>(
      "select public.claim_first_admin() as result",
    );
    expect(rows[0]?.result.claimed).toBe(true);

    await asSuperUser(db);
    const { rows: profile } = await db.query<{ role: string }>(
      "select role from public.profiles where id = $1",
      [uid],
    );
    expect(profile[0]?.role).toBe("ADMIN");
  });

  it("não promove outro usuário se já existe administrador", async () => {
    const uid = await createUser(db, "segundo@serralheria.com");
    await asUser(db, "authenticated", uid);
    const { rows } = await db.query<{ result: { claimed: boolean } }>(
      "select public.claim_first_admin() as result",
    );
    expect(rows[0]?.result.claimed).toBe(false);
    await asSuperUser(db);
  });
});
describe("080_completed_weight_mp_receipts", () => {
  it("grava o espelho do MP ao meio-dia UTC e corrige o histórico à meia-noite", async () => {
    await asSuperUser(db);
    const { rows: orderRows } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('OF-080-MIRROR', 'OF') returning id`,
    );
    const orderId = orderRows[0]?.id as string;
    const { rows: itemRows } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, description, quantity, unit_weight_kg)
       values ($1, 'Item espelho 080', 1, 41.63), ($1, 'Item espelho 080 novo', 1, 41.63)
       returning id`,
      [orderId],
    );
    const oldItemId = itemRows[0]?.id as string;
    const newItemId = itemRows[1]?.id as string;
    const userId = await createUser(db, "mp080@serralheria.com");

    // Histórico no formato antigo: meia-noite UTC.
    await db.query(
      `insert into public.production_processes
         (order_item_id, process_id, status, quantity_planned, quantity_completed, completed_at)
       select $1, p.id, 'CONCLUIDO', 41.63, 41.63, '2026-11-04 00:00:00+00'
         from public.processes p where p.code = 'MP'`,
      [oldItemId],
    );

    const migration = readFileSync(
      path.join(process.cwd(), "supabase", "migrations", "080_completed_weight_mp_receipts.sql"),
      "utf8",
    );
    await db.exec(migration);

    const { rows: backfilled } = await db.query<{ utc: string }>(
      `select (pp.completed_at at time zone 'UTC')::text as utc
         from public.production_processes pp
         join public.processes pr on pr.id = pp.process_id
        where pp.order_item_id = $1 and pr.code = 'MP'`,
      [oldItemId],
    );
    expect(backfilled[0]?.utc).toBe("2026-11-04 12:00:00");

    // Novo recebimento: o espelho nasce ao meio-dia UTC da data da nota.
    await db.query(
      `select public.mp_receipt_apply($1, 100, 41.63, 'TOTAL', '2026-11-05', $2)`,
      [newItemId, userId],
    );
    const { rows: created } = await db.query<{ utc: string }>(
      `select (pp.completed_at at time zone 'UTC')::text as utc
         from public.production_processes pp
         join public.processes pr on pr.id = pp.process_id
        where pp.order_item_id = $1 and pr.code = 'MP'`,
      [newItemId],
    );
    expect(created[0]?.utc).toBe("2026-11-05 12:00:00");

    await db.query(`delete from public.orders where id = $1`, [orderId]);
  });
});

describe.skip("096_recruitment_vacancies (fluxo de referências antigo)", () => {
  it("restringe vagas e candidatos à equipe de recrutamento", async () => {
    const managerId = await createUser(db, "recruitment-manager@test.local", "GESTOR");
    const operatorId = await createUser(db, "recruitment-operator@test.local", "OPERADOR_F1");

    await asUser(db, "authenticated", managerId);
    const { rows: vacancyRows } = await db.query<{ id: string }>(
      `insert into public.recruitment_vacancies (title, customer, department)
       values ('Soldador', 'Cliente da OF', 'Produção') returning id`,
    );
    const vacancyId = vacancyRows[0]?.id as string;
    const { rows: candidateRows } = await db.query<{ id: string }>(
      `insert into public.recruitment_candidates (vacancy_id, name, email)
       values ($1, 'Candidato de teste', 'candidato@test.local') returning id`,
      [vacancyId],
    );
    expect(candidateRows).toHaveLength(1);
    await db.query(
      `update public.recruitment_candidates
          set stage = 'CONTRATADO', hired_at = current_date
        where id = $1`,
      [candidateRows[0]?.id],
    );
    const { rows: unchangedStatus } = await db.query<{ status: string }>(
      `select status from public.recruitment_vacancies where id = $1`,
      [vacancyId],
    );
    expect(unchangedStatus[0]?.status).toBe("VAGAS_ABERTAS");
    await db.query(
      `update public.recruitment_vacancies
          set status = 'CONTRATADOS', selected_candidate_id = $2
        where id = $1`,
      [vacancyId, candidateRows[0]?.id],
    );

    await asUser(db, "authenticated", operatorId);
    const { rows: hiddenVacancies } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.recruitment_vacancies`,
    );
    const { rows: hiddenCandidates } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.recruitment_candidates`,
    );
    expect(hiddenVacancies[0]?.count).toBe(0);
    expect(hiddenCandidates[0]?.count).toBe(0);
    await expect(
      db.query(
        `insert into public.recruitment_candidates (vacancy_id, name)
         values ($1, 'Candidato sem acesso')`,
        [vacancyId],
      ),
    ).rejects.toThrow();

    await asSuperUser(db);
    await db.query(`delete from public.recruitment_vacancies where id = $1`, [vacancyId]);
  });
});

describe.skip("099_recruitment_approved_roles (modelo aposentado)", () => {
  it("vincula cargos aprovados a clientes da árvore e restringe o acesso ao recrutamento", async () => {
    await asSuperUser(db);
    const { rows: clientRows } = await db.query<{ id: string }>(
      `insert into public.employee_allocation_nodes
         (company_code, company_name, parent_id, node_type, name)
       values ('CLIENTES', 'Clientes', null, 'CLIENT', 'Cliente de teste de cargo')
       returning id`,
    );
    const clientId = clientRows[0]?.id as string;
    const managerId = await createUser(db, "approved-role-manager@test.local", "GESTOR");
    const operatorId = await createUser(db, "approved-role-operator@test.local", "OPERADOR_F1");

    await asUser(db, "authenticated", managerId);
    const { rows: functionRows } = await db.query<{ id: string }>(
      `insert into public.recruitment_functions (client_id, name)
       values ($1, 'Soldador') returning id`,
      [clientId],
    );
    const { rows: roleRows } = await db.query<{ id: string }>(
      `insert into public.recruitment_approved_roles (function_id, client_id, name, level)
       values ($1, $2, 'Soldador', 'Nível inicial') returning id`,
      [functionRows[0]?.id, clientId],
    );
    const roleId = roleRows[0]?.id as string;
    const { rows: vacancyRows } = await db.query<{ approved_role_id: string }>(
      `insert into public.recruitment_vacancies (title, department, approved_role_id)
       values ('Soldador', 'Solda', $1) returning approved_role_id`,
      [roleId],
    );
    expect(vacancyRows[0]?.approved_role_id).toBe(roleId);

    await asUser(db, "authenticated", operatorId);
    const { rows: hiddenRoles } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.recruitment_approved_roles`,
    );
    expect(hiddenRoles[0]?.count).toBe(0);
    await expect(
      db.query(
        `insert into public.recruitment_approved_roles (client_id, name)
         values ($1, 'Cargo sem acesso')`,
        [clientId],
      ),
    ).rejects.toThrow();

    await asSuperUser(db);
    await db.query(`delete from public.recruitment_vacancies where approved_role_id = $1`, [roleId]);
    await db.query(`delete from public.recruitment_approved_roles where id = $1`, [roleId]);
    await db.query(`delete from public.recruitment_functions where id = $1`, [functionRows[0]?.id]);
    await db.query(`delete from public.employee_allocation_nodes where id = $1`, [clientId]);
  });
});

describe.skip("120_workforce_function_levels (modelo aposentado)", () => {
  it("migre cada cargo antigo para uma função com nível, preservando IDs e vínculos de vagas", async () => {
    const legacy = await createTestDatabase({ maxMigration: "119_workforce_costs.sql" });
    try {
      const { rows: clientRows } = await legacy.db.query<{ id: string }>(
        `insert into public.employee_allocation_nodes
           (company_code, company_name, parent_id, node_type, name)
         values ('CLIENTES', 'Clientes', null, 'CLIENT', 'Cliente de migração')
         returning id`,
      );
      const clientId = clientRows[0]?.id as string;
      const { rows: roleRows } = await legacy.db.query<{ id: string }>(
        `insert into public.recruitment_approved_roles
           (client_id, name, description, level, base_salary)
         values ($1, 'Soldador', 'Função de solda', 'Pleno', 2800)
         returning id`,
        [clientId],
      );
      const roleId = roleRows[0]?.id as string;
      await legacy.db.query(
        `insert into public.recruitment_vacancies (title, department, approved_role_id)
         values ('Soldador', 'Solda', $1)`,
        [roleId],
      );

      const migration = readFileSync(
        path.join(process.cwd(), "supabase", "migrations", "120_workforce_function_levels.sql"),
        "utf8",
      );
      await legacy.db.exec(migration);

      const { rows: migratedRows } = await legacy.db.query<{
        id: string;
        function_id: string;
        name: string;
        level: string;
        base_salary: number | string;
      }>(
        `select id, function_id, name, level, base_salary
           from public.recruitment_approved_roles
          where id = $1`,
        [roleId],
      );
      expect(migratedRows).toHaveLength(1);
      expect(migratedRows[0]).toMatchObject({
        id: roleId,
        function_id: expect.any(String),
        name: "Soldador",
        level: "Pleno",
      });
      expect(Number(migratedRows[0]?.base_salary)).toBe(2800);
      const { rows: functionRows } = await legacy.db.query<{ name: string; description: string | null }>(
        `select name, description from public.recruitment_functions where id = $1`,
        [migratedRows[0]?.function_id],
      );
      expect(functionRows).toEqual([{ name: "Soldador", description: "Função de solda" }]);
      const { rows: vacancyRows } = await legacy.db.query<{ approved_role_id: string }>(
        `select approved_role_id from public.recruitment_vacancies`,
      );
      expect(vacancyRows).toEqual([{ approved_role_id: roleId }]);
    } finally {
      await legacy.close();
    }
  });
});

describe.skip("121_auto_cost_item_codes (cadastros aposentados)", () => {
  it("gera códigos crescentes quando o cadastro não informa código e preserva códigos explícitos", async () => {
    await asSuperUser(db);
    const { rows: clientRows } = await db.query<{ id: string }>(
      `insert into public.employee_allocation_nodes
         (company_code, company_name, parent_id, node_type, name)
       values ('CLIENTES', 'Clientes', null, 'CLIENT', 'Cliente de teste de códigos')
       returning id`,
    );
    const clientId = clientRows[0]?.id as string;
    const insertAutoItem = async (category: "TRIBUTO" | "BENEFICIO") => {
      const { rows } = await db.query<{ id: string; code: string }>(
        `insert into public.cost_items
           (client_id, category, code, name, value_type, value)
         values ($1, $2, '', 'Item de teste', 'FIXO', 10)
         returning id, code`,
        [clientId, category],
      );
      return rows[0]!;
    };

    const first = await insertAutoItem("TRIBUTO");
    const second = await insertAutoItem("BENEFICIO");
    expect(first.code).toMatch(/^AUTO-\d{6,}$/);
    expect(Number(second.code.slice(5))).toBe(Number(first.code.slice(5)) + 1);

    const { rows: explicitRows } = await db.query<{ code: string }>(
      `insert into public.cost_items
         (client_id, category, code, name, value_type, value)
       values ($1, 'OUTRA_DESPESA', 'LEGADO-42', 'Código preservado', 'FIXO', 10)
       returning code`,
      [clientId],
    );
    expect(explicitRows[0]?.code).toBe("LEGADO-42");

    await db.query(`delete from public.cost_items where client_id = $1`, [clientId]);
    await db.query(`delete from public.employee_allocation_nodes where id = $1`, [clientId]);
  });
});

describe.skip("122_workforce_tax_tables (vínculos por cliente aposentados)", () => {
  it("copia tributos por cliente para uma tabela reutilizável e preserva benefícios e exceções por cargo", async () => {
    const legacy = await createTestDatabase({ maxMigration: "121_auto_cost_item_codes.sql" });
    try {
      const { rows: clientRows } = await legacy.db.query<{ id: string }>(
        `insert into public.employee_allocation_nodes
           (company_code, company_name, parent_id, node_type, name)
         values ('CLIENTES', 'Clientes', null, 'CLIENT', 'Cliente tributário legado')
         returning id`,
      );
      const clientId = clientRows[0]?.id as string;
      const { rows: functionRows } = await legacy.db.query<{ id: string }>(
        `insert into public.recruitment_functions (client_id, name)
         values ($1, 'Soldador') returning id`,
        [clientId],
      );
      const { rows: roleRows } = await legacy.db.query<{ id: string }>(
        `insert into public.recruitment_approved_roles (function_id, client_id, name, level)
         values ($1, $2, 'Soldador', 'Pleno') returning id`,
        [functionRows[0]?.id, clientId],
      );
      const roleId = roleRows[0]?.id as string;
      const { rows: clientTaxRows } = await legacy.db.query<{ id: string }>(
        `insert into public.cost_items
           (client_id, category, code, name, value_type, value, calc_group)
         values ($1, 'TRIBUTO', 'INSS', 'INSS patronal', 'PERCENTUAL', 20, 'CONTRIBUICAO_PATRONAL')
         returning id`,
        [clientId],
      );
      const { rows: benefitRows } = await legacy.db.query<{ id: string }>(
        `insert into public.cost_items
           (client_id, category, code, name, value_type, value)
         values ($1, 'BENEFICIO', 'VA', 'Vale alimentação', 'FIXO', 500)
         returning id`,
        [clientId],
      );
      const { rows: roleTaxRows } = await legacy.db.query<{ id: string }>(
        `insert into public.cost_items
           (client_id, role_id, category, code, name, value_type, value)
         values ($1, $2, 'TRIBUTO', 'ADICIONAL', 'Adicional do cargo', 'PERCENTUAL', 1)
         returning id`,
        [clientId, roleId],
      );

      const migration = readFileSync(
        path.join(process.cwd(), "supabase", "migrations", "122_workforce_tax_tables.sql"),
        "utf8",
      );
      await legacy.db.exec(migration);

      const { rows: assignments } = await legacy.db.query<{ client_id: string; tax_table_id: string }>(
        `select client_id, tax_table_id from public.workforce_tax_table_assignments`,
      );
      expect(assignments).toHaveLength(1);
      expect(assignments[0]?.client_id).toBe(clientId);

      const { rows: migratedTax } = await legacy.db.query<{ id: string; tax_table_id: string; code: string }>(
        `select id, tax_table_id, code from public.workforce_tax_table_items`,
      );
      expect(migratedTax).toEqual([
        {
          id: clientTaxRows[0]?.id,
          tax_table_id: assignments[0]?.tax_table_id,
          code: "INSS",
        },
      ]);

      const { rows: legacyRows } = await legacy.db.query<{
        id: string;
        category: string;
        role_id: string | null;
        active: boolean;
      }>(
        `select id, category, role_id, active
           from public.cost_items
          order by code`,
      );
      expect(legacyRows).toEqual([
        { id: roleTaxRows[0]?.id, category: "TRIBUTO", role_id: roleId, active: true },
        { id: clientTaxRows[0]?.id, category: "TRIBUTO", role_id: null, active: false },
        { id: benefitRows[0]?.id, category: "BENEFICIO", role_id: null, active: true },
      ]);
    } finally {
      await legacy.close();
    }
  });

  it("permite uma tabela compartilhada por várias sub-obras e mantém somente um vínculo por sub-obra", async () => {
    await asSuperUser(db);
    const insertLocation = async (name: string) => {
      const { rows: clientRows } = await db.query<{ id: string }>(
        `insert into public.employee_allocation_nodes
           (company_code, company_name, parent_id, node_type, name)
         values ('CLIENTES', 'Clientes', null, 'CLIENT', $1)
         returning id`,
        [`Obra ${name}`],
      );
      const clientId = clientRows[0]?.id as string;
      const { rows: locationRows } = await db.query<{ id: string }>(
        `insert into public.employee_allocation_nodes
           (company_code, company_name, parent_id, node_type, name)
         values ('CLIENTES', 'Clientes', $1, 'LOCATION', $2)
         returning id`,
        [clientId, name],
      );
      return locationRows[0]?.id as string;
    };
    const locationOne = await insertLocation("Sub-obra tabela compartilhada A");
    const locationTwo = await insertLocation("Sub-obra tabela compartilhada B");
    const { rows: firstTableRows } = await db.query<{ id: string }>(
      `insert into public.workforce_tax_tables (name) values ('Tabela compartilhada') returning id`,
    );
    const { rows: replacementTableRows } = await db.query<{ id: string }>(
      `insert into public.workforce_tax_tables (name) values ('Tabela substituta') returning id`,
    );
    const firstTableId = firstTableRows[0]?.id as string;
    const replacementTableId = replacementTableRows[0]?.id as string;
    const managerId = await createUser(db, "tax-table-manager@test.local", "GESTOR");

    await asUser(db, "authenticated", managerId);
    await db.query(
      `select public.save_workforce_tax_table_locations($1, array[$2, $3]::uuid[], current_date, null)`,
      [firstTableId, locationOne, locationTwo],
    );
    await db.query(
      `select public.save_workforce_tax_table_locations($1, array[$2]::uuid[], current_date, null)`,
      [replacementTableId, locationOne],
    );
    const { rows: assignments } = await db.query<{
      location_id: string;
      tax_table_id: string;
    }>(
      `select location_id, tax_table_id
         from public.workforce_tax_table_assignments
        where location_id = any(array[$1, $2]::uuid[])
        order by location_id`,
      [locationOne, locationTwo],
    );
    expect(assignments).toEqual(expect.arrayContaining([
      { location_id: locationOne, tax_table_id: replacementTableId },
      { location_id: locationTwo, tax_table_id: firstTableId },
    ]));
  });
});

describe("123_tax_table_excel_rate_form", () => {
  it("salva as alíquotas dos cabeçalhos e calcula as duas bases da multa com um único campo", async () => {
    await asSuperUser(db);
    const managerId = await createUser(db, "tax-rate-form-manager@test.local", "GESTOR");
    const rates = {
      CPP: 20,
      RAT: 2.9,
      TERCEIROS: 5.8,
      FGTS: 8,
      PROV_13: 8.33,
      PROV_FERIAS: 8.33,
      PROV_1_3: 2.78,
      INSS_PROV: 100,
      FGTS_PROV: 100,
      AVISO_PREVIO: 8.33,
      FGTS_AVISO: 100,
      MULTA_FGTS: 40,
      ABONO_FINAL_ANO: 250,
    };

    await asUser(db, "authenticated", managerId);
    const { rows: savedRows } = await db.query<{ id: string }>(
      `select public.save_workforce_tax_table_with_rates(
         'ENCARGOS',
         null,
         'Tabela Encargos Excel',
         'Alíquotas informadas pelo formulário',
         $1::jsonb
       ) as id`,
      [JSON.stringify(rates)],
    );
    const chargeTableId = savedRows[0]?.id as string;
    const updatedRates = { ...rates, CPP: 21 };
    const { rows: updatedRows } = await db.query<{ id: string }>(
      `select public.save_workforce_tax_table_with_rates(
         'ENCARGOS',
         $1,
         'Tabela Encargos Excel editada',
         'Percentuais atualizados pelo formulário',
         $2::jsonb
       ) as id`,
      [chargeTableId, JSON.stringify(updatedRates)],
    );
    expect(updatedRows[0]?.id).toBe(chargeTableId);
    const { rows: savedProvisionRows } = await db.query<{ id: string }>(
      `select public.save_workforce_tax_table_with_rates(
         'PROVISOES',
         null,
         'Tabela Provisões Excel',
         'Alíquotas informadas pelo formulário',
         $1::jsonb
       ) as id`,
      [JSON.stringify(rates)],
    );
    const provisionTableId = savedProvisionRows[0]?.id as string;
    const { rows: items } = await db.query<{
      code: string;
      value: string;
      base_groups: string[];
    }>(
      `select code, value, base_groups
         from public.workforce_tax_table_items
        where tax_table_id = $1
        order by code`,
      [chargeTableId],
    );
    expect(items).toHaveLength(4);
    expect(items.find((item) => item.code === "CPP")?.value).toBe("21.0000");
    const { rows: provisionItems } = await db.query<{
      code: string;
      value: string;
      value_type: string;
      base_groups: string[];
    }>(
      `select code, value, value_type, base_groups
         from public.workforce_tax_table_items
        where tax_table_id = $1
        order by code`,
      [provisionTableId],
    );
    expect(provisionItems).toHaveLength(10);
    expect(provisionItems.find((item) => item.code === "MULTA_FGTS")?.value).toBe("40.0000");
    expect(provisionItems.find((item) => item.code === "ABONO_FINAL_ANO")).toMatchObject({
      value: "250.0000",
      value_type: "FIXO",
      base_groups: [],
    });
    expect(provisionItems.find((item) => item.code === "MULTA_FGTS_PROV")).toMatchObject({
      value: "40.0000",
      base_groups: ["FGTS", "PROVISOES_13_FERIAS"],
    });
  });
});

describe.skip("124_workforce_benefit_tables (vínculos por cliente aposentados)", () => {
  it("migre benefícios fixos por cliente para tabelas vigentes e preserva exceções por cargo", async () => {
    const legacy = await createTestDatabase({ maxMigration: "123_tax_table_excel_rate_form.sql" });
    try {
      const { rows: clientRows } = await legacy.db.query<{ id: string }>(
        `insert into public.employee_allocation_nodes
           (company_code, company_name, parent_id, node_type, name)
         values ('CLIENTES', 'Clientes', null, 'CLIENT', 'Cliente benefícios legado')
         returning id`,
      );
      const clientId = clientRows[0]?.id as string;
      const { rows: functionRows } = await legacy.db.query<{ id: string }>(
        `insert into public.recruitment_functions (client_id, name)
         values ($1, 'Montador') returning id`,
        [clientId],
      );
      const { rows: roleRows } = await legacy.db.query<{ id: string }>(
        `insert into public.recruitment_approved_roles (function_id, client_id, name, level)
         values ($1, $2, 'Montador', 'Pleno') returning id`,
        [functionRows[0]?.id, clientId],
      );
      const roleId = roleRows[0]?.id as string;
      const { rows: vaRows } = await legacy.db.query<{ id: string }>(
        `insert into public.cost_items
           (client_id, category, code, name, value_type, value, valid_from)
         values ($1, 'BENEFICIO', 'VA', 'Vale Alimentação', 'FIXO', 100, '2026-01-01')
         returning id`,
        [clientId],
      );
      const { rows: vrRows } = await legacy.db.query<{ id: string }>(
        `insert into public.cost_items
           (client_id, category, code, name, value_type, value, valid_from, valid_to)
         values ($1, 'BENEFICIO', 'VR', 'Vale Refeição', 'FIXO', 200, '2026-01-01', '2026-06-30')
         returning id`,
        [clientId],
      );
      const { rows: otherRows } = await legacy.db.query<{ id: string }>(
        `insert into public.cost_items
           (client_id, category, code, name, value_type, value, valid_from)
         values ($1, 'BENEFICIO', 'BENEFICIOS', 'Benefícios de referência', 'FIXO', 300, '2026-01-01')
         returning id`,
        [clientId],
      );
      const { rows: roleBenefitRows } = await legacy.db.query<{ id: string }>(
        `insert into public.cost_items
           (client_id, role_id, category, code, name, value_type, value)
         values ($1, $2, 'BENEFICIO', 'BONUS_CARGO', 'Bônus do cargo', 'FIXO', 50)
         returning id`,
        [clientId, roleId],
      );
      const { rows: percentageRows } = await legacy.db.query<{ id: string }>(
        `insert into public.cost_items
           (client_id, category, code, name, value_type, value)
         values ($1, 'BENEFICIO', 'BONUS_PERCENTUAL', 'Bônus percentual', 'PERCENTUAL', 5)
         returning id`,
        [clientId],
      );

      const migration = readFileSync(
        path.join(process.cwd(), "supabase", "migrations", "124_workforce_benefit_tables.sql"),
        "utf8",
      );
      await legacy.db.exec(migration);

      const { rows: tables } = await legacy.db.query<{
        id: string;
        valid_from: string | Date;
        valid_to: string | Date | null;
        vale_alimentacao: string;
        vale_refeicao: string;
        outros_beneficios: string;
      }>(
        `select benefit_table.id, assignment.valid_from, assignment.valid_to,
                benefit_table.vale_alimentacao, benefit_table.vale_refeicao, benefit_table.outros_beneficios
           from public.workforce_benefit_tables benefit_table
           join public.workforce_benefit_table_assignments assignment
             on assignment.benefit_table_id = benefit_table.id
          where assignment.client_id = $1
          order by assignment.valid_from`,
        [clientId],
      );
      expect(tables).toHaveLength(2);
      const day = (value: string | Date | null) =>
        value instanceof Date ? value.toISOString().slice(0, 10) : value;
      expect({
        ...tables[0],
        valid_from: day(tables[0]?.valid_from ?? null),
        valid_to: day(tables[0]?.valid_to ?? null),
      }).toMatchObject({
        valid_from: "2026-01-01",
        valid_to: "2026-06-30",
        vale_alimentacao: "100.00",
        vale_refeicao: "200.00",
        outros_beneficios: "300.00",
      });
      expect({
        ...tables[1],
        valid_from: day(tables[1]?.valid_from ?? null),
        valid_to: day(tables[1]?.valid_to ?? null),
      }).toMatchObject({
        valid_from: "2026-07-01",
        valid_to: null,
        vale_alimentacao: "100.00",
        vale_refeicao: "0.00",
        outros_beneficios: "300.00",
      });

      const { rows: sourceRows } = await legacy.db.query<{
        id: string;
        active: boolean;
      }>(
        `select id, active from public.cost_items order by id`,
      );
      expect(sourceRows).toHaveLength(5);
      expect(sourceRows.find((row) => row.id === vaRows[0]?.id)?.active).toBe(false);
      expect(sourceRows.find((row) => row.id === vrRows[0]?.id)?.active).toBe(false);
      expect(sourceRows.find((row) => row.id === otherRows[0]?.id)?.active).toBe(false);
      expect(sourceRows.find((row) => row.id === roleBenefitRows[0]?.id)?.active).toBe(true);
      expect(sourceRows.find((row) => row.id === percentageRows[0]?.id)?.active).toBe(true);
    } finally {
      await legacy.close();
    }
  });

  it("salva uma tabela com os oito campos e vincula a tabela à sub-obra com código automático", async () => {
    await asSuperUser(db);
    const { rows: clientRows } = await db.query<{ id: string }>(
      `insert into public.employee_allocation_nodes
         (company_code, company_name, parent_id, node_type, name)
       values ('CLIENTES', 'Clientes', null, 'CLIENT', 'Obra tabela de benefícios')
       returning id`,
    );
    const clientId = clientRows[0]?.id as string;
    const { rows: locationRows } = await db.query<{ id: string }>(
      `insert into public.employee_allocation_nodes
         (company_code, company_name, parent_id, node_type, name)
       values ('CLIENTES', 'Clientes', $1, 'LOCATION', 'Sub-obra tabela de benefícios')
       returning id`,
      [clientId],
    );
    const locationId = locationRows[0]?.id as string;
    const managerId = await createUser(db, "benefit-table-manager@test.local", "GESTOR");
    const benefits = {
      VALE_ALIMENTACAO: 500,
      VALE_REFEICAO: 300,
      VALE_TRANSPORTE: 150,
      PLANO_SAUDE: 800,
      SEGURO_VIDA: 50,
      BONIFICACAO: 100,
      OUTROS_BENEFICIOS: 75,
    };

    await asUser(db, "authenticated", managerId);
    const { rows: tableRows } = await db.query<{ id: string }>(
      `select public.save_workforce_benefit_table(
         null,
         'Benefícios padrão',
         null,
         $1::jsonb
       ) as id`,
      [JSON.stringify(benefits)],
    );
    const tableId = tableRows[0]?.id as string;
    await db.query(
      `select public.save_workforce_benefit_table_locations(
         $1, array[$2]::uuid[], current_date, null
       )`,
      [tableId, locationId],
    );
    const { rows: savedRows } = await db.query<{
      code: string;
      vale_alimentacao: string;
      plano_saude: string;
      outros_beneficios: string;
    }>(
      `select code, vale_alimentacao, plano_saude, outros_beneficios
         from public.workforce_benefit_tables
        where id = $1`,
      [tableId],
    );
    expect(savedRows[0]?.code).toMatch(/^AUTO-\d{6,}$/);
    expect(savedRows[0]).toMatchObject({
      vale_alimentacao: "500.00",
      plano_saude: "800.00",
      outros_beneficios: "75.00",
    });
    const { rows: assignmentRows } = await db.query<{
      client_id: string;
      location_id: string;
      benefit_table_id: string;
    }>(
      `select client_id, location_id, benefit_table_id
         from public.workforce_benefit_table_assignments
        where location_id = $1`,
      [locationId],
    );
    expect(assignmentRows).toEqual([{
      client_id: clientId,
      location_id: locationId,
      benefit_table_id: tableId,
    }]);
  });
});

describe.skip("125_workforce_function_salary_levels (funções aposentadas)", () => {
  it("cria a função e os níveis com salários em uma única operação", async () => {
    await asSuperUser(db);
    const { rows: clientRows } = await db.query<{ id: string }>(
      `insert into public.employee_allocation_nodes
         (company_code, company_name, parent_id, node_type, name)
       values ('CLIENTES', 'Clientes', null, 'CLIENT', 'Cliente níveis I a IV')
       returning id`,
    );
    const clientId = clientRows[0]?.id as string;
    const managerId = await createUser(db, "function-level-manager@test.local", "GESTOR");

    await asUser(db, "authenticated", managerId);
    const { rows: functionRows } = await db.query<{ id: string }>(
      `select public.save_workforce_function_with_levels(
         $1,
         'Soldador',
         '{"I": 3000, "II": 4000, "III": null, "IV": 6000}'::jsonb
       ) as id`,
      [clientId],
    );
    const functionId = functionRows[0]?.id as string;
    const { rows: levels } = await db.query<{ level: string; base_salary: string }>(
      `select level, base_salary
         from public.recruitment_approved_roles
        where function_id = $1
        order by level`,
      [functionId],
    );
    expect(levels).toEqual([
      { level: "I", base_salary: "3000.00" },
      { level: "II", base_salary: "4000.00" },
      { level: "IV", base_salary: "6000.00" },
    ]);
  });
});

describe.skip("126_global_workforce_functions (funções aposentadas)", () => {
  it("cria um cargo global que pode ser associado a posições de empresas diferentes", async () => {
    await asSuperUser(db);
    const createPosition = async (clientName: string) => {
      const { rows: clientRows } = await db.query<{ id: string }>(
        `insert into public.employee_allocation_nodes
           (company_code, company_name, parent_id, node_type, name)
         values ('CLIENTES', 'Clientes', null, 'CLIENT', $1) returning id`,
        [clientName],
      );
      const clientId = clientRows[0]?.id as string;
      const { rows: locationRows } = await db.query<{ id: string }>(
        `insert into public.employee_allocation_nodes
           (company_code, company_name, parent_id, node_type, name)
         values ('CLIENTES', 'Clientes', $1, 'LOCATION', 'Obra') returning id`,
        [clientId],
      );
      const { rows: shiftRows } = await db.query<{ id: string }>(
        `insert into public.employee_allocation_nodes
           (company_code, company_name, parent_id, node_type, name)
         values ('CLIENTES', 'Clientes', $1, 'SHIFT', 'Turno') returning id`,
        [locationRows[0]?.id],
      );
      const { rows: areaRows } = await db.query<{ id: string }>(
        `insert into public.employee_allocation_nodes
           (company_code, company_name, parent_id, node_type, name)
         values ('CLIENTES', 'Clientes', $1, 'AREA', 'Área') returning id`,
        [shiftRows[0]?.id],
      );
      const { rows: positionRows } = await db.query<{ id: string }>(
        `insert into public.employee_allocation_nodes
           (company_code, company_name, parent_id, node_type, name)
         values ('CLIENTES', 'Clientes', $1, 'POSITION', 'Soldador') returning id`,
        [areaRows[0]?.id],
      );
      return positionRows[0]?.id as string;
    };
    const positionOne = await createPosition("Cliente cargo global A");
    const positionTwo = await createPosition("Cliente cargo global B");
    const managerId = await createUser(db, "global-function-manager@test.local", "GESTOR");

    await asUser(db, "authenticated", managerId);
    const { rows: functionRows } = await db.query<{ id: string }>(
      `select public.create_global_workforce_function_with_levels(
         'Soldador compartilhado',
         '{"I": 3000, "II": 4000, "III": null, "IV": 6000}'::jsonb
       ) as id`,
    );
    const functionId = functionRows[0]?.id as string;

    await asSuperUser(db);
    const { rows: roleRows } = await db.query<{ id: string }>(
      `select id from public.recruitment_approved_roles
        where function_id = $1 and level = 'I'`,
      [functionId],
    );
    const roleId = roleRows[0]?.id as string;
    await db.query(
      `update public.employee_allocation_nodes set role_id = $1 where id = any(array[$2, $3]::uuid[])`,
      [roleId, positionOne, positionTwo],
    );
    const { rows: linkedPositions } = await db.query<{ id: string; role_id: string }>(
      `select id, role_id from public.employee_allocation_nodes
        where id = any(array[$1, $2]::uuid[]) order by id`,
      [positionOne, positionTwo],
    );
    expect(linkedPositions).toHaveLength(2);
    expect(linkedPositions.every((position) => position.role_id === roleId)).toBe(true);
    const { rows: roleClient } = await db.query<{ client_id: string | null }>(
      `select client_id from public.recruitment_approved_roles where id = $1`,
      [roleId],
    );
    expect(roleClient[0]?.client_id).toBeNull();
  });
});

describe.skip("130_workforce_costs_per_location (vínculos antigos aposentados)", () => {
  it("configura tributos e benefícios por sub-obra sem exigir tabelas na criação da obra", async () => {
    await asSuperUser(db);
    const { rows: taxRows } = await db.query<{ id: string; table_kind: string }>(
      `insert into public.workforce_tax_tables (table_kind, name)
       values ('ENCARGOS', 'Tabela encargos da sub-obra teste'),
              ('PROVISOES', 'Tabela provisões da sub-obra teste')
       returning id, table_kind`,
    );
    const { rows: benefitRows } = await db.query<{ id: string }>(
      `insert into public.workforce_benefit_tables
         (code, name) values ('', 'Tabela benefícios da sub-obra teste') returning id`,
    );
    const { rows: clientRows } = await db.query<{ id: string }>(
      `insert into public.employee_allocation_nodes
         (company_code, company_name, parent_id, node_type, name)
       values ('CLIENTES', 'Clientes', null, 'CLIENT', 'Obra sem tabelas na criação')
       returning id`,
    );
    const clientId = clientRows[0]?.id as string;
    const { rows: locationRows } = await db.query<{ id: string }>(
      `insert into public.employee_allocation_nodes
         (company_code, company_name, parent_id, node_type, name)
       values ('CLIENTES', 'Clientes', $1, 'LOCATION', 'Sub-obra configurada')
       returning id`,
      [clientId],
    );
    const locationId = locationRows[0]?.id as string;
    const managerId = await createUser(db, "location-cost-tables-manager@test.local", "GESTOR");

    await asUser(db, "authenticated", managerId);
    await db.query(
      `select public.save_workforce_location_cost_tables($1, $2, $3, $4, current_date)`,
      [
        locationId,
        taxRows.find((table) => table.table_kind === "ENCARGOS")?.id,
        taxRows.find((table) => table.table_kind === "PROVISOES")?.id,
        benefitRows[0]?.id,
      ],
    );

    const { rows: assignments } = await db.query<{
      tax_table_id: string;
      benefit_table_id: string;
      tax_location_id: string;
      benefit_location_id: string;
    }>(
      `select tax.tax_table_id, benefit.benefit_table_id,
              tax.location_id as tax_location_id,
              benefit.location_id as benefit_location_id
         from public.workforce_tax_table_assignments tax
         join public.workforce_benefit_table_assignments benefit
           on benefit.location_id = tax.location_id
        where tax.location_id = $1`,
      [locationId],
    );
    expect(assignments).toHaveLength(2);
    expect(assignments).toEqual(expect.arrayContaining([
      {
        tax_table_id: taxRows.find((table) => table.table_kind === "ENCARGOS")?.id,
        benefit_table_id: benefitRows[0]?.id,
        tax_location_id: locationId,
        benefit_location_id: locationId,
      },
      {
        tax_table_id: taxRows.find((table) => table.table_kind === "PROVISOES")?.id,
        benefit_table_id: benefitRows[0]?.id,
        tax_location_id: locationId,
        benefit_location_id: locationId,
      },
    ]));

    const { rows: legacyFunctions } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from pg_proc
        where proname = 'create_workforce_cost_client_with_tables'`,
    );
    expect(legacyFunctions[0]?.count).toBe(0);
  });
});

describe.skip("138_split_workforce_tax_table_kinds (vínculos antigos aposentados)", () => {
  it("separa em migração as provisões e duplica seus vínculos históricos", async () => {
    const legacy = await createTestDatabase({ maxMigration: "137_workforce_cost_dre_access.sql" });
    try {
      await asSuperUser(legacy.db);
      const { rows: clientRows } = await legacy.db.query<{ id: string }>(
        `insert into public.employee_allocation_nodes
           (company_code, company_name, parent_id, node_type, name)
         values ('CLIENTES', 'Clientes', null, 'CLIENT', 'Obra antes da separação')
         returning id`,
      );
      const clientId = clientRows[0]?.id as string;
      const { rows: locationRows } = await legacy.db.query<{ id: string }>(
        `insert into public.employee_allocation_nodes
           (company_code, company_name, parent_id, node_type, name)
         values ('CLIENTES', 'Clientes', $1, 'LOCATION', 'Sub-obra antes da separação')
         returning id`,
        [clientId],
      );
      const locationId = locationRows[0]?.id as string;
      const { rows: tableRows } = await legacy.db.query<{ id: string }>(
        `insert into public.workforce_tax_tables (name)
         values ('Tabela combinada para migração') returning id`,
      );
      const tableId = tableRows[0]?.id as string;
      await legacy.db.query(
        `insert into public.workforce_tax_table_items
           (tax_table_id, code, name, value_type, value, calc_group)
         values
           ($1, 'CPP', 'INSS Patronal', 'PERCENTUAL', 20, 'CONTRIBUICAO_PATRONAL'),
           ($1, 'PROV_13', '13º Salário', 'PERCENTUAL', 8.33, 'PROVISOES_13_FERIAS')`,
        [tableId],
      );
      await legacy.db.query(
        `insert into public.workforce_tax_table_assignments
           (client_id, location_id, tax_table_id, valid_from)
         values ($1, $2, $3, current_date - 20)`,
        [clientId, locationId, tableId],
      );

      const migration = readFileSync(
        path.join(process.cwd(), "supabase", "migrations", "138_split_workforce_tax_table_kinds.sql"),
        "utf8",
      );
      await legacy.db.exec(migration);

      const { rows: splitTables } = await legacy.db.query<{ id: string; table_kind: string }>(
        `select id, table_kind from public.workforce_tax_tables order by table_kind`,
      );
      expect(splitTables).toHaveLength(2);
      const chargeTable = splitTables.find((table) => table.table_kind === "ENCARGOS");
      const provisionTable = splitTables.find((table) => table.table_kind === "PROVISOES");
      expect(chargeTable?.id).toBe(tableId);
      expect(provisionTable?.id).toBeTruthy();

      const { rows: migratedItems } = await legacy.db.query<{ tax_table_id: string; code: string }>(
        `select tax_table_id, code
           from public.workforce_tax_table_items
          order by tax_table_id, code`,
      );
      expect(migratedItems).toEqual(expect.arrayContaining([
        { tax_table_id: tableId, code: "CPP" },
        { tax_table_id: provisionTable?.id, code: "PROV_13" },
      ]));
      const { rows: assignments } = await legacy.db.query<{ location_id: string; tax_table_id: string }>(
        `select location_id, tax_table_id
           from public.workforce_tax_table_assignments
          order by tax_table_id`,
      );
      expect(assignments).toEqual(expect.arrayContaining([
        { location_id: locationId, tax_table_id: tableId },
        { location_id: locationId, tax_table_id: provisionTable?.id },
      ]));
    } finally {
      await legacy.close();
    }
  });

  it("permite vínculos paralelos por tipo e exclui tabela sem vínculos atuais mesmo com históricos", async () => {
    await asSuperUser(db);
    const { rows: clientRows } = await db.query<{ id: string }>(
      `insert into public.employee_allocation_nodes
         (company_code, company_name, parent_id, node_type, name)
       values ('CLIENTES', 'Clientes', null, 'CLIENT', 'Obra para testar exclusão') returning id`,
    );
    const clientId = clientRows[0]?.id as string;
    const { rows: locationRows } = await db.query<{ id: string }>(
      `insert into public.employee_allocation_nodes
         (company_code, company_name, parent_id, node_type, name)
       values ('CLIENTES', 'Clientes', $1, 'LOCATION', 'Sub-obra para testar exclusão') returning id`,
      [clientId],
    );
    const locationId = locationRows[0]?.id as string;
    const { rows: tableRows } = await db.query<{ id: string; table_kind: string }>(
      `insert into public.workforce_tax_tables (table_kind, name)
       values ('ENCARGOS', 'Encargos para exclusão'), ('PROVISOES', 'Provisões para exclusão')
       returning id, table_kind`,
    );
    const chargeId = tableRows.find((table) => table.table_kind === "ENCARGOS")?.id as string;
    const provisionId = tableRows.find((table) => table.table_kind === "PROVISOES")?.id as string;
    const managerId = await createUser(db, "split-table-delete-manager@test.local", "GESTOR");

    await asUser(db, "authenticated", managerId);
    await db.query(
      `select public.save_workforce_tax_table_locations($1, array[$2]::uuid[], current_date - 10, null)`,
      [chargeId, locationId],
    );
    await db.query(
      `select public.save_workforce_tax_table_locations($1, array[$2]::uuid[], current_date - 10, null)`,
      [provisionId, locationId],
    );
    const { rows: parallelLinks } = await db.query<{ tax_table_id: string }>(
      `select tax_table_id from public.workforce_tax_table_assignments
        where location_id = $1 order by tax_table_id`,
      [locationId],
    );
    expect(parallelLinks.map((row) => row.tax_table_id)).toEqual([chargeId, provisionId].sort());

    await expect(
      db.query(`select public.delete_workforce_tax_table($1, 'ENCARGOS')`, [chargeId]),
    ).rejects.toThrow(/atual ou futuro/i);

    await db.query(
      `select public.save_workforce_tax_table_locations($1, '{}'::uuid[], current_date, null)`,
      [chargeId],
    );
    await db.query(
      `select public.save_workforce_tax_table_locations($1, '{}'::uuid[], current_date, null)`,
      [provisionId],
    );
    const { rows: expiredLinks } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_tax_table_assignments
        where location_id = $1
          and valid_to = current_date - 1`,
      [locationId],
    );
    expect(expiredLinks[0]?.count).toBe(2);

    await db.query(`select public.delete_workforce_tax_table($1, 'ENCARGOS')`, [chargeId]);
    await db.query(`select public.delete_workforce_tax_table($1, 'PROVISOES')`, [provisionId]);
    const { rows: remaining } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_tax_tables
        where id = any(array[$1, $2]::uuid[])`,
      [chargeId, provisionId],
    );
    expect(remaining[0]?.count).toBe(0);
  });
});

describe("139_move_year_end_bonus_to_provisions", () => {
  it("moves each linked sub-work's existing abono amount into its provision table", async () => {
    const legacy = await createTestDatabase({ maxMigration: "138_split_workforce_tax_table_kinds.sql" });
    try {
      await asSuperUser(legacy.db);
      const { rows: clientRows } = await legacy.db.query<{ id: string }>(
        `insert into public.employee_allocation_nodes
           (company_code, company_name, parent_id, node_type, name)
         values ('CLIENTES', 'Clientes', null, 'CLIENT', 'Obra com Abono legado')
         returning id`,
      );
      const clientId = clientRows[0]?.id as string;
      const { rows: locationRows } = await legacy.db.query<{ id: string }>(
        `insert into public.employee_allocation_nodes
           (company_code, company_name, parent_id, node_type, name)
         values
           ('CLIENTES', 'Clientes', $1, 'LOCATION', 'Sub-obra Abono A'),
           ('CLIENTES', 'Clientes', $1, 'LOCATION', 'Sub-obra Abono B')
         returning id`,
        [clientId],
      );
      const locationOne = locationRows[0]?.id as string;
      const locationTwo = locationRows[1]?.id as string;
      const { rows: provisionRows } = await legacy.db.query<{ id: string }>(
        `insert into public.workforce_tax_tables (table_kind, name)
         values ('PROVISOES', 'Provisões compartilhadas') returning id`,
      );
      const provisionTableId = provisionRows[0]?.id as string;
      await legacy.db.query(
        `insert into public.workforce_tax_table_items
           (tax_table_id, code, name, value_type, value, calc_group)
         values ($1, 'PROV_13', '13º Salário', 'PERCENTUAL', 8.33, 'PROVISOES_13_FERIAS')`,
        [provisionTableId],
      );
      await legacy.db.query(
        `insert into public.workforce_tax_table_assignments
           (client_id, location_id, tax_table_id, valid_from)
         values
           ($1, $2, $3, current_date - 5),
           ($1, $4, $3, current_date - 5)`,
        [clientId, locationOne, provisionTableId, locationTwo],
      );
      const { rows: benefitRows } = await legacy.db.query<{ id: string }>(
        `insert into public.workforce_benefit_tables
           (code, name, abono_final_ano)
         values ('ABONO-A', 'Benefícios Abono A', 100),
                ('ABONO-B', 'Benefícios Abono B', 200)
         returning id`,
      );
      await legacy.db.query(
        `insert into public.workforce_benefit_table_assignments
           (client_id, location_id, benefit_table_id, valid_from)
         values
           ($1, $2, $3, current_date - 5),
           ($1, $4, $5, current_date - 5)`,
        [clientId, locationOne, benefitRows[0]?.id, locationTwo, benefitRows[1]?.id],
      );

      const migration = readFileSync(
        path.join(process.cwd(), "supabase", "migrations", "139_move_year_end_bonus_to_provisions.sql"),
        "utf8",
      );
      await legacy.db.exec(migration);

      const { rows: movedValues } = await legacy.db.query<{
        location_id: string;
        value: string;
        value_type: string;
      }>(
        `select assignment.location_id, item.value, item.value_type
           from public.workforce_tax_table_assignments assignment
           join public.workforce_tax_table_items item
             on item.tax_table_id = assignment.tax_table_id
          where assignment.location_id = any(array[$1, $2]::uuid[])
            and item.code = 'ABONO_FINAL_ANO'
          order by assignment.location_id`,
        [locationOne, locationTwo],
      );
      expect(movedValues).toHaveLength(2);
      expect(movedValues.map((row) => row.value).sort()).toEqual(["100.0000", "200.0000"]);
      expect(movedValues.every((row) => row.value_type === "FIXO")).toBe(true);

      const { rows: assignedTables } = await legacy.db.query<{ table_id: string }>(
        `select tax_table_id as table_id
           from public.workforce_tax_table_assignments
          where location_id = any(array[$1, $2]::uuid[])`,
        [locationOne, locationTwo],
      );
      expect(new Set(assignedTables.map((row) => row.table_id)).size).toBe(2);

      const { rows: benefitColumn } = await legacy.db.query<{ count: number }>(
        `select count(*)::int as count
           from information_schema.columns
          where table_schema = 'public'
            and table_name = 'workforce_benefit_tables'
            and column_name = 'abono_final_ano'`,
      );
      expect(benefitColumn[0]?.count).toBe(0);
    } finally {
      await legacy.close();
    }
  });
});

describe.skip("140_workforce_allocation_structure (migração já concluída)", () => {
  it("monta a nova hierarquia, transfere sem duplicar vínculo, resolve exceções e preserva a árvore antiga", async () => {
    await asSuperUser(db);

    const { rows: legacyClients } = await db.query<{ id: string }>(
      `insert into public.employee_allocation_nodes
         (company_code, company_name, parent_id, node_type, name)
       values
         ('CLIENTES', 'Clientes', null, 'CLIENT', 'Obra 140 Nova Estrutura'),
         ('CLIENTES', 'Clientes', null, 'CLIENT', 'Obra 140 Outra Obra')
       returning id`,
    );
    const clientId = legacyClients[0]?.id as string;
    const otherClientId = legacyClients[1]?.id as string;

    const insertLegacyChild = async (
      parentId: string,
      type: string,
      name: string,
    ): Promise<string> => {
      const { rows } = await db.query<{ id: string }>(
        `insert into public.employee_allocation_nodes
           (company_code, company_name, parent_id, node_type, name)
         values ('CLIENTES', 'Clientes', $1, $2, $3)
         returning id`,
        [parentId, type, name],
      );
      return rows[0]?.id as string;
    };

    const locationId = await insertLegacyChild(clientId, "LOCATION", "Sub-obra 140");
    const legacyShiftId = await insertLegacyChild(locationId, "SHIFT", "Turno legado 140");
    const legacyAreaId = await insertLegacyChild(legacyShiftId, "AREA", "Área legada 140");
    const legacyPositionId = await insertLegacyChild(
      legacyAreaId,
      "POSITION",
      "Posição legada 140",
    );

    const { rows: functions } = await db.query<{ id: string; client_id: string }>(
      `insert into public.recruitment_functions (client_id, name)
       values ($1, 'Soldador 140'), ($2, 'Soldador 140')
       returning id, client_id`,
      [clientId, otherClientId],
    );
    const ownFunctionId = functions.find((row) => row.client_id === clientId)?.id as string;
    const otherFunctionId = functions.find((row) => row.client_id === otherClientId)?.id as string;

    const { rows: roles } = await db.query<{ id: string }>(
      `insert into public.recruitment_approved_roles
         (function_id, level, base_salary)
       values
         ($1, 'Pleno 140', 3000),
         ($2, 'Pleno 140', 3000)
       returning id`,
      [ownFunctionId, otherFunctionId],
    );
    const ownRoleId = roles[0]?.id as string;
    const otherRoleId = roles[1]?.id as string;

    const { rows: employeeRows } = await db.query<{ id: string }>(
      `insert into public.employees (company_code, company_name, registration, name)
       values
         ('752', 'SRS DESENVOLVIMENTO LTDA', 'ESTRUT-140-1', 'Funcionário Estrutura Um'),
         ('752', 'SRS DESENVOLVIMENTO LTDA', 'ESTRUT-140-2', 'Funcionário Estrutura Dois'),
         ('752', 'SRS DESENVOLVIMENTO LTDA', 'ESTRUT-140-3', 'Funcionário Estrutura Três')
       returning id`,
    );
    const firstEmployee = employeeRows[0]?.id as string;
    const secondEmployee = employeeRows[1]?.id as string;
    const thirdEmployee = employeeRows[2]?.id as string;

    const gestorId = await createUser(db, "estrutura-140-manager@test.local", "GESTOR");
    await asUser(db, "authenticated", gestorId);

    await db.query(`select public.assign_employee_allocation($1::uuid, $2::uuid)`, [
      firstEmployee,
      legacyPositionId,
    ]);

    const { rows: areaRows } = await db.query<{
      id: string;
      client_id: string;
      location_id: string;
    }>(
      `insert into public.workforce_allocation_nodes
         (node_type, parent_id, location_id, name, leader, supervisor)
       values ('AREA', null, $1, 'Área Nova 140', 'Líder 140', 'Encarregado 140')
       returning id, client_id, location_id`,
      [locationId],
    );
    const areaId = areaRows[0]?.id as string;
    expect(areaRows[0]).toMatchObject({ client_id: clientId, location_id: locationId });

    await db.query(
      `update public.workforce_allocation_nodes
          set leader = 'Líder atualizado 140', supervisor = 'Encarregado atualizado 140'
        where id = $1`,
      [areaId],
    );

    const { rows: shiftRows } = await db.query<{ id: string; client_id: string }>(
      `insert into public.workforce_allocation_nodes (node_type, parent_id, name)
       values ('SHIFT', $1, 'Turno Novo 140')
       returning id, client_id`,
      [areaId],
    );
    const shiftId = shiftRows[0]?.id as string;
    expect(shiftRows[0]?.client_id).toBe(clientId);

    await expect(
      db.query(
        `insert into public.workforce_allocation_nodes (node_type, parent_id, name)
         values ('WORK_CENTER', $1, 'Centro fora de ordem 140')`,
        [areaId],
      ),
    ).rejects.toThrow(/nível informado não pode ser criado/i);

    const { rows: centerRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_nodes (node_type, parent_id, name)
       values ('WORK_CENTER', $1, 'Centro de Trabalho 140')
       returning id`,
      [shiftId],
    );
    const workCenterId = centerRows[0]?.id as string;

    await expect(
      db.query(
        `insert into public.workforce_allocation_nodes
           (node_type, parent_id, name, role_id)
         values ('POSITION', $1, 'Posição cargo de outra obra 140', $2)`,
        [workCenterId, otherRoleId],
      ),
    ).rejects.toThrow(/outra obra/i);

    const { rows: positionRows } = await db.query<{ id: string; role_id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, parent_id, name, role_id)
       values
         ('POSITION', $1, 'Posição Nova 140 A', $2),
         ('POSITION', $1, 'Posição Nova 140 B', $2),
         ('POSITION', $1, 'Posição Nova 140 C', $2)
       returning id, role_id`,
      [workCenterId, ownRoleId],
    );
    const firstPosition = positionRows[0]?.id as string;
    const secondPosition = positionRows[1]?.id as string;
    const thirdPosition = positionRows[2]?.id as string;

    const { rows: roleOptions } = await db.query<{ id: string; name: string }>(
      `select id, name from public.workforce_allocation_role_options where id = $1`,
      [ownRoleId],
    );
    expect(roleOptions).toEqual([{ id: ownRoleId, name: "Soldador 140" }]);
    const { rows: roleSalaryColumn } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from information_schema.columns
        where table_schema = 'public'
          and table_name = 'workforce_allocation_role_options'
          and column_name = 'base_salary'`,
    );
    expect(roleSalaryColumn[0]?.count).toBe(0);

    // Exceção explícita para funcionário ativo sem posição anterior.
    await db.query(
      `insert into public.workforce_allocation_exceptions (employee_id, reason, notes)
       values ($1, 'SEM_POSICAO_ANTERIOR', 'Admissão após a virada')`,
      [secondEmployee],
    );
    const { rows: openException } = await db.query<{ status: string }>(
      `select status from public.workforce_allocation_exceptions where employee_id = $1`,
      [secondEmployee],
    );
    expect(openException[0]?.status).toBe("OPEN");
    await expect(
      db.query(
        `insert into public.workforce_allocation_exceptions (employee_id)
         values ($1)`,
        [secondEmployee],
      ),
    ).rejects.toThrow(/workforce_allocation_exceptions_open_employee_key/i);

    // Transferência 1: migra da árvore antiga e libera a posição antiga.
    await db.query(`select public.transfer_employee_workforce_allocation($1::uuid, $2::uuid)`, [
      firstEmployee,
      firstPosition,
    ]);
    await db.query(`select public.transfer_employee_workforce_allocation($1::uuid, $2::uuid)`, [
      secondEmployee,
      secondPosition,
    ]);

    // Exceção é resolvida na própria transferência.
    const { rows: resolvedException } = await db.query<{
      status: string;
      resolved_position_id: string | null;
    }>(
      `select status, resolved_position_id
         from public.workforce_allocation_exceptions
        where employee_id = $1`,
      [secondEmployee],
    );
    expect(resolvedException[0]).toEqual({
      status: "RESOLVED",
      resolved_position_id: secondPosition,
    });

    // Transferência 2: move de posição, encerra o vínculo anterior e grava
    // o histórico sem deixar dois vínculos abertos.
    await db.query(`select public.transfer_employee_workforce_allocation($1::uuid, $2::uuid)`, [
      firstEmployee,
      thirdPosition,
    ]);

    // Posição ocupada bloqueia outro funcionário.
    await expect(
      db.query(`select public.transfer_employee_workforce_allocation($1::uuid, $2::uuid)`, [
        thirdEmployee,
        thirdPosition,
      ]),
    ).rejects.toThrow(/posição já está ocupada/i);

    // A posição antiga foi realmente liberada
    await asSuperUser(db);
    const { rows: firstEmployeeState } = await db.query<{
      allocation_position_id: string | null;
      last_allocation_position_id: string | null;
      client: string | null;
    }>(
      `select allocation_position_id, last_allocation_position_id, client
         from public.employees where id = $1`,
      [firstEmployee],
    );
    expect(firstEmployeeState[0]).toEqual({
      allocation_position_id: null,
      last_allocation_position_id: legacyPositionId,
      client: null,
    });
    const { rows: firstEmployeeLinks } = await db.query<{
      position_id: string;
      legacy_position_id: string | null;
      ended_at: string | null;
    }>(
      `select position_id, legacy_position_id, ended_at
         from public.workforce_allocation_links
        where employee_id = $1
        order by started_at, created_at`,
      [firstEmployee],
    );
    expect(firstEmployeeLinks).toHaveLength(2);
    expect(firstEmployeeLinks[0]).toMatchObject({
      position_id: firstPosition,
      legacy_position_id: legacyPositionId,
    });
    expect(firstEmployeeLinks[0]?.ended_at).not.toBeNull();
    expect(firstEmployeeLinks[1]).toMatchObject({
      position_id: thirdPosition,
      ended_at: null,
    });

    // A árvore antiga permanece intacta (nenhum reparent/renome).
    const { rows: legacyState } = await db.query<{
      parent_id: string | null;
      name: string;
      node_type: string;
      active: boolean;
    }>(
      `select parent_id, name, node_type, active
         from public.employee_allocation_nodes where id = $1`,
      [legacyPositionId],
    );
    expect(legacyState[0]).toEqual({
      parent_id: legacyAreaId,
      name: "Posição legada 140",
      node_type: "POSITION",
      active: true,
    });

    await asUser(db, "authenticated", gestorId);
    await expect(
      db.query(
        `update public.workforce_allocation_nodes set active = false where id = $1`,
        [workCenterId],
      ),
    ).rejects.toThrow(/transfira ou desaloque/i);
    await expect(
      db.query(`select public.delete_workforce_allocation_subtree($1::uuid)`, [areaId]),
    ).rejects.toThrow(/histórico de alocação/i);

    // Desaloca e inativa a estrutura; o histórico continua preservado.
    await db.query(`select public.end_employee_workforce_allocation($1::uuid)`, [
      firstEmployee,
    ]);
    await db.query(`select public.end_employee_workforce_allocation($1::uuid)`, [
      secondEmployee,
    ]);
    await db.query(`select public.transfer_employee_workforce_allocation($1::uuid, $2::uuid)`, [
      thirdEmployee,
      thirdPosition,
    ]);
    await expect(
      db.query(
        `update public.workforce_allocation_nodes set active = false where id = $1`,
        [workCenterId],
      ),
    ).rejects.toThrow(/transfira ou desaloque/i);

    // A demissão encerra automaticamente o vínculo da nova estrutura.
    await asSuperUser(db);
    await db.query(
      `update public.employees set dismissal_date = current_date where id = $1`,
      [thirdEmployee],
    );
    const { rows: dismissedLink } = await db.query<{
      ended_at: string | null;
      end_reason: string | null;
    }>(
      `select ended_at, end_reason from public.workforce_allocation_links
        where employee_id = $1 order by started_at desc limit 1`,
      [thirdEmployee],
    );
    expect(dismissedLink[0]?.ended_at).not.toBeNull();
    expect(dismissedLink[0]?.end_reason).toBe("DESMISSAO");

    await asUser(db, "authenticated", gestorId);
    await db.query(
      `update public.workforce_allocation_nodes set active = false where id = $1`,
      [workCenterId],
    );

    await asSuperUser(db);
    const { rows: structureState } = await db.query<{ count: number; active: number }>(
      `select count(*)::int as count, count(*) filter (where active)::int as active
         from public.workforce_allocation_nodes where id = any($1::uuid[])`,
      [[areaId, shiftId, workCenterId, firstPosition, secondPosition, thirdPosition]],
    );
    expect(structureState[0]).toEqual({ count: 6, active: 5 });
  });
});

describe.skip("141_independent_workforce_allocation (migração já concluída)", () => {
  it("mantém Obras/Sub-obras novas independentes e preserva a posição antiga como histórico na transferência", async () => {
    await asSuperUser(db);
    const { rows: legacyRows } = await db.query<{ id: string }>(
      `insert into public.employee_allocation_nodes
         (company_code, company_name, parent_id, node_type, name)
       values ('CLIENTES', 'Clientes', null, 'CLIENT', 'Obra antiga independente 141')
       returning id`,
    );
    const legacyClientId = legacyRows[0]?.id as string;
    const { rows: legacyLocationRows } = await db.query<{ id: string }>(
      `insert into public.employee_allocation_nodes
         (company_code, company_name, parent_id, node_type, name)
       values ('CLIENTES', 'Clientes', $1, 'LOCATION', 'Sub-obra antiga independente 141')
       returning id`,
      [legacyClientId],
    );
    const legacyLocationId = legacyLocationRows[0]?.id as string;
    const { rows: legacyShiftRows } = await db.query<{ id: string }>(
      `insert into public.employee_allocation_nodes
         (company_code, company_name, parent_id, node_type, name)
       values ('CLIENTES', 'Clientes', $1, 'SHIFT', 'Turno antigo independente 141')
       returning id`,
      [legacyLocationId],
    );
    const { rows: legacyAreaRows } = await db.query<{ id: string }>(
      `insert into public.employee_allocation_nodes
         (company_code, company_name, parent_id, node_type, name)
       values ('CLIENTES', 'Clientes', $1, 'AREA', 'Área antiga independente 141')
       returning id`,
      [legacyShiftRows[0]?.id],
    );
    const { rows: legacyPositionRows } = await db.query<{ id: string }>(
      `insert into public.employee_allocation_nodes
         (company_code, company_name, parent_id, node_type, name)
       values ('CLIENTES', 'Clientes', $1, 'POSITION', 'Posição antiga independente 141')
       returning id`,
      [legacyAreaRows[0]?.id],
    );
    const legacyPositionId = legacyPositionRows[0]?.id as string;

    const { rows: workRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_works (name)
       values ('Obra nova independente 141'), ('Outra obra nova independente 141')
       returning id`,
    );
    const newWorkId = workRows[0]?.id as string;
    const otherNewWorkId = workRows[1]?.id as string;
    const { rows: subworkRows } = await db.query<{ id: string; work_id: string }>(
      `insert into public.workforce_allocation_subworks (work_id, name)
       values ($1, 'Sub-obra nova independente 141'),
              ($2, 'Sub-obra de outra obra 141')
       returning id, work_id`,
      [newWorkId, otherNewWorkId],
    );
    const newSubworkId = subworkRows[0]?.id as string;

    const { rows: roleRows } = await db.query<{ id: string; work_id: string }>(
      `insert into public.workforce_allocation_roles (work_id, name, level, base_salary)
       values ($1, 'Soldador novo 141', 'Pleno', 3500),
              ($2, 'Soldador de outra obra 141', 'Pleno', 3500)
       returning id, work_id`,
      [newWorkId, otherNewWorkId],
    );
    const newRoleId = roleRows.find((role) => role.work_id === newWorkId)?.id as string;
    const otherWorkRoleId = roleRows.find((role) => role.work_id === otherNewWorkId)?.id as string;
    const { rows: areaRows } = await db.query<{ id: string; client_id: string | null }>(
      `insert into public.workforce_allocation_nodes
         (node_type, work_id, subwork_id, name, leader, supervisor)
       values ('AREA', $1, $2, 'Área nova independente 141', 'Líder', 'Encarregado')
       returning id, client_id`,
      [newWorkId, newSubworkId],
    );
    const areaId = areaRows[0]?.id as string;
    expect(areaRows[0]?.client_id).toBeNull();
    const { rows: shiftRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, parent_id, work_id, subwork_id, name)
       values ('SHIFT', $1, $2, $3, 'Turno novo independente 141')
       returning id`,
      [areaId, newWorkId, newSubworkId],
    );
    const { rows: centerRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, parent_id, work_id, subwork_id, name)
       values ('WORK_CENTER', $1, $2, $3, 'Centro novo independente 141')
       returning id`,
      [shiftRows[0]?.id, newWorkId, newSubworkId],
    );
    const { rows: positionRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, parent_id, work_id, subwork_id, name, workforce_role_id)
       values ('POSITION', $1, $2, $3, 'Posição nova independente 141', $4)
       returning id`,
      [centerRows[0]?.id, newWorkId, newSubworkId, newRoleId],
    );
    const newPositionId = positionRows[0]?.id as string;
    const adminId = await createUser(db, "independent-allocation-141@test.local", "ADMIN");
    const { rows: savedPositionName } = await db.query<{ name: string }>(
      `select name from public.workforce_allocation_nodes where id = $1`,
      [newPositionId],
    );
    expect(savedPositionName[0]?.name).toBe("Soldador novo 141");
    await asUser(db, "authenticated", adminId);
    await db.query(
      `update public.workforce_allocation_nodes set name = 'Nome informado manualmente'
        where id = $1`,
      [newPositionId],
    );
    const { rows: updatedPositionName } = await db.query<{ name: string }>(
      `select name from public.workforce_allocation_nodes where id = $1`,
      [newPositionId],
    );
    expect(updatedPositionName[0]?.name).toBe("Soldador novo 141");
    await asSuperUser(db);

    await expect(
      db.query(
        `insert into public.workforce_allocation_nodes
           (node_type, parent_id, work_id, subwork_id, name, workforce_role_id)
         values ('POSITION', $1, $2, $3, 'Cargo incorreto 141', $4)`,
        [centerRows[0]?.id, newWorkId, newSubworkId, otherWorkRoleId],
      ),
    ).rejects.toThrow(/cargo pertence a outra obra/i);

    const { rows: employeeRows } = await db.query<{ id: string }>(
      `insert into public.employees (company_code, company_name, registration, name)
       values ('752', 'SRS DESENVOLVIMENTO LTDA', 'INDEP-141', 'Funcionário independente 141')
       returning id`,
    );
    const employeeId = employeeRows[0]?.id as string;
    await asUser(db, "authenticated", adminId);
    await db.query(`select public.assign_employee_allocation($1::uuid, $2::uuid)`, [
      employeeId,
      legacyPositionId,
    ]);

    await db.query(
      `select public.transfer_employee_workforce_allocation($1::uuid, $2::uuid)`,
      [employeeId, newPositionId],
    );

    await asSuperUser(db);
    const { rows: taxRows } = await db.query<{ id: string; table_kind: string }>(
      `insert into public.workforce_tax_tables (table_kind, name)
       values ('ENCARGOS', 'Encargos nova estrutura 141'),
              ('PROVISOES', 'Provisões nova estrutura 141')
       returning id, table_kind`,
    );
    const chargeTableId = taxRows.find((table) => table.table_kind === "ENCARGOS")?.id as string;
    const provisionTableId = taxRows.find((table) => table.table_kind === "PROVISOES")?.id as string;
    const { rows: benefitRows } = await db.query<{ id: string }>(
      `insert into public.workforce_benefit_tables (code, name)
       values ('BEN-INDEP-141', 'Benefícios nova estrutura 141')
       returning id`,
    );
    await asUser(db, "authenticated", adminId);
    await db.query(
      `select public.save_workforce_allocation_subwork_cost_tables(
         $1::uuid, $2::uuid, $3::uuid, $4::uuid, current_date
       )`,
      [newSubworkId, chargeTableId, provisionTableId, benefitRows[0]?.id],
    );

    await asSuperUser(db);
    const { rows: newCostLinks } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_allocation_tax_assignments
        where work_id = $1 and subwork_id = $2`,
      [newWorkId, newSubworkId],
    );
    expect(newCostLinks[0]?.count).toBe(2);
    const { rows: legacyCostLinks } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_tax_table_assignments where location_id = $1`,
      [legacyLocationId],
    );
    expect(legacyCostLinks[0]?.count).toBe(0);

    const { rows: state } = await db.query<{
      allocation_position_id: string | null;
      last_allocation_position_id: string | null;
      legacy_position_id: string | null;
      work_id: string | null;
      subwork_id: string | null;
    }>(
      `select employee.allocation_position_id, employee.last_allocation_position_id,
              link.legacy_position_id, position.work_id, position.subwork_id
         from public.employees employee
         join public.workforce_allocation_links link
           on link.employee_id = employee.id and link.ended_at is null
         join public.workforce_allocation_nodes position on position.id = link.position_id
        where employee.id = $1`,
      [employeeId],
    );
    expect(state[0]).toEqual({
      allocation_position_id: null,
      last_allocation_position_id: legacyPositionId,
      legacy_position_id: legacyPositionId,
      work_id: newWorkId,
      subwork_id: newSubworkId,
    });

    const { rows: legacyState } = await db.query<{ name: string; parent_id: string | null }>(
      `select name, parent_id from public.employee_allocation_nodes where id = $1`,
      [legacyPositionId],
    );
    expect(legacyState[0]).toEqual({
      name: "Posição antiga independente 141",
      parent_id: legacyAreaRows[0]?.id,
    });
    const { rows: newWorkList } = await db.query<{ id: string; name: string }>(
      `select id, name from public.workforce_allocation_works
        where id = any($1::uuid[]) order by id`,
      [[newWorkId, otherNewWorkId]],
    );
    expect(newWorkList).toHaveLength(2);
    expect(newWorkList.map((work) => work.name)).not.toContain("Obra antiga independente 141");
    expect(newWorkList.map((work) => work.id)).not.toContain(legacyClientId);
    const { rows: oldSubwork } = await db.query<{ name: string; parent_id: string | null }>(
      `select name, parent_id from public.employee_allocation_nodes where id = $1`,
      [legacyLocationId],
    );
    expect(oldSubwork[0]).toEqual({
      name: "Sub-obra antiga independente 141",
      parent_id: legacyClientId,
    });
  });
});

describe.skip("146_workforce_allocation_table_assignments (vínculos mistos aposentados)", () => {
  it("vincula cada tipo de tabela independentemente e preserva o vínculo anterior após uma vigência temporária", async () => {
    await asSuperUser(db);
    const { rows: workRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_works (name)
       values ('Obra vínculos por tabela 146')
       returning id`,
    );
    const workId = workRows[0]?.id as string;
    const { rows: subworkRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_subworks (work_id, name)
       values ($1, 'Sub-obra vínculos por tabela 146')
       returning id`,
      [workId],
    );
    const subworkId = subworkRows[0]?.id as string;
    const { rows: taxRows } = await db.query<{ id: string; name: string }>(
      `insert into public.workforce_tax_tables (table_kind, name)
       values ('ENCARGOS', 'Encargos base 146'),
              ('ENCARGOS', 'Encargos temporários 146'),
              ('PROVISOES', 'Provisões base 146')
       returning id, name`,
    );
    const chargeBaseId = taxRows.find((row) => row.name === "Encargos base 146")?.id as string;
    const chargeTemporaryId = taxRows.find((row) => row.name === "Encargos temporários 146")?.id as string;
    const provisionId = taxRows.find((row) => row.name === "Provisões base 146")?.id as string;
    const { rows: benefitRows } = await db.query<{ id: string }>(
      `insert into public.workforce_benefit_tables (code, name)
       values ('BEN-146-LINKS', 'Benefícios base 146')
       returning id`,
    );
    const benefitId = benefitRows[0]?.id as string;
    const adminId = await createUser(db, "allocation-table-links-146@test.local", "ADMIN");

    await asUser(db, "authenticated", adminId);
    await db.query(
      `select public.save_workforce_allocation_table_assignments(
         'ENCARGOS', $1::uuid, array[$2::uuid], current_date - 10, null
       )`,
      [chargeBaseId, subworkId],
    );
    await db.query(
      `select public.save_workforce_allocation_table_assignments(
         'PROVISOES', $1::uuid, array[$2::uuid], current_date - 10, null
       )`,
      [provisionId, subworkId],
    );
    await db.query(
      `select public.save_workforce_allocation_table_assignments(
         'BENEFICIOS', $1::uuid, array[$2::uuid], current_date - 10, null
       )`,
      [benefitId, subworkId],
    );
    await db.query(
      `select public.save_workforce_allocation_table_assignments(
         'ENCARGOS', $1::uuid, array[$2::uuid], current_date, current_date + 1
       )`,
      [chargeTemporaryId, subworkId],
    );

    await asSuperUser(db);
    const { rows: chargeAssignments } = await db.query<{
      tax_table_id: string;
      valid_from: string;
      valid_to: string | null;
    }>(
      `select tax_table_id, valid_from::text, valid_to::text
         from public.workforce_allocation_tax_assignments
        where subwork_id = $1 and tax_table_id in ($2, $3)
        order by valid_from`,
      [subworkId, chargeBaseId, chargeTemporaryId],
    );
    expect(chargeAssignments).toHaveLength(3);
    expect(chargeAssignments[0]?.tax_table_id).toBe(chargeBaseId);
    expect(chargeAssignments[0]?.valid_to).toBeDefined();
    expect(chargeAssignments[1]?.tax_table_id).toBe(chargeTemporaryId);
    expect(chargeAssignments[2]?.tax_table_id).toBe(chargeBaseId);

    const { rows: otherKinds } = await db.query<{ tax_table_id: string; benefit_table_id: string }>(
      `select
         (select tax_table_id from public.workforce_allocation_tax_assignments
           where subwork_id = $1 and tax_table_id = $2
             and valid_from <= current_date and coalesce(valid_to, 'infinity'::date) >= current_date
           limit 1) as tax_table_id,
         (select benefit_table_id from public.workforce_allocation_benefit_assignments
           where subwork_id = $1 and benefit_table_id = $3
             and valid_from <= current_date and coalesce(valid_to, 'infinity'::date) >= current_date
           limit 1) as benefit_table_id`,
      [subworkId, provisionId, benefitId],
    );
    expect(otherKinds[0]).toEqual({
      tax_table_id: provisionId,
      benefit_table_id: benefitId,
    });

    const { rows: legacyAssignments } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_tax_table_assignments
        where location_id = $1`,
      [subworkId],
    );
    expect(legacyAssignments[0]?.count).toBe(0);
  });
});

describe("151_workforce_allocation_simulations", () => {
  it("copia uma única obra e permite realocar funcionários sem alterar o vínculo oficial", async () => {
    await asSuperUser(db);
    const { rows: workRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_works (name)
       values ('Obra para simulação 151')
       returning id`,
    );
    const workId = workRows[0]?.id as string;
    const { rows: subworkRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_subworks (work_id, name)
       values ($1, 'Sub-obra para simulação 151')
       returning id`,
      [workId],
    );
    const subworkId = subworkRows[0]?.id as string;
    const { rows: roleRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_roles (work_id, name, level, base_salary)
       values ($1, 'Cargo simulação 151', 'I', 3000)
       returning id`,
      [workId],
    );
    const roleId = roleRows[0]?.id as string;
    const { rows: areaRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, work_id, subwork_id, name)
       values ('AREA', $1, $2, 'Área oficial 151')
       returning id`,
      [workId, subworkId],
    );
    const areaId = areaRows[0]?.id as string;
    const { rows: shiftRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, parent_id, work_id, subwork_id, name)
       values ('SHIFT', $1, $2, $3, 'Turno oficial 151')
       returning id`,
      [areaId, workId, subworkId],
    );
    const { rows: centerRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, parent_id, work_id, subwork_id, name)
       values ('WORK_CENTER', $1, $2, $3, 'Centro oficial 151')
       returning id`,
      [shiftRows[0]?.id, workId, subworkId],
    );
    const { rows: positionRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, parent_id, work_id, subwork_id, name, workforce_role_id)
       values
         ('POSITION', $1, $2, $3, 'Posição oficial 151 A', $4),
         ('POSITION', $1, $2, $3, 'Posição oficial 151 B', $4)
       returning id`,
      [centerRows[0]?.id, workId, subworkId, roleId],
    );
    const officialPositionId = positionRows[0]?.id as string;
    const otherPositionId = positionRows[1]?.id as string;
    const { rows: employeeRows } = await db.query<{ id: string }>(
      `insert into public.employees (company_code, company_name, registration, name)
       values ('752', 'SRS DESENVOLVIMENTO LTDA', 'SIM-151', 'Funcionário simulação 151')
       returning id`,
    );
    const employeeId = employeeRows[0]?.id as string;
    const adminId = await createUser(db, "allocation-simulation-151@test.local", "ADMIN");

    await asUser(db, "authenticated", adminId);
    await db.query(
      `select public.transfer_employee_workforce_allocation($1::uuid, $2::uuid)`,
      [employeeId, officialPositionId],
    );
    const { rows: simulationRows } = await db.query<{ id: string }>(
      `select public.create_workforce_allocation_simulation($1::uuid) as id`,
      [workId],
    );
    const simulationId = simulationRows[0]?.id as string;
    const { rows: initialAssignments } = await db.query<{ employee_id: string; position_id: string }>(
      `select employee_id, position_id
         from public.workforce_allocation_simulation_assignments
        where simulation_id = $1`,
      [simulationId],
    );
    expect(initialAssignments).toEqual([
      { employee_id: employeeId, position_id: officialPositionId },
    ]);

    await db.query(
      `select public.assign_employee_workforce_allocation_simulation($1::uuid, $2::uuid, $3::uuid)`,
      [simulationId, employeeId, otherPositionId],
    );
    const { rows: officialLink } = await db.query<{ position_id: string; ended_at: string | null }>(
      `select position_id, ended_at
         from public.workforce_allocation_links
        where employee_id = $1 and ended_at is null`,
      [employeeId],
    );
    expect(officialLink).toEqual([{ position_id: officialPositionId, ended_at: null }]);

    const { rows: simulationAssignment } = await db.query<{ position_id: string }>(
      `select position_id
         from public.workforce_allocation_simulation_assignments
        where simulation_id = $1 and employee_id = $2`,
      [simulationId, employeeId],
    );
    expect(simulationAssignment).toEqual([{ position_id: otherPositionId }]);

    await db.query(
      `select public.update_workforce_allocation_simulation_node(
         $1::uuid, 'Posição editada só na simulação', true, null, null, 'Cargo simulado', 'II'
       )`,
      [otherPositionId],
    );
    const { rows: sourceNode } = await db.query<{ name: string }>(
      `select name from public.workforce_allocation_nodes where id = $1`,
      [otherPositionId],
    );
    const { rows: copiedNode } = await db.query<{ name: string; role_level: string }>(
      `select name, role_level
         from public.workforce_allocation_simulation_nodes
        where simulation_id = $1 and id = $2`,
      [simulationId, otherPositionId],
    );
    expect(sourceNode[0]?.name).toBe("Cargo simulação 151");
    expect(copiedNode).toEqual([
      { name: "Posição editada só na simulação", role_level: "II" },
    ]);
  });

  it("155 exclui na simulação uma subárvore com funcionários alocados sem alterar a estrutura oficial", async () => {
    await asSuperUser(db);
    const { rows: workRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_works (name)
       values ('Obra para exclusão simulada 155')
       returning id`,
    );
    const workId = workRows[0]?.id as string;
    const { rows: subworkRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_subworks (work_id, name)
       values ($1, 'Sub-obra para exclusão simulada 155')
       returning id`,
      [workId],
    );
    const subworkId = subworkRows[0]?.id as string;
    const { rows: roleRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_roles (work_id, name, level, base_salary)
       values ($1, 'Cargo simulação exclusão 155', 'I', 3000)
       returning id`,
      [workId],
    );
    const roleId = roleRows[0]?.id as string;
    const { rows: areaRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, work_id, subwork_id, name)
       values ('AREA', $1, $2, 'Área oficial exclusão 155')
       returning id`,
      [workId, subworkId],
    );
    const areaId = areaRows[0]?.id as string;
    const { rows: shiftRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, parent_id, work_id, subwork_id, name)
       values ('SHIFT', $1, $2, $3, 'Turno oficial exclusão 155')
       returning id`,
      [areaId, workId, subworkId],
    );
    const { rows: centerRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, parent_id, work_id, subwork_id, name)
       values ('WORK_CENTER', $1, $2, $3, 'Centro oficial exclusão 155')
       returning id`,
      [shiftRows[0]?.id, workId, subworkId],
    );
    const { rows: positionRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, parent_id, work_id, subwork_id, name, workforce_role_id)
       values ('POSITION', $1, $2, $3, 'Posição oficial exclusão 155', $4)
       returning id`,
      [centerRows[0]?.id, workId, subworkId, roleId],
    );
    const positionId = positionRows[0]?.id as string;
    const { rows: employeeRows } = await db.query<{ id: string }>(
      `insert into public.employees (company_code, company_name, registration, name)
       values ('752', 'SRS DESENVOLVIMENTO LTDA', 'SIM-155', 'Funcionário simulação exclusão 155')
       returning id`,
    );
    const employeeId = employeeRows[0]?.id as string;
    const adminId = await createUser(db, "allocation-simulation-delete-155@test.local", "ADMIN");

    await asUser(db, "authenticated", adminId);
    await db.query(
      `select public.transfer_employee_workforce_allocation($1::uuid, $2::uuid)`,
      [employeeId, positionId],
    );
    const { rows: simulationRows } = await db.query<{ id: string }>(
      `select public.create_workforce_allocation_simulation($1::uuid) as id`,
      [workId],
    );
    const simulationId = simulationRows[0]?.id as string;

    await db.query(
      `select public.delete_workforce_allocation_simulation_subtree($1::uuid)`,
      [areaId],
    );

    const { rows: remainingSimulationNodes } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_allocation_simulation_nodes
        where simulation_id = $1`,
      [simulationId],
    );
    const { rows: remainingSimulationAssignments } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_allocation_simulation_assignments
        where simulation_id = $1`,
      [simulationId],
    );
    expect(remainingSimulationNodes[0]?.count).toBe(0);
    expect(remainingSimulationAssignments[0]?.count).toBe(0);

    const { rows: officialLink } = await db.query<{ position_id: string; ended_at: string | null }>(
      `select position_id, ended_at
         from public.workforce_allocation_links
        where employee_id = $1 and ended_at is null`,
      [employeeId],
    );
    expect(officialLink).toEqual([{ position_id: positionId, ended_at: null }]);

    await expect(
      db.query(`select public.delete_workforce_allocation_subtree($1::uuid)`, [areaId]),
    ).rejects.toThrow(/histórico de alocação/i);
    const { rows: remainingOfficialNodes } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_allocation_nodes
        where work_id = $1`,
      [workId],
    );
    expect(remainingOfficialNodes[0]?.count).toBe(4);
  });

  it("152 importa a referência salarial e preserva o ID do nível I já existente", async () => {
    await asSuperUser(db);
    const { rows: referenceCount } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.workforce_salary_reference`,
    );
    expect(referenceCount[0]?.count).toBe(48);

    const { rows: workRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_works (name, active)
       values ('Obra teste 152 legado', true)
       returning id`,
    );
    const workId = workRows[0]?.id as string;
    await db.query(
      `delete from public.workforce_allocation_roles
        where work_id = $1 and lower(name) = 'serralheiro'`,
      [workId],
    );
    const { rows: roleRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_roles (
         work_id, name, level, base_salary
       ) values ($1, 'Serralheiro', 'I', 1000)
       returning id`,
      [workId],
    );
    const existingRoleId = roleRows[0]?.id as string;
    await db.query(
      `select public.ensure_workforce_salary_reference_for_work($1::uuid)`,
      [workId],
    );

    const { rows: roles } = await db.query<{
      id: string;
      level: string;
      base_salary: string;
    }>(
      `select id, level, base_salary::text
         from public.workforce_allocation_roles
        where work_id = $1 and lower(name) = 'serralheiro'
        order by level`,
      [workId],
    );
    expect(roles).toHaveLength(9);
    expect(roles.find((role) => role.level === "I-A")).toMatchObject({
      id: existingRoleId,
      base_salary: "3119.62000",
    });
    expect(roles.find((role) => role.level === "III-C")?.base_salary).toBe("3990.20867");
    const { rows: totalRoles } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_allocation_roles
        where work_id = $1`,
      [workId],
    );
    expect(totalRoles[0]?.count).toBe(48 * 9);
  });

  it("152 cria I-A antes de converter grupos legados que só têm II e III", async () => {
    await asSuperUser(db);
    const { rows: workRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_works (name, active)
       values ('Obra teste 152 sem nível I', true)
       returning id`,
    );
    const workId = workRows[0]?.id as string;
    await db.query(
      `delete from public.workforce_allocation_roles
        where work_id = $1 and lower(name) = 'serralheiro'`,
      [workId],
    );
    const { rows: legacyRows } = await db.query<{ id: string; level: string }>(
      `insert into public.workforce_allocation_roles (
         work_id, name, level, base_salary
       ) values ($1, 'Serralheiro', 'II', 2000),
                ($1, 'Serralheiro', 'III', 3000)
       returning id, level`,
      [workId],
    );
    const legacyIdByLevel = Object.fromEntries(
      legacyRows.map((row) => [row.level, row.id]),
    );

    await db.query(
      `select public.ensure_workforce_salary_reference_for_work($1::uuid)`,
      [workId],
    );

    const { rows: roles } = await db.query<{
      id: string;
      level: string;
      base_salary: string;
    }>(
      `select id, level, base_salary::text
         from public.workforce_allocation_roles
        where work_id = $1 and lower(name) = 'serralheiro'`,
      [workId],
    );
    expect(roles).toHaveLength(9);
    expect(roles.find((role) => role.level === "I-A")?.base_salary).toBe("3119.62000");
    expect(roles.find((role) => role.level === "II-A")?.id).toBe(legacyIdByLevel.II);
    expect(roles.find((role) => role.level === "III-A")?.id).toBe(legacyIdByLevel.III);
  });

  it("152 recalcula automaticamente os níveis derivados quando I-A muda", async () => {
    await asSuperUser(db);
    const { rows: workRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_works (name, active)
       values ('Obra teste 152 fórmula', true)
       returning id`,
    );
    const workId = workRows[0]?.id as string;
    await db.query(
      `update public.workforce_allocation_roles
          set base_salary = 2000
        where work_id = $1
          and name = 'SERRALHEIRO'
          and level = 'I-A'`,
      [workId],
    );
    await db.query(
      `update public.workforce_allocation_roles
          set base_salary = 999999
        where work_id = $1
          and name = 'SERRALHEIRO'
          and level = 'III-C'`,
      [workId],
    );

    const { rows } = await db.query<{ level: string; base_salary: string }>(
      `select level, base_salary::text
         from public.workforce_allocation_roles
        where work_id = $1 and name = 'SERRALHEIRO'
        order by array_position(
          array['I-A','I-B','I-C','II-A','II-B','II-C','III-A','III-B','III-C'],
          level
        )`,
      [workId],
    );
    expect(rows.map((row) => Number(row.base_salary))).toEqual([
      2000,
      2060,
      2121.8,
      2185.454,
      2251.01762,
      2318.54815,
      2388.10459,
      2459.74773,
      2558.13764,
    ]);
  });
});

describe("156_workforce_allocation_simulation_scope_copy", () => {
  it("copia sub-obra e subárvores em qualquer nível, preservando o restante da simulação", async () => {
    await asSuperUser(db);
    const { rows: workRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_works (name)
       values ('Obra para cópia parcial 156')
       returning id`,
    );
    const workId = workRows[0]?.id as string;
    const { rows: subworkRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_subworks (work_id, name)
       values ($1, 'Sub-obra para cópia parcial 156')
       returning id`,
      [workId],
    );
    const subworkId = subworkRows[0]?.id as string;
    const { rows: roleRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_roles (work_id, name, level, base_salary)
       values ($1, 'Cargo para cópia 156', 'I-A', 3000)
       returning id`,
      [workId],
    );
    const roleId = roleRows[0]?.id as string;
    const { rows: areaRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, work_id, subwork_id, name)
       values ('AREA', $1, $2, 'Área oficial 156')
       returning id`,
      [workId, subworkId],
    );
    const areaId = areaRows[0]?.id as string;
    const { rows: shiftRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, parent_id, work_id, subwork_id, name)
       values ('SHIFT', $1, $2, $3, 'Turno oficial 156')
       returning id`,
      [areaId, workId, subworkId],
    );
    const shiftId = shiftRows[0]?.id as string;
    const { rows: centerRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, parent_id, work_id, subwork_id, name)
       values ('WORK_CENTER', $1, $2, $3, 'Centro oficial 156')
       returning id`,
      [shiftId, workId, subworkId],
    );
    const centerId = centerRows[0]?.id as string;
    const { rows: positionRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, parent_id, work_id, subwork_id, name, workforce_role_id)
       values ('POSITION', $1, $2, $3, 'Posição oficial 156', $4)
       returning id`,
      [centerId, workId, subworkId, roleId],
    );
    const positionId = positionRows[0]?.id as string;
    const { rows: employeeRows } = await db.query<{ id: string }>(
      `insert into public.employees (company_code, company_name, registration, name)
       values ('752', 'SRS DESENVOLVIMENTO LTDA', 'SIM-156', 'Funcionário simulação 156')
       returning id`,
    );
    const employeeId = employeeRows[0]?.id as string;
    const adminId = await createUser(db, "allocation-simulation-scope-156@test.local", "ADMIN");

    await asUser(db, "authenticated", adminId);
    await db.query(
      `select public.transfer_employee_workforce_allocation($1::uuid, $2::uuid)`,
      [employeeId, positionId],
    );

    const { rows: simulationRows } = await db.query<{ id: string }>(
      `select public.copy_workforce_allocation_simulation_scope($1::uuid, 'NODE', $2::uuid) as id`,
      [workId, positionId],
    );
    const simulationId = simulationRows[0]?.id as string;
    const { rows: initialTree } = await db.query<{
      node_type: string;
      source_node_id: string;
      parent_id: string | null;
    }>(
      `select node_type, source_node_id, parent_id
         from public.workforce_allocation_simulation_nodes
        where simulation_id = $1
        order by case node_type when 'AREA' then 1 when 'SHIFT' then 2
                  when 'WORK_CENTER' then 3 else 4 end`,
      [simulationId],
    );
    expect(initialTree).toEqual([
      { node_type: "AREA", source_node_id: areaId, parent_id: null },
      { node_type: "SHIFT", source_node_id: shiftId, parent_id: areaId },
      { node_type: "WORK_CENTER", source_node_id: centerId, parent_id: shiftId },
      { node_type: "POSITION", source_node_id: positionId, parent_id: centerId },
    ]);

    await asSuperUser(db);
    await db.query(
      `update public.workforce_allocation_simulation_nodes
          set name = 'Área alterada somente na simulação'
        where simulation_id = $1 and source_node_id = $2`,
      [simulationId, areaId],
    );
    await db.query(
      `insert into public.workforce_allocation_simulation_nodes
         (id, simulation_id, subwork_id, node_type, name, source_node_id)
       values (gen_random_uuid(), $1, $2, 'AREA', 'Área criada na simulação', null)`,
      [simulationId, subworkId],
    );
    await db.query(
      `update public.workforce_allocation_nodes
          set name = 'Centro oficial atualizado 156'
        where id = $1`,
      [centerId],
    );

    await asUser(db, "authenticated", adminId);
    await db.query(
      `select public.copy_workforce_allocation_simulation_scope($1::uuid, 'NODE', $2::uuid)`,
      [workId, centerId],
    );
    const { rows: refreshedBranch } = await db.query<{ name: string; node_type: string }>(
      `select name, node_type
         from public.workforce_allocation_simulation_nodes
        where simulation_id = $1
        order by node_type, name`,
      [simulationId],
    );
    expect(refreshedBranch).toContainEqual({
      name: "Área alterada somente na simulação",
      node_type: "AREA",
    });
    expect(refreshedBranch).toContainEqual({
      name: "Centro oficial atualizado 156",
      node_type: "WORK_CENTER",
    });
    expect(refreshedBranch).toContainEqual({
      name: "Área criada na simulação",
      node_type: "AREA",
    });

    await db.query(
      `select public.copy_workforce_allocation_simulation_scope($1::uuid, 'NODE', $2::uuid)`,
      [workId, shiftId],
    );
    await db.query(
      `select public.copy_workforce_allocation_simulation_scope($1::uuid, 'NODE', $2::uuid)`,
      [workId, areaId],
    );
    await db.query(
      `select public.copy_workforce_allocation_simulation_scope($1::uuid, 'SUBWORK', $2::uuid)`,
      [workId, subworkId],
    );
    const { rows: finalNodes } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_allocation_simulation_nodes
        where simulation_id = $1`,
      [simulationId],
    );
    const { rows: finalAssignments } = await db.query<{ employee_id: string; position_id: string }>(
      `select employee_id, position_id
         from public.workforce_allocation_simulation_assignments
        where simulation_id = $1`,
      [simulationId],
    );
    expect(finalNodes[0]?.count).toBe(4);
    expect(finalAssignments).toEqual([{ employee_id: employeeId, position_id: positionId }]);

    await asSuperUser(db);
    const { rows: officialLink } = await db.query<{ position_id: string; ended_at: string | null }>(
      `select position_id, ended_at
         from public.workforce_allocation_links
        where employee_id = $1 and ended_at is null`,
      [employeeId],
    );
    expect(officialLink).toEqual([{ position_id: positionId, ended_at: null }]);
  });
});

describe("180_workforce_allocation_simulation_nodes_id_default", () => {
  it("cria nós da simulação com um ID gerado automaticamente", async () => {
    await asSuperUser(db);
    const { rows: workRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_works (name)
       values ('Obra para teste do ID de simulação 180')
       returning id`,
    );
    const workId = workRows[0]?.id as string;
    const { rows: simulationRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_simulations (source_work_id, work_name)
       values ($1, 'Obra para teste do ID de simulação 180')
       returning id`,
      [workId],
    );
    const simulationId = simulationRows[0]?.id as string;
    const { rows: subworkRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_simulation_subworks
         (id, simulation_id, name)
       values (gen_random_uuid(), $1, 'Sub-obra para teste do ID 180')
       returning id`,
      [simulationId],
    );
    const subworkId = subworkRows[0]?.id as string;
    const adminId = await createUser(db, "allocation-simulation-node-id-180@test.local", "ADMIN");

    await asUser(db, "authenticated", adminId);
    const { rows: createdRows } = await db.query<{ id: string }>(
      `select public.create_workforce_allocation_simulation_node(
         $1::uuid, $2::uuid, null, 'AREA', 'Área criada na simulação 180'
       ) as id`,
      [simulationId, subworkId],
    );
    const createdId = createdRows[0]?.id;
    expect(createdId).toBeTruthy();

    const { rows: nodeRows } = await db.query<{ id: string; name: string }>(
      `select id, name
         from public.workforce_allocation_simulation_nodes
        where simulation_id = $1 and subwork_id = $2`,
      [simulationId, subworkId],
    );
    expect(nodeRows).toEqual([
      { id: createdId, name: "Área criada na simulação 180" },
    ]);
  });
});

describe("181_workforce_allocation_simulation_external_scope", () => {
  it("restringe leitura ao escopo da obra e mantém operações internas bloqueadas para externos", async () => {
    await asSuperUser(db);
    const { rows: works } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_works (name)
       values ('Obra simulação externa 181 A'), ('Obra simulação externa 181 B')
       returning id`,
    );
    const workA = works[0]!.id;
    const workB = works[1]!.id;
    const { rows: subworks } = await db.query<{ id: string; work_id: string }>(
      `insert into public.workforce_allocation_subworks (work_id, name)
       values ($1, 'Sub-obra 181 A'), ($2, 'Sub-obra 181 B')
       returning id, work_id`,
      [workA, workB],
    );
    const subworkA = subworks.find((row) => row.work_id === workA)!.id;
    const subworkB = subworks.find((row) => row.work_id === workB)!.id;
    const { rows: roles } = await db.query<{ id: string; work_id: string }>(
      `insert into public.workforce_allocation_roles (work_id, name, level, base_salary)
       values ($1, 'Cargo 181 A', 'I', 3000), ($2, 'Cargo 181 B', 'I', 3000)
       returning id, work_id`,
      [workA, workB],
    );
    const roleA = roles.find((row) => row.work_id === workA)!.id;
    const roleB = roles.find((row) => row.work_id === workB)!.id;

    const { rows: areas } = await db.query<{ id: string; work_id: string }>(
      `insert into public.workforce_allocation_nodes (node_type, work_id, subwork_id, name)
       values ('AREA', $1, $2, 'Área oficial 181 A'), ('AREA', $3, $4, 'Área oficial 181 B')
       returning id, work_id`,
      [workA, subworkA, workB, subworkB],
    );
    const areaA = areas.find((row) => row.work_id === workA)!.id;
    const areaB = areas.find((row) => row.work_id === workB)!.id;
    const { rows: shifts } = await db.query<{ id: string; work_id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, parent_id, work_id, subwork_id, name)
       values
         ('SHIFT', $1, $2, $3, 'Turno oficial 181 A'),
         ('SHIFT', $4, $5, $6, 'Turno oficial 181 B')
       returning id, work_id`,
      [areaA, workA, subworkA, areaB, workB, subworkB],
    );
    const shiftA = shifts.find((row) => row.work_id === workA)!.id;
    const shiftB = shifts.find((row) => row.work_id === workB)!.id;
    const { rows: centers } = await db.query<{ id: string; work_id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, parent_id, work_id, subwork_id, name)
       values
         ('WORK_CENTER', $1, $2, $3, 'Centro oficial 181 A'),
         ('WORK_CENTER', $4, $5, $6, 'Centro oficial 181 B')
       returning id, work_id`,
      [shiftA, workA, subworkA, shiftB, workB, subworkB],
    );
    const centerA = centers.find((row) => row.work_id === workA)!.id;
    const centerB = centers.find((row) => row.work_id === workB)!.id;
    const { rows: positions } = await db.query<{ id: string; work_id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, parent_id, work_id, subwork_id, workforce_role_id, name)
       values
         ('POSITION', $1, $2, $3, $4, 'Posição oficial 181 A1'),
         ('POSITION', $1, $2, $3, $4, 'Posição oficial 181 A2'),
         ('POSITION', $5, $6, $7, $8, 'Posição oficial 181 B')
       returning id, work_id`,
      [centerA, workA, subworkA, roleA, centerB, workB, subworkB, roleB],
    );
    const positionA1 = positions[0]!.id;
    const positionA2 = positions[1]!.id;
    const positionB = positions[2]!.id;

    const { rows: employees } = await db.query<{ id: string }>(
      `insert into public.employees (company_code, company_name, registration, name)
       values
         ('752', 'SRS 752', 'SIM-181-A', 'Funcionário visível 181'),
         ('752', 'SRS 752', 'SIM-181-B', 'Funcionário oculto 181'),
         ('752', 'SRS 752', 'SIM-181-C', 'Funcionário obra B 181')
       returning id`,
    );
    const visibleEmployeeId = employees[0]!.id;
    const hiddenEmployeeId = employees[1]!.id;
    const workBEmployeeId = employees[2]!.id;
    await db.query(
      `insert into public.workforce_allocation_links (employee_id, position_id)
       values ($1, $2), ($3, $4)`,
      [visibleEmployeeId, positionA1, workBEmployeeId, positionB],
    );

    const adminId = await createUser(db, "simulation-scope-admin-181@test.local", "ADMIN");
    const externalId = await createUser(db, "simulation-scope-external-181@test.local", "VISUALIZADOR");
    await db.query(`update public.profiles set account_type = 'EXTERNAL' where id = $1`, [externalId]);
    await db.query(
      `insert into public.profile_workforce_allocation_work_access (profile_id, work_id)
       values ($1, $2)`,
      [externalId, workA],
    );
    await db.query(
      `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
       values
         ($1, 'rh.allocations.view', true),
         ($1, 'rh.allocations.create_location', true),
         ($1, 'rh.allocations.create_area', true),
         ($1, 'rh.allocations.create_shift', true),
         ($1, 'rh.allocations.create_work_center', true),
         ($1, 'rh.allocations.create_position', true)`,
      [externalId],
    );

    await asUser(db, "authenticated", adminId);
    const { rows: createdSimulationA } = await db.query<{ id: string }>(
      `select public.create_workforce_allocation_simulation($1::uuid) as id`,
      [workA],
    );
    const { rows: createdSimulationB } = await db.query<{ id: string }>(
      `select public.create_workforce_allocation_simulation($1::uuid) as id`,
      [workB],
    );
    const simulationA = createdSimulationA[0]!.id;
    const simulationB = createdSimulationB[0]!.id;

    await asSuperUser(db);
    await db.query(
      `insert into public.workforce_allocation_simulation_assignments
         (simulation_id, employee_id, position_id)
       values ($1, $2, $3)`,
      [simulationA, hiddenEmployeeId, positionA2],
    );

    await asUser(db, "authenticated", externalId);
    const { rows: visibleSimulations } = await db.query<{ id: string }>(
      `select id from public.workforce_allocation_simulations order by source_work_id`,
    );
    expect(visibleSimulations.map((row) => row.id)).toEqual([simulationA]);
    expect(visibleSimulations.map((row) => row.id)).not.toContain(simulationB);

    const { rows: visibleSubworks } = await db.query<{ id: string; simulation_id: string }>(
      `select id, simulation_id from public.workforce_allocation_simulation_subworks`,
    );
    expect(visibleSubworks).toEqual([{ id: subworkA, simulation_id: simulationA }]);

    const { rows: visibleNodes } = await db.query<{ id: string; simulation_id: string }>(
      `select id, simulation_id from public.workforce_allocation_simulation_nodes`,
    );
    expect(visibleNodes.every((row) => row.simulation_id === simulationA)).toBe(true);
    expect(visibleNodes.map((row) => row.id)).toEqual(
      expect.arrayContaining([areaA, shiftA, centerA, positionA1, positionA2]),
    );
    expect(visibleNodes.map((row) => row.id)).not.toContain(areaB);

    const { rows: visibleAssignments } = await db.query<{
      simulation_id: string;
      employee_id: string;
    }>(
      `select simulation_id, employee_id
         from public.workforce_allocation_simulation_assignments`,
    );
    expect(visibleAssignments).toEqual([
      { simulation_id: simulationA, employee_id: visibleEmployeeId },
    ]);
    expect(visibleAssignments.map((row) => row.employee_id)).not.toContain(hiddenEmployeeId);
    expect(visibleAssignments.map((row) => row.employee_id)).not.toContain(workBEmployeeId);

    // O externo mantém as permissões de criação da Estrutura Atual dentro
    // das simulações das obras vinculadas ao seu perfil.
    const { rows: createdSubworkRows } = await db.query<{ id: string }>(
      `select public.create_workforce_allocation_simulation_subwork(
         $1::uuid, 'Sub-obra criada pelo externo 181'
       ) as id`,
      [simulationA],
    );
    const externalSubworkId = createdSubworkRows[0]!.id;
    const { rows: createdAreaRows } = await db.query<{ id: string }>(
      `select public.create_workforce_allocation_simulation_node(
         $1::uuid, $2::uuid, null, 'AREA', 'Área criada pelo externo 181',
         'Líder 181', 'Encarregado 181'
       ) as id`,
      [simulationA, externalSubworkId],
    );
    const externalAreaId = createdAreaRows[0]!.id;
    const { rows: createdShiftRows } = await db.query<{ id: string }>(
      `select public.create_workforce_allocation_simulation_node(
         $1::uuid, $2::uuid, $3::uuid, 'SHIFT', 'Turno criado pelo externo 181'
       ) as id`,
      [simulationA, externalSubworkId, externalAreaId],
    );
    const externalShiftId = createdShiftRows[0]!.id;
    const { rows: createdCenterRows } = await db.query<{ id: string }>(
      `select public.create_workforce_allocation_simulation_node(
         $1::uuid, $2::uuid, $3::uuid, 'WORK_CENTER', 'Centro criado pelo externo 181'
       ) as id`,
      [simulationA, externalSubworkId, externalShiftId],
    );
    const externalCenterId = createdCenterRows[0]!.id;
    const { rows: createdPositionRows } = await db.query<{ id: string }>(
      `select public.create_workforce_allocation_simulation_node(
         $1::uuid, $2::uuid, $3::uuid, 'POSITION', 'Posição externa 181',
         null, null, 'Cargo externo 181', 'I'
       ) as id`,
      [simulationA, externalSubworkId, externalCenterId],
    );
    expect(externalSubworkId).toBeTruthy();
    expect(externalAreaId).toBeTruthy();
    expect(externalShiftId).toBeTruthy();
    expect(externalCenterId).toBeTruthy();
    expect(createdPositionRows[0]?.id).toBeTruthy();

    await expect(
      db.query(
        `select public.create_workforce_allocation_simulation_subwork(
           $1::uuid, 'Sub-obra fora do escopo 181'
         )`,
        [simulationB],
      ),
    ).rejects.toThrow(/escopo de acesso/i);
    await expect(
      db.query(
        `select public.create_workforce_allocation_simulation_node(
           $1::uuid, $2::uuid, null, 'AREA', 'Área fora do escopo 181'
         )`,
        [simulationB, subworkB],
      ),
    ).rejects.toThrow(/escopo de acesso/i);

    await expect(
      db.query(`select public.create_workforce_allocation_simulation($1::uuid)`, [workA]),
    ).rejects.toThrow(/Sem permissão para gerar/i);
    await expect(
      db.query(
        `select public.copy_workforce_allocation_simulation_scope(
           $1::uuid, 'SUBWORK', $2::uuid
         )`,
        [workA, subworkA],
      ),
    ).rejects.toThrow(/Sem permissão para copiar/i);
    await expect(
      db.query(
        `select public.update_workforce_allocation_simulation_subwork(
           $1::uuid, 'Sub-obra alterada 181', true
         )`,
        [externalSubworkId],
      ),
    ).rejects.toThrow(/Sem permissão para editar sub-obras/i);
    await expect(
      db.query(`select public.delete_workforce_allocation_simulation_subwork($1::uuid)`, [
        subworkA,
      ]),
    ).rejects.toThrow(/Sem permissão para excluir sub-obras/i);
    await expect(
      db.query(
        `select public.update_workforce_allocation_simulation_node(
           $1::uuid, 'Área alterada 181', true, null, null, null, null
         )`,
        [externalAreaId],
      ),
    ).rejects.toThrow(/Sem permissão para editar itens/i);
    await expect(
      db.query(`select public.delete_workforce_allocation_simulation_subtree($1::uuid)`, [
        externalAreaId,
      ]),
    ).rejects.toThrow(/Sem permissão para excluir estrutura/i);
    await expect(
      db.query(
        `select public.assign_employee_workforce_allocation_simulation(
           $1::uuid, $2::uuid, $3::uuid
         )`,
        [simulationA, visibleEmployeeId, createdPositionRows[0]!.id],
      ),
    ).rejects.toThrow(/Sem permissão para alocar/i);
    await expect(
      db.query(
        `select public.end_employee_workforce_allocation_simulation($1::uuid, $2::uuid)`,
        [simulationA, visibleEmployeeId],
      ),
    ).rejects.toThrow(/Sem permissão para desalocar/i);

    // Internos continuam lendo todas as simulações e alocações.
    await asUser(db, "authenticated", adminId);
    const { rows: internalSimulations } = await db.query<{ id: string }>(
      `select id
         from public.workforce_allocation_simulations
        where id in ($1, $2)
        order by id`,
      [simulationA, simulationB],
    );
    expect(internalSimulations.map((row) => row.id).sort()).toEqual(
      [simulationA, simulationB].sort(),
    );
    const { rows: internalAssignments } = await db.query<{ employee_id: string }>(
      `select employee_id
         from public.workforce_allocation_simulation_assignments
        where simulation_id = $1
        order by employee_id`,
      [simulationA],
    );
    expect(internalAssignments.map((row) => row.employee_id).sort()).toEqual(
      [visibleEmployeeId, hiddenEmployeeId].sort(),
    );
  });
});

describe("exclusão de turno na Estrutura Atual", () => {
  it("exclui um turno recém-criado sem dependentes", async () => {
    await asSuperUser(db);
    const { rows: workRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_works (name)
       values ('Obra teste exclusão de turno')
       returning id`,
    );
    const workId = workRows[0]?.id as string;
    const { rows: subworkRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_subworks (work_id, name)
       values ($1, 'Sub-obra teste exclusão de turno')
       returning id`,
      [workId],
    );
    const subworkId = subworkRows[0]?.id as string;
    const { rows: areaRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, work_id, subwork_id, name)
       values ('AREA', $1, $2, 'Área teste exclusão de turno')
       returning id`,
      [workId, subworkId],
    );
    const areaId = areaRows[0]?.id as string;
    const { rows: shiftRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, parent_id, work_id, subwork_id, name)
       values ('SHIFT', $1, $2, $3, 'Turno Z teste')
       returning id`,
      [areaId, workId, subworkId],
    );
    const shiftId = shiftRows[0]?.id as string;
    const adminId = await createUser(db, "allocation-delete-shift@test.local", "ADMIN");

    await asUser(db, "authenticated", adminId);
    await db.query(
      `select public.delete_workforce_allocation_subtree($1::uuid)`,
      [shiftId],
    );

    await asSuperUser(db);
    const { rows: remainingRows } = await db.query<{ count: number }>(
      `select count(*)::int as count
         from public.workforce_allocation_nodes
        where id = $1`,
      [shiftId],
    );
    expect(remainingRows[0]?.count).toBe(0);
  });
});

describe("161_remove_legacy_employee_allocation", () => {
  it("arquiva o legado, migra escopos externos e conserva integralmente a estrutura atual", async () => {
    const legacy = await createTestDatabase({
      maxMigration: "160_bulk_process_schedule_classification.sql",
    });
    try {
      const { db: legacyDb } = legacy;
      await asSuperUser(legacyDb);

      const { rows: workRows } = await legacyDb.query<{ id: string }>(
        `insert into public.workforce_allocation_works (name)
         values ('BRAFER') returning id`,
      );
      const workId = workRows[0]!.id;
      const { rows: subworkRows } = await legacyDb.query<{ id: string }>(
        `insert into public.workforce_allocation_subworks (work_id, name)
         values ($1, 'BRAFER ARAUCARIA- PR EXPEDIÇÃO') returning id`,
        [workId],
      );
      const subworkId = subworkRows[0]!.id;
      const { rows: currentRoleRows } = await legacyDb.query<{ id: string }>(
        `insert into public.workforce_allocation_roles (work_id, name, level, base_salary)
         values ($1, 'Soldador', 'I', 1000) returning id`,
        [workId],
      );
      const currentRoleId = currentRoleRows[0]!.id;
      const { rows: areaRows } = await legacyDb.query<{ id: string }>(
        `insert into public.workforce_allocation_nodes
           (node_type, work_id, subwork_id, name)
         values ('AREA', $1, $2, 'Solda') returning id`,
        [workId, subworkId],
      );
      const { rows: shiftRows } = await legacyDb.query<{ id: string }>(
        `insert into public.workforce_allocation_nodes
           (node_type, parent_id, work_id, subwork_id, name)
         values ('SHIFT', $1, $2, $3, '1º turno') returning id`,
        [areaRows[0]!.id, workId, subworkId],
      );
      const { rows: centerRows } = await legacyDb.query<{ id: string }>(
        `insert into public.workforce_allocation_nodes
           (node_type, parent_id, work_id, subwork_id, name)
         values ('WORK_CENTER', $1, $2, $3, 'Solda') returning id`,
        [shiftRows[0]!.id, workId, subworkId],
      );
      const { rows: positionRows } = await legacyDb.query<{ id: string }>(
        `insert into public.workforce_allocation_nodes
           (node_type, parent_id, work_id, subwork_id, workforce_role_id, name)
         values ('POSITION', $1, $2, $3, $4, 'Soldador')
         returning id`,
        [centerRows[0]!.id, workId, subworkId, currentRoleId],
      );
      const currentPositionId = positionRows[0]!.id;
      const { rows: currentEmployeeRows } = await legacyDb.query<{ id: string }>(
        `insert into public.employees (company_code, company_name, registration, name)
         values ('752', 'SRS 752', 'CURRENT-161', 'Funcionário atual')
         returning id`,
      );
      const currentEmployeeId = currentEmployeeRows[0]!.id;

      const addLegacyNode = async (
        parentId: string | null,
        nodeType: "CLIENT" | "LOCATION" | "SHIFT" | "AREA" | "POSITION",
        name: string,
      ) => {
        const { rows } = await legacyDb.query<{ id: string }>(
          `insert into public.employee_allocation_nodes (
             company_code, company_name, parent_id, node_type, name
           ) values ('752', 'SRS 752', $1, $2, $3)
           returning id`,
          [parentId, nodeType, name],
        );
        return rows[0]!.id;
      };
      const legacyClientId = await addLegacyNode(null, "CLIENT", "BRAFER- ARAUCARIA EXPEDIÇÃO");
      const legacyLocationId = await addLegacyNode(
        legacyClientId,
        "LOCATION",
        "MOVIMENTAÇÃO PATIO NOVO",
      );
      const legacyShiftId = await addLegacyNode(legacyLocationId, "SHIFT", "1º turno");
      const legacyAreaId = await addLegacyNode(legacyShiftId, "AREA", "EMPILHADEIRA 06");
      const legacyPositionId = await addLegacyNode(legacyAreaId, "POSITION", "Soldador");
      const { rows: legacyEmployeeRows } = await legacyDb.query<{ id: string }>(
        `insert into public.employees (
           company_code, company_name, registration, name, allocation_position_id
         ) values ('752', 'SRS 752', 'LEGACY-161', 'Funcionário sem vínculo atual', $1)
         returning id`,
        [legacyPositionId],
      );

      await legacyDb.query(
        `insert into public.workforce_allocation_links
           (employee_id, position_id, legacy_position_id)
         values ($1, $2, $3)`,
        [currentEmployeeId, currentPositionId, legacyPositionId],
      );

      const { rows: oldFunctionRows } = await legacyDb.query<{ id: string }>(
        `insert into public.recruitment_functions (client_id, name)
         values ($1, 'Soldador') returning id`,
        [legacyClientId],
      );
      const { rows: oldRoleRows } = await legacyDb.query<{ id: string }>(
        `insert into public.recruitment_approved_roles (function_id, client_id, name, level)
         values ($1, $2, 'Soldador', 'Nível inicial') returning id`,
        [oldFunctionRows[0]!.id, legacyClientId],
      );
      const { rows: vacancyRows } = await legacyDb.query<{ id: string }>(
        `insert into public.recruitment_vacancies (
           title, customer, department, location, allocation_client_id,
           allocation_location_id, allocation_area_id, approved_role_id
         ) values (
           'Soldador', 'BRAFER- ARAUCARIA EXPEDIÇÃO', 'EMPILHADEIRA 06',
           'MOVIMENTAÇÃO PATIO NOVO', $1, $2, $3, $4
         )
         returning id`,
        [legacyClientId, legacyLocationId, legacyAreaId, oldRoleRows[0]!.id],
      );
      const externalId = await createUser(legacyDb, "legacy-access-161@test.local", "OPERADOR_F1");
      await legacyDb.query(
        `update public.profiles set account_type = 'EXTERNAL' where id = $1`,
        [externalId],
      );
      await legacyDb.query(
        `insert into public.profile_client_access (profile_id, client_node_id)
         values ($1, $2)`,
        [externalId, legacyClientId],
      );

      const { rows: beforeNodes } = await legacyDb.query<{
        id: string;
        node_type: string;
        parent_id: string | null;
        work_id: string;
        subwork_id: string;
        workforce_role_id: string | null;
      }>(
        `select id, node_type, parent_id, work_id, subwork_id, workforce_role_id
           from public.workforce_allocation_nodes
          order by id`,
      );
      const { rows: beforeLinks } = await legacyDb.query<{
        id: string;
        employee_id: string;
        position_id: string;
        ended_at: string | null;
      }>(
        `select id, employee_id, position_id, ended_at
           from public.workforce_allocation_links
          order by id`,
      );

      await legacyDb.exec(
        readFileSync(
          path.join(process.cwd(), "supabase", "migrations", "161_remove_legacy_employee_allocation.sql"),
          "utf8",
        ),
      );

      const { rows: afterNodes } = await legacyDb.query(
        `select id, node_type, parent_id, work_id, subwork_id, workforce_role_id
           from public.workforce_allocation_nodes
          order by id`,
      );
      const { rows: afterLinks } = await legacyDb.query(
        `select id, employee_id, position_id, ended_at
           from public.workforce_allocation_links
          order by id`,
      );
      expect(afterNodes).toEqual(beforeNodes);
      expect(afterLinks).toEqual(beforeLinks);

      const { rows: mappedVacancy } = await legacyDb.query<{
        workforce_work_id: string;
        workforce_subwork_id: string;
        workforce_role_id: string | null;
        customer: string | null;
        location: string | null;
      }>(
        `select workforce_work_id, workforce_subwork_id, workforce_role_id, customer, location
           from public.recruitment_vacancies where id = $1`,
        [vacancyRows[0]!.id],
      );
      expect(mappedVacancy[0]).toEqual({
        workforce_work_id: workId,
        workforce_subwork_id: subworkId,
        workforce_role_id: currentRoleId,
        customer: "BRAFER",
        location: "BRAFER ARAUCARIA- PR EXPEDIÇÃO",
      });

      const { rows: migratedWorkAccess } = await legacyDb.query<{ work_id: string }>(
        `select work_id from public.profile_workforce_allocation_work_access where profile_id = $1`,
        [externalId],
      );
      expect(migratedWorkAccess).toEqual([{ work_id: workId }]);

      const { rows: archivedOrigin } = await legacyDb.query<{ path: string[] }>(
        `select snapshot->'origin_path' as path
           from public.legacy_allocation_archive
          where source_table = 'workforce_allocation_links.legacy_position'`,
      );
      expect(archivedOrigin[0]?.path).toEqual([
        "BRAFER- ARAUCARIA EXPEDIÇÃO",
        "MOVIMENTAÇÃO PATIO NOVO",
        "1º turno",
        "EMPILHADEIRA 06",
        "Soldador",
      ]);
      const { rows: archivedEmployee } = await legacyDb.query<{ count: number }>(
        `select count(*)::int as count
           from public.legacy_allocation_archive
          where source_table = 'employees.allocation_position'
            and source_key = $1`,
        [legacyEmployeeRows[0]!.id],
      );
      expect(archivedEmployee[0]?.count).toBe(1);

      const { rows: retiredObjects } = await legacyDb.query<{ count: number }>(
        `select count(*)::int as count
           from information_schema.tables
          where table_schema = 'public'
            and table_name in ('employee_allocation_nodes', 'profile_client_access',
              'recruitment_approved_roles', 'recruitment_functions',
              'workforce_allocation_exceptions', 'cost_items',
              'workforce_tax_table_assignments', 'workforce_benefit_table_assignments')`,
      );
      expect(retiredObjects[0]?.count).toBe(0);

      await asUser(legacyDb, "authenticated", externalId);
      await expect(
        legacyDb.query(`select * from public.legacy_allocation_archive`),
      ).rejects.toThrow(/permission denied/i);
    } finally {
      await legacy.close();
    }
  });
});
