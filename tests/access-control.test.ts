import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";

import { asSuperUser, asUser, createTestDatabase, createUser } from "./helpers/test-db";

let db: PGlite;
let close: () => Promise<void>;

beforeAll(async () => {
  const created = await createTestDatabase();
  db = created.db;
  close = created.close;
});

afterAll(async () => {
  await close();
});

async function addNode(
  parentId: string | null,
  nodeType: "CLIENT" | "LOCATION" | "SHIFT" | "AREA" | "POSITION",
  name: string,
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.employee_allocation_nodes (
       company_code, company_name, parent_id, node_type, name
     ) values ('CLIENTES', 'Clientes', $1, $2, $3)
     returning id`,
    [parentId, nodeType, name],
  );
  return rows[0].id;
}

async function addEmployee(
  companyCode: "750" | "752",
  registration: string,
  name: string,
  _retiredPositionId: string | null,
  registeredClient: string | null = null,
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.employees (
       company_code, company_name, registration, name, registered_client
     ) values ($1, $2, $3, $4, $5)
     returning id`,
    [
      companyCode,
      companyCode === "750" ? "SRS 750" : "SRS 752",
      registration,
      name,
      registeredClient,
    ],
  );
  return rows[0].id;
}

describe("access control (migrations 101+)", () => {
  it("permite criar funcionários com permissão efetiva e empresa autorizada, gerando matrícula", async () => {
    await asSuperUser(db);
    const { rows: insertPolicies } = await db.query<{
      policyname: string;
      permissive: string;
      cmd: string;
      with_check: string | null;
    }>(
      `select policyname, permissive, cmd, with_check
         from pg_policies
        where schemaname = 'public' and tablename = 'employees' and cmd = 'INSERT'`,
    );
    expect(insertPolicies).toHaveLength(1);
    expect(insertPolicies[0]?.with_check).toContain("rh.employees.create");
    const internalId = await createUser(db, "employee-create-scope@test.local", "VISUALIZADOR");
    await db.query(
      `insert into public.profile_company_access (profile_id, company_code)
       values ($1, '750')`,
      [internalId],
    );
    await db.query(
      `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
       values
         ($1, 'rh.employees.view', true),
         ($1, 'rh.employees.create', true)`,
      [internalId],
    );

    await asUser(db, "authenticated", internalId);
    const { rows: accessChecks } = await db.query<{
      can_create: boolean;
      can_view: boolean;
      company_allowed: boolean;
      is_external: boolean;
    }>(
      `select
         public.current_profile_has_permission('rh.employees.create') as can_create,
         public.current_profile_has_permission('rh.employees.view') as can_view,
         public.current_profile_company_allowed('750') as company_allowed,
         public.current_profile_is_external() as is_external`,
    );
    expect(accessChecks[0]).toEqual({
      can_create: true,
      can_view: true,
      company_allowed: true,
      is_external: false,
    });
    await db.query(
      `insert into public.employees (company_code, company_name, name)
       values ('750', 'SRS 750', 'Cadastro manual via RLS')`,
    );
    await asSuperUser(db);
    const { rows: saved } = await db.query<{ registration: string }>(
      `select registration from public.employees where name = 'Cadastro manual via RLS'`,
    );
    expect(saved[0]?.registration).toMatch(/^SIS-[A-F0-9]{32}$/);

    await asUser(db, "authenticated", internalId);
    await expect(
      db.query(
        `insert into public.employees (company_code, company_name, name)
         values ('752', 'SRS 752', 'Empresa fora do escopo')`,
      ),
    ).rejects.toThrow(/row-level security/i);
  });

  it("nega a criação de funcionário sem a permissão efetiva", async () => {
    await asSuperUser(db);
    const internalId = await createUser(db, "employee-create-denied@test.local", "VISUALIZADOR");

    await asUser(db, "authenticated", internalId);
    await expect(
      db.query(
        `insert into public.employees (company_code, company_name, name)
         values ('750', 'SRS 750', 'Sem permissão')`,
      ),
    ).rejects.toThrow(/row-level security/i);
  });

  it.skip("escopa usuários externos ao cliente vinculado no modelo aposentado", async () => {
    await asSuperUser(db);
    const clientA = await addNode(null, "CLIENT", "Brafer - Araucária");
    const locationA = await addNode(clientA, "LOCATION", "Local A");
    const shiftA = await addNode(locationA, "SHIFT", "Turno A");
    const areaA = await addNode(shiftA, "AREA", "Área A");
    const positionA = await addNode(areaA, "POSITION", "Posição A");

    const clientB = await addNode(null, "CLIENT", "Cliente B");
    const locationB = await addNode(clientB, "LOCATION", "Local B");
    const shiftB = await addNode(locationB, "SHIFT", "Turno B");
    const areaB = await addNode(shiftB, "AREA", "Área B");
    const positionB = await addNode(areaB, "POSITION", "Posição B");

    const employeeA = await addEmployee("752", "EXT-A", "Funcionário Cliente A", positionA);
    const employeeB = await addEmployee("752", "EXT-B", "Funcionário Cliente B", positionB);
    const employeeUnassigned = await addEmployee("752", "EXT-UNASSIGNED", "Funcionário sem posição", null);
    const employeePayrollA = await addEmployee(
      "752",
      "EXT-PAYROLL-A",
      "Funcionário ainda sem alocação",
      null,
      "GERAL / BRÁFER",
    );
    const employeePayrollB = await addEmployee(
      "752",
      "EXT-PAYROLL-B",
      "Funcionário de outro cliente pela folha",
      null,
      "Cliente B",
    );
    const employeePayrollExpedition = await addEmployee(
      "752",
      "EXT-PAYROLL-EXPEDITION",
      "Funcionário da expedição pela folha",
      null,
      "BRAFER EXPEDIÇÃO",
    );
    const employeePayrollFactory = await addEmployee(
      "752",
      "EXT-PAYROLL-FACTORY",
      "Funcionário da fábrica pela folha",
      null,
      "Brafer Fábrica",
    );
    const employeePayrollEmbedded = await addEmployee(
      "752",
      "EXT-PAYROLL-EMBEDDED",
      "Funcionário com o cliente no meio do texto",
      null,
      "OUTRO BRAFER",
    );
    await db.query(
      `insert into public.orders (code, type, customer_name)
       values ('EXTERNAL-ACCESS-TEST', 'OF', 'Interno')`,
    );
    const { rows: vacancyA } = await db.query<{ id: string }>(
      `insert into public.recruitment_vacancies (
         title, department, allocation_client_id
       ) values ('Vaga Brafer', 'Solda', $1)
       returning id`,
      [clientA],
    );
    const { rows: vacancyB } = await db.query<{ id: string }>(
      `insert into public.recruitment_vacancies (
         title, department, allocation_client_id
       ) values ('Vaga Cliente B', 'Montagem', $1)
       returning id`,
      [clientB],
    );
    const { rows: candidateA } = await db.query<{ id: string }>(
      `insert into public.recruitment_candidates (vacancy_id, name, email)
       values ($1, 'Candidata Brafer', 'brafer@example.test')
       returning id`,
      [vacancyA[0].id],
    );
    const { rows: candidateB } = await db.query<{ id: string }>(
      `insert into public.recruitment_candidates (vacancy_id, name, email)
       values ($1, 'Candidato Cliente B', 'client-b@example.test')
       returning id`,
      [vacancyB[0].id],
    );
    const { rows: functionA } = await db.query<{ id: string }>(
      `insert into public.recruitment_functions (client_id, name)
       values ($1, 'Soldador') returning id`,
      [clientA],
    );
    const { rows: functionB } = await db.query<{ id: string }>(
      `insert into public.recruitment_functions (client_id, name)
       values ($1, 'Montador') returning id`,
      [clientB],
    );
    const { rows: approvedRoleA } = await db.query<{ id: string }>(
      `insert into public.recruitment_approved_roles (function_id, client_id, name, level)
       values ($1, $2, 'Soldador', 'Nível inicial') returning id`,
      [functionA[0].id, clientA],
    );
    const { rows: approvedRoleB } = await db.query<{ id: string }>(
      `insert into public.recruitment_approved_roles (function_id, client_id, name, level)
       values ($1, $2, 'Montador', 'Nível inicial') returning id`,
      [functionB[0].id, clientB],
    );

    // Mesmo uma role legada privilegiada não pode ampliar o escopo externo.
    const externalId = await createUser(db, "external-access@test.local", "ADMIN");
    const externalRecruitmentId = await createUser(db, "external-recruitment@test.local", "OPERADOR_F1");
    await createUser(db, "internal-peer@test.local", "OPERADOR_F1");
    await db.query(`update public.profiles set account_type = 'EXTERNAL' where id in ($1, $2)`, [
      externalId,
      externalRecruitmentId,
    ]);
    await db.query(
      `insert into public.profile_client_access (profile_id, client_node_id)
       values ($1, $2), ($3, $2)`,
      [externalId, clientA, externalRecruitmentId],
    );
    await db.query(
      `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
         values
          ($1, 'rh.allocations.view', true),
          ($1, 'rh.allocations.create_location', true),
          ($1, 'rh.allocations.create_work_center', true),
          ($1, 'rh.allocations.manage_exceptions', true),
          ($1, 'rh.allocations.assign', true),
          ($1, 'rh.costs.view', true),
          ($2, 'rh.allocations.view', true),
         ($2, 'rh.allocations.create_location', true),
         ($2, 'rh.recruitment.view', true)`,
      [externalId, externalRecruitmentId],
    );

    await asUser(db, "authenticated", externalId);
    const { rows: adminState } = await db.query<{ exists: boolean }>(
      `select public.current_system_has_admin() as exists`,
    );
    expect(adminState[0].exists).toBe(false);
    await expect(
      db.query(`select public.claim_first_admin()`),
    ).rejects.toThrow(/externos não podem reivindicar/i);

    const { rows: permissionChecks } = await db.query<{
      create_location: boolean;
      create_work_center: boolean;
      manage_exceptions: boolean;
      assign: boolean;
      view_allocations: boolean;
      access_client: boolean;
      external: boolean;
    }>(
      `select
         public.current_profile_has_permission('rh.allocations.create_location') as create_location,
         public.current_profile_has_permission('rh.allocations.create_work_center') as create_work_center,
         public.current_profile_has_permission('rh.allocations.manage_exceptions') as manage_exceptions,
         public.current_profile_has_permission('rh.allocations.assign') as assign,
         public.current_profile_has_permission('rh.allocations.view') as view_allocations,
         public.current_profile_can_access_node($1::uuid) as access_client,
         public.current_profile_is_external() as external`,
      [clientA],
    );
    expect(permissionChecks[0]).toEqual({
      create_location: true,
      create_work_center: true,
      manage_exceptions: false,
      assign: false,
      view_allocations: true,
      access_client: true,
      external: true,
    });
    const { rows: policyChecks } = await db.query(
      `select
         public.current_profile_has_permission(
           case 'LOCATION'
             when 'CLIENT' then 'rh.allocations.create_client'
             when 'LOCATION' then 'rh.allocations.create_location'
             when 'SHIFT' then 'rh.allocations.create_shift'
             when 'AREA' then 'rh.allocations.create_area'
             when 'POSITION' then 'rh.allocations.create_position'
             else 'rh.allocations.create_client'
           end
         ) as permitted,
         ('LOCATION' = 'CLIENT'
           or public.current_profile_can_access_node($1::uuid)
           or not public.current_profile_is_external()) as scoped_parent,
         ('LOCATION' <> 'CLIENT'
           or not public.current_profile_is_external()) as not_new_client`,
      [clientA],
    );
    expect(policyChecks[0]).toEqual({
      permitted: true,
      scoped_parent: true,
      not_new_client: true,
    });
    const { rows: visibleEmployees } = await db.query<{ id: string }>(
      `select id from public.employees order by registration`,
    );
    const visibleEmployeeIds = visibleEmployees.map((row) => row.id);
    expect(visibleEmployeeIds).toEqual(
      expect.arrayContaining([
        employeeA,
        employeePayrollA,
        employeePayrollExpedition,
        employeePayrollFactory,
        employeePayrollEmbedded,
      ]),
    );
    expect(visibleEmployeeIds).not.toContain(employeeB);
    expect(visibleEmployeeIds).not.toContain(employeeUnassigned);
    expect(visibleEmployeeIds).not.toContain(employeePayrollB);

    const { rows: hiddenOrders } = await db.query<{ count: number }>(
      `select count(*)::int as count from public.orders where code = 'EXTERNAL-ACCESS-TEST'`,
    );
    expect(hiddenOrders[0].count).toBe(0);
    const { rows: visibleProfiles } = await db.query<{ id: string }>(
      `select id from public.profiles`,
    );
    expect(visibleProfiles.map((row) => row.id)).toEqual([externalId]);

    await asUser(db, "authenticated", externalRecruitmentId);
    const { rows: visibleVacancies } = await db.query<{ id: string }>(
      `select id from public.recruitment_vacancies`,
    );
    expect(visibleVacancies.map((row) => row.id)).toEqual([vacancyA[0].id]);
    const { rows: visibleCandidates } = await db.query<{ id: string }>(
      `select id from public.recruitment_candidates`,
    );
    expect(visibleCandidates.map((row) => row.id)).toEqual([candidateA[0].id]);
    const { rows: visibleApprovedRoles } = await db.query<{ id: string }>(
      `select id from public.recruitment_approved_roles`,
    );
    expect(visibleApprovedRoles.map((row) => row.id)).toEqual([approvedRoleA[0].id]);
    const { rows: visibleFunctions } = await db.query<{ id: string }>(
      `select id from public.recruitment_functions`,
    );
    expect(visibleFunctions.map((row) => row.id)).toEqual([functionA[0].id]);
    const { rows: linkedRecruitmentClients } = await db.query<{ id: string; name: string; active: boolean }>(
      `select * from public.current_profile_recruitment_clients()`,
    );
    expect(linkedRecruitmentClients).toEqual([
      { id: clientA, name: "Brafer - Araucária", active: true },
    ]);
    await expect(
      db.query(
        `insert into public.recruitment_candidates (vacancy_id, name)
         values ($1, 'Tentativa externa')`,
        [vacancyA[0].id],
      ),
    ).rejects.toThrow(/row-level security/i);
    await expect(
      db.query(
        `insert into public.recruitment_approved_roles (client_id, name)
         values ($1, 'Cargo criado externamente')`,
        [clientA],
      ),
    ).rejects.toThrow();
    expect(candidateB[0].id).not.toBe(candidateA[0].id);
    expect(approvedRoleB[0].id).not.toBe(approvedRoleA[0].id);

    const { rows: visibleNodes } = await db.query<{ id: string }>(
      `select id from public.employee_allocation_nodes`,
    );
    expect(visibleNodes.map((row) => row.id)).toEqual(
      expect.arrayContaining([clientA, locationA, shiftA, areaA, positionA]),
    );
    expect(visibleNodes.map((row) => row.id)).not.toContain(clientB);
    expect(visibleNodes.map((row) => row.id)).not.toContain(locationB);

    const created = await db.query(
      `insert into public.employee_allocation_nodes (
         company_code, company_name, parent_id, node_type, name
       ) values ('CLIENTES', 'Clientes', $1, 'LOCATION', 'Local criado pelo cliente')`,
      [clientA],
    );
    expect(created.affectedRows).toBe(1);

    await expect(
      db.query(
        `insert into public.employee_allocation_nodes (
           company_code, company_name, parent_id, node_type, name
         ) values ('CLIENTES', 'Clientes', $1, 'LOCATION', 'Acesso cruzado')`,
        [clientB],
      ),
    ).rejects.toThrow(/row-level security|item superior não existe/i);

    const updateResult = await db.query(
      `update public.employee_allocation_nodes set name = 'Tentativa de edição' where id = $1`,
      [locationA],
    );
    expect(updateResult.affectedRows).toBe(0);

    await expect(
      db.query(
        `select public.assign_employee_allocation($1::uuid, $2::uuid)`,
        [employeeA, positionA],
      ),
    ).rejects.toThrow(/externos não podem alterar/i);

    // A nova estrutura também respeita o escopo do cliente do usuário externo.
    await asUser(db, "authenticated", externalId);
    const { rows: externalArea } = await db.query<{ id: string; client_id: string }>(
      `insert into public.workforce_allocation_nodes (node_type, location_id, name)
       values ('AREA', $1, 'Área externa') returning id, client_id`,
      [locationA],
    );
    expect(externalArea[0]?.client_id).toBe(clientA);
    const { rows: externalShift } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_nodes (node_type, parent_id, name)
       values ('SHIFT', $1, 'Turno externo') returning id`,
      [externalArea[0].id],
    );
    const createdCenter = await db.query(
      `insert into public.workforce_allocation_nodes (node_type, parent_id, name)
       values ('WORK_CENTER', $1, 'Centro externo')`,
      [externalShift[0].id],
    );
    expect(createdCenter.affectedRows).toBe(1);
    await expect(
      db.query(
        `insert into public.workforce_allocation_nodes (node_type, location_id, name)
         values ('AREA', $1, 'Área fora do escopo')`,
        [locationB],
      ),
    ).rejects.toThrow(/row-level security/i);
    await expect(
      db.query(
        `update public.workforce_allocation_nodes set name = 'Edição externa' where id = $1`,
        [externalArea[0].id],
      ),
    ).resolves.toMatchObject({ affectedRows: 0 });
    await expect(
      db.query(
        `insert into public.workforce_allocation_exceptions (employee_id)
         values ($1)`,
        [employeeUnassigned],
      ),
    ).rejects.toThrow(/row-level security/i);
    await asUser(db, "authenticated", externalRecruitmentId);
    await expect(
      db.query(
        `select public.import_employees('[{"company_code":"752","company_name":"SRS","registration":"X","name":"X"}]'::jsonb)`,
      ),
    ).rejects.toThrow(/permissão para importar/i);
  });

  it("limita usuários externos a funcionários e vagas das obras da Estrutura Atual", async () => {
    await asSuperUser(db);
    const { rows: works } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_works (name)
       values ('Current scope work A'), ('Current scope work B')
       returning id`,
    );
    const workA = works[0]!.id;
    const workB = works[1]!.id;
    const { rows: subworks } = await db.query<{ id: string; work_id: string }>(
      `insert into public.workforce_allocation_subworks (work_id, name)
       values ($1, 'Current scope subwork A'), ($2, 'Current scope subwork B')
       returning id, work_id`,
      [workA, workB],
    );
    const subworkA = subworks.find((row) => row.work_id === workA)!.id;
    const subworkB = subworks.find((row) => row.work_id === workB)!.id;
    const { rows: roles } = await db.query<{ id: string; work_id: string }>(
      `insert into public.workforce_allocation_roles (work_id, name, level)
       values ($1, 'Current scope role A', 'I'), ($2, 'Current scope role B', 'I')
       returning id, work_id`,
      [workA, workB],
    );
    const roleA = roles.find((row) => row.work_id === workA)!.id;
    const roleB = roles.find((row) => row.work_id === workB)!.id;
    const { rows: areas } = await db.query<{ id: string; work_id: string }>(
      `insert into public.workforce_allocation_nodes (node_type, work_id, subwork_id, name)
       values ('AREA', $1, $2, 'Area A'), ('AREA', $3, $4, 'Area B')
       returning id, work_id`,
      [workA, subworkA, workB, subworkB],
    );
    const areaA = areas.find((row) => row.work_id === workA)!.id;
    const areaB = areas.find((row) => row.work_id === workB)!.id;
    const { rows: shifts } = await db.query<{ id: string; work_id: string }>(
      `insert into public.workforce_allocation_nodes (node_type, parent_id, work_id, subwork_id, name)
       values ('SHIFT', $1, $2, $3, 'Shift A'), ('SHIFT', $4, $5, $6, 'Shift B')
       returning id, work_id`,
      [areaA, workA, subworkA, areaB, workB, subworkB],
    );
    const shiftA = shifts.find((row) => row.work_id === workA)!.id;
    const shiftB = shifts.find((row) => row.work_id === workB)!.id;
    const { rows: centers } = await db.query<{ id: string; work_id: string }>(
      `insert into public.workforce_allocation_nodes (node_type, parent_id, work_id, subwork_id, name)
       values ('WORK_CENTER', $1, $2, $3, 'Center A'), ('WORK_CENTER', $4, $5, $6, 'Center B')
       returning id, work_id`,
      [shiftA, workA, subworkA, shiftB, workB, subworkB],
    );
    const centerA = centers.find((row) => row.work_id === workA)!.id;
    const centerB = centers.find((row) => row.work_id === workB)!.id;
    const { rows: positions } = await db.query<{ id: string; work_id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, parent_id, work_id, subwork_id, workforce_role_id, name)
       values
         ('POSITION', $1, $2, $3, $4, 'Position A'),
         ('POSITION', $5, $6, $7, $8, 'Position B')
       returning id, work_id`,
      [centerA, workA, subworkA, roleA, centerB, workB, subworkB, roleB],
    );
    const positionA = positions.find((row) => row.work_id === workA)!.id;
    const positionB = positions.find((row) => row.work_id === workB)!.id;

    const insertEmployee = async (registration: string, name: string, registeredClient: string | null = null) => {
      const { rows } = await db.query<{ id: string }>(
        `insert into public.employees (
           company_code, company_name, registration, name, registered_client
         ) values ('752', 'SRS 752', $1, $2, $3) returning id`,
        [registration, name, registeredClient],
      );
      return rows[0]!.id;
    };
    const employeeA = await insertEmployee("CURRENT-A", "Funcionário A", "BRAFER");
    const employeeB = await insertEmployee("CURRENT-B", "Funcionário B", "BRAFER");
    const unassigned = await insertEmployee("CURRENT-UNASSIGNED", "Funcionário sem posição", "BRAFER");
    await db.query(
      `insert into public.workforce_allocation_links (employee_id, position_id)
       values ($1, $2), ($3, $4)`,
      [employeeA, positionA, employeeB, positionB],
    );
    const { rows: vacancyA } = await db.query<{ id: string }>(
      `insert into public.recruitment_vacancies (
         title, customer, department, location, workforce_work_id,
         workforce_subwork_id, workforce_role_id
       ) values ('Cargo A', 'Current scope work A', 'Cargo A', 'Current scope subwork A', $1, $2, $3)
       returning id`,
      [workA, subworkA, roleA],
    );
    const { rows: vacancyB } = await db.query<{ id: string }>(
      `insert into public.recruitment_vacancies (
         title, customer, department, location, workforce_work_id,
         workforce_subwork_id, workforce_role_id
       ) values ('Cargo B', 'Current scope work B', 'Cargo B', 'Current scope subwork B', $1, $2, $3)
       returning id`,
      [workB, subworkB, roleB],
    );
    const { rows: candidateA } = await db.query<{ id: string }>(
      `insert into public.recruitment_candidates (vacancy_id, name)
       values ($1, 'Candidato A') returning id`,
      [vacancyA[0]!.id],
    );
    await db.query(
      `insert into public.recruitment_candidates (vacancy_id, name)
       values ($1, 'Candidato B')`,
      [vacancyB[0]!.id],
    );

    const externalId = await createUser(db, "current-work-external@test.local", "ADMIN");
    await db.query(`update public.profiles set account_type = 'EXTERNAL' where id = $1`, [externalId]);
    await db.query(
      `insert into public.profile_workforce_allocation_work_access (profile_id, work_id)
       values ($1, $2)`,
      [externalId, workA],
    );
    await db.query(
      `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
       values
         ($1, 'rh.employees.view', true),
         ($1, 'rh.allocations.view', true),
         ($1, 'rh.recruitment.view', true),
         ($1, 'rh.allocations.create_area', true)`,
      [externalId],
    );

    await asUser(db, "authenticated", externalId);
    const { rows: visibleEmployees } = await db.query<{ id: string }>(
      `select id from public.employees order by id`,
    );
    expect(visibleEmployees.map((row) => row.id)).toEqual([employeeA]);
    expect(visibleEmployees.map((row) => row.id)).not.toContain(employeeB);
    expect(visibleEmployees.map((row) => row.id)).not.toContain(unassigned);

    const { rows: visibleVacancies } = await db.query<{ id: string }>(
      `select id from public.recruitment_vacancies`,
    );
    expect(visibleVacancies.map((row) => row.id)).toEqual([vacancyA[0]!.id]);
    const { rows: visibleCandidates } = await db.query<{ id: string }>(
      `select id from public.recruitment_candidates`,
    );
    expect(visibleCandidates.map((row) => row.id)).toEqual([candidateA[0]!.id]);
    await expect(
      db.query(
        `insert into public.recruitment_candidates (vacancy_id, name)
         values ($1, 'Tentativa externa')`,
        [vacancyA[0]!.id],
      ),
    ).rejects.toThrow(/row-level security/i);
    await expect(
      db.query(
        `insert into public.workforce_allocation_nodes (node_type, work_id, subwork_id, name)
         values ('AREA', $1, $2, 'Área fora do escopo')`,
        [workB, subworkB],
      ),
    ).rejects.toThrow(/row-level security/i);
  });

  it("aplica o escopo de empresa configurado para usuários internos", async () => {
    await asSuperUser(db);
    const employee750 = await addEmployee("750", "SCOPE-750", "Funcionário 750", null);
    await addEmployee("752", "SCOPE-752", "Funcionário 752", null);
    const { rows: billingRows } = await db.query<{ billing_model: string }>(
      `select billing_model from public.employees where id = $1`,
      [employee750],
    );
    expect(billingRows[0]?.billing_model).toBe("HORA");
    await expect(
      db.query(
        `insert into public.employees (
           company_code, company_name, registration, name, billing_model
         ) values ('750', 'SRS 750', 'INVALID-BILLING', 'Funcionário inválido', 'DIARIA')`,
      ),
    ).rejects.toThrow(/employees_billing_model_valid/i);

    const internalId = await createUser(db, "internal-scope@test.local", "OPERADOR_F1");
    await db.query(
      `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
       values ($1, 'rh.employees.view', true)`,
      [internalId],
    );
    await db.query(
      `insert into public.profile_company_access (profile_id, company_code)
       values ($1, '750')`,
      [internalId],
    );

    await asUser(db, "authenticated", internalId);
    const { rows } = await db.query<{ id: string }>(
      `select id from public.employees where registration like 'SCOPE-%'`,
    );
    expect(rows.map((row) => row.id)).toEqual([employee750]);
  });

  it("respeita grants e denies personalizados também no RLS dos módulos internos", async () => {
    await asSuperUser(db);
    const canCreateId = await createUser(db, "custom-order-create@test.local", "VISUALIZADOR");
    const deniedCreateId = await createUser(db, "denied-order-create@test.local", "VISUALIZADOR");
    await db.query(
      `insert into public.user_permission_overrides (profile_id, permission_key, allowed)
       values ($1, 'orders.create', true)`,
      [canCreateId],
    );

    await asUser(db, "authenticated", canCreateId);
    const { rows: created } = await db.query<{ id: string }>(
      `insert into public.orders (code, type, customer_name)
       values ('CUSTOM-ORDER-GRANTED', 'OF', 'Grant') returning id`,
    );
    expect(created).toHaveLength(1);

    await asUser(db, "authenticated", deniedCreateId);
    await expect(
      db.query(
        `insert into public.orders (code, type, customer_name)
         values ('CUSTOM-ORDER-DENIED', 'OF', 'Denied')`,
      ),
    ).rejects.toThrow(/row-level security/i);
  });

  it("avalia permissões RLS constantes uma vez por consulta (InitPlan)", async () => {
    await asSuperUser(db);
    const adminId = await createUser(db, "initplan-check@test.local", "ADMIN");
    const { rows: permissionPolicy } = await db.query<{ qual: string }>(
      `select qual from pg_policies
        where schemaname = 'public'
          and tablename = 'orders'
          and policyname = 'permission_gate_select'`,
    );
    const { rows: internalPolicy } = await db.query<{ qual: string }>(
      `select qual from pg_policies
        where schemaname = 'public'
          and tablename = 'orders'
          and policyname = 'internal_account_required'`,
    );

    expect(permissionPolicy[0]?.qual).toContain("SELECT current_profile_has_permission");
    expect(internalPolicy[0]?.qual).toContain("SELECT current_profile_is_internal");

    await asUser(db, "authenticated", adminId);
    const { rows: plan } = await db.query<{ "QUERY PLAN": string }>(
      `explain (verbose) select id from public.orders`,
    );
    expect(plan.some((row) => row["QUERY PLAN"].includes("InitPlan"))).toBe(true);
  });

  it("isola usuários externos por Obras da nova estrutura sem usar o escopo legado", async () => {
    await asSuperUser(db);
    const { rows: works } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_works (name)
       values ('Obra externa nova A'), ('Obra externa nova B')
       returning id`,
    );
    const workA = works[0]?.id as string;
    const workB = works[1]?.id as string;
    const { rows: subworks } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_subworks (work_id, name)
       values ($1, 'Sub-obra externa A'), ($2, 'Sub-obra externa B')
       returning id`,
      [workA, workB],
    );
    const userId = await createUser(db, "new-work-scope@test.local", "OPERADOR_F1");
    await db.query(`update public.profiles set account_type = 'EXTERNAL' where id = $1`, [userId]);
    await db.query(
      `insert into public.profile_workforce_allocation_work_access (profile_id, work_id)
       values ($1, $2)`,
      [userId, workA],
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
      [userId],
    );

    await asUser(db, "authenticated", userId);
    const { rows: visibleWorks } = await db.query<{ id: string }>(
      `select id from public.workforce_allocation_works`,
    );
    expect(visibleWorks.map((work) => work.id)).toEqual([workA]);
    const { rows: visibleSubworks } = await db.query<{ id: string }>(
      `select id from public.workforce_allocation_subworks`,
    );
    expect(visibleSubworks.map((subwork) => subwork.id)).toEqual([subworks[0]?.id]);

    const { rows: areaRows } = await db.query<{ id: string }>(
      `insert into public.workforce_allocation_nodes
         (node_type, work_id, subwork_id, name)
       values ('AREA', $1, $2, 'Área externa escopada')
       returning id`,
      [workA, subworks[0]?.id],
    );
    expect(areaRows).toHaveLength(1);
    await expect(
      db.query(
        `insert into public.workforce_allocation_nodes
           (node_type, work_id, subwork_id, name)
         values ('AREA', $1, $2, 'Área externa fora do escopo')`,
        [workB, subworks[1]?.id],
      ),
    ).rejects.toThrow(/row-level security/i);
  });

  it("agrega expedição confirmada no banco e bloqueia a RPC para externos", async () => {
    await asSuperUser(db);
    const { rows: orderRows } = await db.query<{ id: string }>(
      `insert into public.orders (code, type) values ('SHIP-RPC-TEST', 'OF') returning id`,
    );
    const { rows: itemRows } = await db.query<{ id: string }>(
      `insert into public.order_items (order_id, description, quantity)
       values ($1, 'Item teste de expedição', 2) returning id`,
      [orderRows[0].id],
    );
    const { rows: receiptRows } = await db.query<{ id: string }>(
      `insert into public.romaneios (order_id, status)
       values ($1, 'CONFIRMADO') returning id`,
      [orderRows[0].id],
    );
    await db.query(
      `insert into public.romaneio_items (romaneio_id, order_item_id, quantity)
       values ($1, $2, 1)`,
      [receiptRows[0].id, itemRows[0].id],
    );

    const internalId = await createUser(db, "shipment-reader@test.local", "OPERADOR_F1");
    await asUser(db, "authenticated", internalId);
    const { rows: totals } = await db.query<{ order_item_id: string; quantity: number | string }>(
      `select * from public.get_confirmed_quantity_by_item_ids(array[$1::uuid])`,
      [itemRows[0].id],
    );
    expect(totals).toHaveLength(1);
    expect(totals[0]?.order_item_id).toBe(itemRows[0].id);
    expect(Number(totals[0]?.quantity)).toBe(1);

    await asSuperUser(db);
    const externalId = await createUser(db, "shipment-external@test.local", "OPERADOR_F1");
    await db.query(
      `update public.profiles set account_type = 'EXTERNAL' where id = $1`,
      [externalId],
    );
    await asUser(db, "authenticated", externalId);
    await expect(
      db.query(
        `select * from public.get_confirmed_quantity_by_item_ids(array[$1::uuid])`,
        [itemRows[0].id],
      ),
    ).rejects.toThrow(/externos não podem consultar dados de expedição/i);
  });
});
