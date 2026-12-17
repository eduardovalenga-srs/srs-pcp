import type { SupabaseServer } from "@/lib/supabase/types";
import type {
  RecruitmentCandidateRow,
  RecruitmentVacancyRow,
} from "@/lib/types/database";
import {
  isWorkforceNodePathActive,
  type RecruitmentFormOptions,
  type RecruitmentVacancyDetails,
  type VacancyListItem,
} from "@/lib/types/recruitment";
import {
  getActiveWorkforceAllocationAssignments,
  getWorkforceAllocationNodes,
  getWorkforceAllocationRoles,
  getWorkforceAllocationSubworks,
  getWorkforceAllocationWorks,
} from "@/lib/repositories/workforce-allocation.repository";
import type {
  CreateRecruitmentCandidateOutput,
  SaveRecruitmentVacancyOutput,
  SaveRecruitmentCandidateScheduleOutput,
} from "@/lib/validators/recruitment.schema";
import { assertOk } from "@/lib/utils/supabase-result";

const VACANCY_COLUMNS =
  "id, title, customer, request_reason, replacement_employee_id, workforce_work_id, workforce_subwork_id, workforce_role_id, workforce_position_id, selected_candidate_id, department, location, employment_type, quantity, description, requirements, salary_range, requester, recruiter, priority, status, opening_date, target_date, closed_reason, created_at, updated_at, created_by, updated_by";
const CANDIDATE_COLUMNS =
  "id, vacancy_id, name, email, phone, source, stage, notes, triage_scheduled_at, interview_scheduled_at, interviewer_name, aso_scheduled_at, integration_scheduled_at, hired_at, created_at, updated_at, created_by, updated_by";

function sameInstant(left: string | null, right: string | null): boolean {
  if (!left || !right) return left === right;
  return new Date(left).getTime() === new Date(right).getTime();
}

export async function getRecruitmentVacancies(client: SupabaseServer): Promise<VacancyListItem[]> {
  const [{ data: vacancies, error: vacancyError }, { data: candidates, error: candidateError }] =
    await Promise.all([
      client.from("recruitment_vacancies").select(VACANCY_COLUMNS).order("opening_date", { ascending: false }),
      client.from("recruitment_candidates").select("id, vacancy_id, name, hired_at").range(0, 9999),
    ]);

  assertOk(vacancyError, "Não foi possível carregar as vagas");
  assertOk(candidateError, "Não foi possível carregar os candidatos");

  const counts = new Map<string, number>();
  const candidatesById = new Map<string, { name: string; hired_at: string | null }>();
  for (const candidate of candidates ?? []) {
    counts.set(candidate.vacancy_id, (counts.get(candidate.vacancy_id) ?? 0) + 1);
    candidatesById.set(candidate.id, { name: candidate.name, hired_at: candidate.hired_at });
  }

  return ((vacancies ?? []) as unknown as RecruitmentVacancyRow[]).map((vacancy) => ({
    ...vacancy,
    candidate_count: counts.get(vacancy.id) ?? 0,
    selected_candidate_name: candidatesById.get(vacancy.selected_candidate_id ?? "")?.name ?? null,
    selected_candidate_hired_at: candidatesById.get(vacancy.selected_candidate_id ?? "")?.hired_at ?? null,
  }));
}

export async function getRecruitmentFormOptions(
  client: SupabaseServer,
): Promise<RecruitmentFormOptions> {
  const [works, subworks, nodes, roles, employeeResult, assignments] = await Promise.all([
    getWorkforceAllocationWorks(client),
    getWorkforceAllocationSubworks(client),
    getWorkforceAllocationNodes(client),
    getWorkforceAllocationRoles(client),
    client
      .from("employees")
      .select("id, name, status")
      .eq("status", "ATIVO")
      .order("name", { ascending: true }),
    getActiveWorkforceAllocationAssignments(client),
  ]);
  assertOk(employeeResult.error, "Não foi possível carregar os funcionários alocados");
  const activeEmployeeById = new Map(
    (employeeResult.data ?? []).map((employee) => [employee.id, employee]),
  );
  const employees = assignments.flatMap((assignment) => {
    const employee = activeEmployeeById.get(assignment.employeeId);
    return employee
      ? [{ id: employee.id, name: employee.name, workId: assignment.workId }]
      : [];
  });
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const positions = nodes.filter(
    (node) => node.node_type === "POSITION" && isWorkforceNodePathActive(node, nodeById),
  );
  const activeWorkIds = new Set(works.filter((work) => work.active).map((work) => work.id));
  const activeSubworkIds = new Set(
    subworks.filter((subwork) => subwork.active && activeWorkIds.has(subwork.work_id)).map((subwork) => subwork.id),
  );
  return {
    works: works.filter((work) => work.active),
    subworks: subworks.filter((subwork) => activeSubworkIds.has(subwork.id)),
    positions: positions.flatMap((position) =>
      position.work_id && position.subwork_id &&
      activeWorkIds.has(position.work_id) && activeSubworkIds.has(position.subwork_id)
        ? [{
            id: position.id,
            name: position.name,
            work_id: position.work_id,
            subwork_id: position.subwork_id,
            parent_id: position.parent_id,
            workforce_role_id: position.workforce_role_id,
          }]
        : [],
    ),
    roles: roles
      .filter(
        (role) =>
          role.active &&
          activeWorkIds.has(role.work_id) &&
          (!role.subwork_id || activeSubworkIds.has(role.subwork_id)),
      )
      .map(({ id, work_id, subwork_id, name, level, active }) => ({
        id,
        work_id,
        subwork_id,
        name,
        level,
        active,
      })),
    employees,
  };
}

export async function getRecruitmentVacancy(
  client: SupabaseServer,
  id: string,
): Promise<RecruitmentVacancyDetails | null> {
  const { data, error } = await client
    .from("recruitment_vacancies")
    .select(VACANCY_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  assertOk(error, "Não foi possível carregar a vaga");
  const vacancy = data as unknown as RecruitmentVacancyRow | null;
  if (!vacancy) return null;
  if (!vacancy.replacement_employee_id) return { ...vacancy, replacement_employee_name: null };

  const { data: employee, error: employeeError } = await client
    .from("employees")
    .select("name")
    .eq("id", vacancy.replacement_employee_id)
    .maybeSingle();
  assertOk(employeeError, "Não foi possível carregar o funcionário substituído");
  return { ...vacancy, replacement_employee_name: employee?.name ?? null };
}

export async function getRecruitmentCandidates(
  client: SupabaseServer,
  vacancyId: string,
): Promise<RecruitmentCandidateRow[]> {
  const { data, error } = await client
    .from("recruitment_candidates")
    .select(CANDIDATE_COLUMNS)
    .eq("vacancy_id", vacancyId)
    .order("created_at", { ascending: false });
  assertOk(error, "Não foi possível carregar os candidatos");
  return (data ?? []) as unknown as RecruitmentCandidateRow[];
}

export async function saveRecruitmentVacancy(
  client: SupabaseServer,
  input: SaveRecruitmentVacancyOutput,
  userId: string,
): Promise<RecruitmentVacancyRow> {
  const [works, subworks, nodes, roles] = await Promise.all([
    getWorkforceAllocationWorks(client),
    getWorkforceAllocationSubworks(client),
    getWorkforceAllocationNodes(client),
    getWorkforceAllocationRoles(client),
  ]);
  let existingVacancy: Pick<RecruitmentVacancyRow, "workforce_role_id" | "workforce_position_id"> | null = null;
  if (input.id) {
    const { data, error } = await client
      .from("recruitment_vacancies")
      .select("workforce_role_id, workforce_position_id")
      .eq("id", input.id)
      .maybeSingle();
    assertOk(error, "Não foi possível validar a vaga");
    existingVacancy = data;
    if (!existingVacancy) throw new Error("A vaga não foi encontrada.");
  }

  const work = works.find((row) => row.id === input.workforceWorkId && row.active);
  const subwork = subworks.find(
    (row) =>
      row.id === input.workforceSubworkId &&
      row.work_id === input.workforceWorkId &&
      row.active,
  );
  if (!work || !subwork) {
    throw new Error("Selecione uma obra e sub-obra ativas da Estrutura Atual.");
  }

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const position = input.workforcePositionId
    ? nodeById.get(input.workforcePositionId)
    : undefined;
  if (input.workforcePositionId) {
    if (
      !position ||
      position.node_type !== "POSITION" ||
      position.work_id !== work.id ||
      position.subwork_id !== subwork.id ||
      !isWorkforceNodePathActive(position, nodeById)
    ) {
      throw new Error("A posição não pertence à sub-obra selecionada ou está inativa.");
    }
  }

  const roleId = position?.workforce_role_id ?? input.workforceRoleId;
  const role = roleId ? roles.find((row) => row.id === roleId) : undefined;
  if (
    !role ||
    role.work_id !== work.id ||
    (role.subwork_id !== null && role.subwork_id !== subwork.id) ||
    (!role.active && existingVacancy?.workforce_role_id !== role.id)
  ) {
    throw new Error("Selecione um cargo ativo compatível com a obra e sub-obra.");
  }
  if (input.workforceRoleId && position?.workforce_role_id !== input.workforceRoleId) {
    throw new Error("O cargo escolhido não corresponde à posição.");
  }

  let areaName = "";
  let current = position;
  const visited = new Set<string>();
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    if (current.node_type === "AREA") areaName = current.name;
    current = current.parent_id ? nodeById.get(current.parent_id) : undefined;
  }
  const title = position?.name ?? `${role.name} — ${role.level}`;
  const department = areaName || role.name;
  const location = subwork.name;

  if (input.requestReason === "SUBSTITUICAO") {
    if (!input.replacementEmployeeId) {
      throw new Error("Selecione o funcionário que será substituído.");
    }
    const [employeeResult, assignments] = await Promise.all([
      client
        .from("employees")
        .select("id, status, dismissal_date")
        .eq("id", input.replacementEmployeeId)
        .maybeSingle(),
      getActiveWorkforceAllocationAssignments(client),
    ]);
    assertOk(employeeResult.error, "Não foi possível validar o funcionário selecionado");
    const employeeAssignment = assignments.find(
      (assignment) => assignment.employeeId === input.replacementEmployeeId,
    );
    if (
      !employeeResult.data ||
      employeeResult.data.status !== "ATIVO" ||
      employeeResult.data.dismissal_date !== null ||
      employeeAssignment?.workId !== work.id
    ) {
      throw new Error("O funcionário substituído deve estar alocado na obra selecionada.");
    }
  }

  const values = {
    title,
    customer: work.name,
    request_reason: input.requestReason,
    replacement_employee_id: input.requestReason === "SUBSTITUICAO" ? input.replacementEmployeeId : null,
    workforce_work_id: work.id,
    workforce_subwork_id: subwork.id,
    workforce_role_id: role.id,
    workforce_position_id: position?.id ?? null,
    department,
    location,
    employment_type: input.employmentType,
    quantity: 1,
    description: input.description || null,
    requirements: input.requirements || null,
    salary_range: input.salaryRange || null,
    requester: input.requester || null,
    recruiter: input.recruiter || null,
    priority: input.priority,
    status: input.status,
    opening_date: input.openingDate,
    target_date: input.targetDate || null,
    closed_reason: input.closedReason || null,
    updated_by: userId,
  };
  const query = input.id
    ? client.from("recruitment_vacancies").update(values).eq("id", input.id)
    : client.from("recruitment_vacancies").insert({ ...values, created_by: userId });
  const { data, error } = await query.select(VACANCY_COLUMNS).single();
  assertOk(error, "Não foi possível salvar a vaga");
  return data as unknown as RecruitmentVacancyRow;
}

export async function updateRecruitmentVacancyStatus(
  client: SupabaseServer,
  id: string,
  status: RecruitmentVacancyRow["status"],
  selectedCandidateId: string | null,
  userId: string,
): Promise<void> {
  const { data: vacancy, error: vacancyError } = await client
    .from("recruitment_vacancies")
    .select("id, status, selected_candidate_id")
    .eq("id", id)
    .maybeSingle();
  assertOk(vacancyError, "Não foi possível carregar a vaga");
  if (!vacancy) throw new Error("A vaga não foi encontrada.");

  const requiresSelectedCandidate = ["AGENDAMENTO_ASO", "INTEGRACAO", "CONTRATADOS"].includes(status);
  if (requiresSelectedCandidate && !selectedCandidateId) {
    throw new Error("Selecione o candidato que seguirá nesta vaga.");
  }

  const selectedId = selectedCandidateId || null;
  const alreadyAtAsoOrLater = ["AGENDAMENTO_ASO", "INTEGRACAO", "CONTRATADOS"].includes(vacancy.status);
  if (
    alreadyAtAsoOrLater &&
    requiresSelectedCandidate &&
    vacancy.selected_candidate_id &&
    selectedId !== vacancy.selected_candidate_id
  ) {
    throw new Error("Para trocar o candidato, retorne a vaga para Entrevista primeiro.");
  }

  if (
    !requiresSelectedCandidate &&
    vacancy.selected_candidate_id &&
    !selectedId
  ) {
    const { error: resetStageError } = await client
      .from("recruitment_candidates")
      .update({ stage: "ENTREVISTA", updated_by: userId })
      .eq("id", vacancy.selected_candidate_id)
      .eq("vacancy_id", id)
      .in("stage", ["AGENDAMENTO_ASO", "INTEGRACAO", "CONTRATADO"]);
    assertOk(resetStageError, "Não foi possível retornar o candidato à etapa de entrevista");
  }

  if (selectedId) {
    const { data: candidate, error: candidateError } = await client
      .from("recruitment_candidates")
      .select("id, hired_at, stage")
      .eq("id", selectedId)
      .eq("vacancy_id", id)
      .maybeSingle();
    assertOk(candidateError, "Não foi possível validar o candidato selecionado");
    if (!candidate) throw new Error("O candidato selecionado não pertence a esta vaga.");
    if (candidate.stage === "REPROVADO") {
      throw new Error("Não é possível selecionar um candidato reprovado para avançar na vaga.");
    }

    if (status === "CONTRATADOS" && !candidate.hired_at) {
      throw new Error("Informe a data de contratação do candidato antes de concluir a vaga.");
    }

    const selectedStage: Partial<Record<RecruitmentVacancyRow["status"], RecruitmentCandidateRow["stage"]>> = {
      AGENDAMENTO_ASO: "AGENDAMENTO_ASO",
      INTEGRACAO: "INTEGRACAO",
      CONTRATADOS: "CONTRATADO",
    };
    const candidateStage = selectedStage[status];
    if (candidateStage) {
      const { error: stageError } = await client
        .from("recruitment_candidates")
        .update({ stage: candidateStage, updated_by: userId })
        .eq("id", selectedId)
        .eq("vacancy_id", id);
      assertOk(stageError, "Não foi possível atualizar a etapa do candidato selecionado");
    }
  }

  const { error } = await client
    .from("recruitment_vacancies")
    .update({
      status,
      selected_candidate_id: selectedId,
      updated_by: userId,
    })
    .eq("id", id)
    .select("id")
    .single();
  assertOk(error, "Não foi possível atualizar o status da vaga");
}

export async function createRecruitmentCandidate(
  client: SupabaseServer,
  input: CreateRecruitmentCandidateOutput,
  userId: string,
): Promise<RecruitmentCandidateRow> {
  const { data, error } = await client
    .from("recruitment_candidates")
    .insert({
      vacancy_id: input.vacancyId,
      name: input.name,
      stage: "TRIAGEM",
      email: input.email || null,
      phone: input.phone || null,
      source: input.source || null,
      notes: input.notes || null,
      created_by: userId,
      updated_by: userId,
    })
    .select(CANDIDATE_COLUMNS)
    .single();
  assertOk(error, "Não foi possível cadastrar o candidato");
  return data as unknown as RecruitmentCandidateRow;
}

export async function updateRecruitmentCandidateStage(
  client: SupabaseServer,
  id: string,
  vacancyId: string,
  stage: RecruitmentCandidateRow["stage"],
  userId: string,
): Promise<void> {
  const { data: candidate, error: candidateError } = await client
    .from("recruitment_candidates")
    .select("id")
    .eq("id", id)
    .eq("vacancy_id", vacancyId)
    .maybeSingle();
  assertOk(candidateError, "Não foi possível validar o candidato");
  if (!candidate) throw new Error("O candidato não pertence a esta vaga.");

  if (["AGENDAMENTO_ASO", "INTEGRACAO", "CONTRATADO"].includes(stage)) {
    throw new Error("Avance para ASO, integração ou contratação pelo status da vaga.");
  }

  const { error } = await client
    .from("recruitment_candidates")
    .update({ stage, updated_by: userId })
    .eq("id", id)
    .eq("vacancy_id", vacancyId)
    .select("id")
    .single();
  assertOk(error, "Não foi possível atualizar a etapa do candidato");
}

export async function saveRecruitmentCandidateSchedule(
  client: SupabaseServer,
  input: SaveRecruitmentCandidateScheduleOutput,
  userId: string,
): Promise<void> {
  const { data: candidate, error: candidateError } = await client
    .from("recruitment_candidates")
    .select("id, vacancy_id, triage_scheduled_at, interview_scheduled_at, interviewer_name, aso_scheduled_at, integration_scheduled_at, hired_at")
    .eq("id", input.id)
    .eq("vacancy_id", input.vacancyId)
    .maybeSingle();
  assertOk(candidateError, "Não foi possível carregar os agendamentos do candidato");
  if (!candidate) throw new Error("O candidato não pertence a esta vaga.");

  const { data: vacancy, error: vacancyError } = await client
    .from("recruitment_vacancies")
    .select("status, selected_candidate_id")
    .eq("id", input.vacancyId)
    .maybeSingle();
  assertOk(vacancyError, "Não foi possível validar a vaga");
  const isSelectedCandidate = vacancy?.selected_candidate_id === input.id;
  const completingLegacyHiredCandidate =
    vacancy?.status === "CONTRATADOS" && !vacancy.selected_candidate_id;
  const advancedScheduleChanged =
    !sameInstant(input.asoScheduledAt, candidate.aso_scheduled_at) ||
    !sameInstant(input.integrationScheduledAt, candidate.integration_scheduled_at) ||
    input.hiredAt !== candidate.hired_at;
  if (!isSelectedCandidate && !completingLegacyHiredCandidate && advancedScheduleChanged) {
    throw new Error("Agendamento de ASO, integração e contratação só pode ser alterado para o candidato selecionado.");
  }

  const { error } = await client
    .from("recruitment_candidates")
    .update({
      triage_scheduled_at: input.triageScheduledAt,
      interview_scheduled_at: input.interviewScheduledAt,
      interviewer_name: input.interviewScheduledAt ? input.interviewerName : null,
      aso_scheduled_at: input.asoScheduledAt,
      integration_scheduled_at: input.integrationScheduledAt,
      hired_at: input.hiredAt,
      updated_by: userId,
    })
    .eq("id", input.id)
    .eq("vacancy_id", input.vacancyId)
    .select("id")
    .single();
  assertOk(error, "Não foi possível salvar os agendamentos do candidato");
}
