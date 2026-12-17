"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ArrowLeft, Loader2, Save } from "lucide-react";
import { toast } from "sonner";

import { saveRecruitmentVacancyAction } from "@/lib/actions/recruitment.actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { RecruitmentVacancyRow } from "@/lib/types/database";
import {
  EMPLOYMENT_TYPES,
  RECRUITMENT_REQUEST_REASONS,
  type RecruitmentFormOptions,
} from "@/lib/types/recruitment";

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";
const fieldClass = "space-y-1.5";

export function RecruitmentVacancyForm({
  vacancy = null,
  options,
  prefillPositionId = null,
}: {
  vacancy?: RecruitmentVacancyRow | null;
  options: RecruitmentFormOptions;
  prefillPositionId?: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [openingDate] = useState(vacancy?.opening_date ?? new Date().toISOString().slice(0, 10));

  const prefillPosition = options.positions.find((position) => position.id === prefillPositionId);
  const [workId, setWorkId] = useState(vacancy?.workforce_work_id ?? prefillPosition?.work_id ?? "");
  const [subworkId, setSubworkId] = useState(
    vacancy?.workforce_subwork_id ?? prefillPosition?.subwork_id ?? "",
  );
  const initialSelection = vacancy?.workforce_position_id
    ? `position:${vacancy.workforce_position_id}`
    : vacancy?.workforce_role_id
      ? `role:${vacancy.workforce_role_id}`
      : prefillPosition?.workforce_role_id
        ? `role:${prefillPosition.workforce_role_id}`
        : prefillPosition
          ? `position:${prefillPosition.id}`
          : "";
  const [cargoSelection, setCargoSelection] = useState(initialSelection);
  const [requestReason, setRequestReason] = useState(vacancy?.request_reason ?? "NOVA_VAGA");
  const [replacementEmployeeId, setReplacementEmployeeId] = useState(
    vacancy?.replacement_employee_id ?? "",
  );

  const selectedWork = options.works.find((work) => work.id === workId);
  const selectedSubwork = options.subworks.find(
    (subwork) => subwork.id === subworkId && subwork.work_id === workId,
  );
  const availablePositions = options.positions.filter(
    (position) => position.work_id === workId && position.subwork_id === subworkId,
  );
  const availableRoles = options.roles.filter(
    (role) =>
      role.work_id === workId &&
      (role.subwork_id === null || role.subwork_id === subworkId) &&
      (role.active || `role:${role.id}` === cargoSelection),
  );
  const availableEmployees = options.employees.filter((employee) => employee.workId === workId);
  const selectedPositionId = cargoSelection.startsWith("position:")
    ? cargoSelection.slice("position:".length)
    : null;
  const selectedRoleId = cargoSelection.startsWith("role:")
    ? cargoSelection.slice("role:".length)
    : null;
  const replacing = requestReason === "SUBSTITUICAO";
  const needsCurrentLink = Boolean(vacancy && !vacancy.workforce_role_id && !vacancy.workforce_position_id);

  function submit(formData: FormData) {
    setError("");
    startTransition(async () => {
      const result = await saveRecruitmentVacancyAction({
        id: vacancy?.id ?? null,
        workforceWorkId: workId,
        workforceSubworkId: subworkId,
        workforceRoleId: selectedRoleId,
        workforcePositionId: selectedPositionId,
        requestReason: String(formData.get("requestReason") ?? "NOVA_VAGA") as
          | "NOVA_VAGA"
          | "SUBSTITUICAO"
          | "REFORCO",
        replacementEmployeeId: String(formData.get("replacementEmployeeId") ?? "") || null,
        employmentType: String(formData.get("employmentType") ?? "CLT"),
        description: String(formData.get("description") ?? "") || null,
        requirements: String(formData.get("requirements") ?? "") || null,
        salaryRange: String(formData.get("salaryRange") ?? "") || null,
        requester: String(formData.get("requester") ?? ""),
        recruiter: String(formData.get("recruiter") ?? "") || null,
        priority: String(formData.get("priority") ?? "NORMAL") as "BAIXA" | "NORMAL" | "ALTA",
        status: vacancy?.status ?? "VAGAS_ABERTAS",
        openingDate: String(formData.get("openingDate") ?? ""),
        targetDate: String(formData.get("targetDate") ?? "") || null,
        closedReason: vacancy?.closed_reason ?? null,
      });
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.push(vacancy ? `/rh/vagas/${vacancy.id}` : `/rh/vagas/${result.id}`);
      router.refresh();
    });
  }

  return (
    <form
      action={submit}
      className="space-y-5 rounded-lg border bg-card p-4 sm:p-6"
      aria-label={vacancy ? "Editar vaga" : "Abrir vaga"}
    >
      {needsCurrentLink ? (
        <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
          Selecione um cargo ou posição da Estrutura Atual para concluir o vínculo desta vaga.
        </p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className={`${fieldClass} sm:col-span-2 lg:col-span-3`}>
          <Label htmlFor="workforceWorkId">Obra *</Label>
          <select
            id="workforceWorkId"
            value={workId}
            onChange={(event) => {
              setWorkId(event.target.value);
              setSubworkId("");
              setCargoSelection("");
              setReplacementEmployeeId("");
            }}
            className={selectClass}
            required
            disabled={pending}
          >
            <option value="">Selecione a obra</option>
            {options.works.map((work) => (
              <option key={work.id} value={work.id}>{work.name}</option>
            ))}
          </select>
        </div>

        <div className={fieldClass}>
          <Label htmlFor="workforceSubworkId">Sub-obra *</Label>
          <select
            id="workforceSubworkId"
            value={subworkId}
            onChange={(event) => {
              setSubworkId(event.target.value);
              setCargoSelection("");
              setReplacementEmployeeId("");
            }}
            className={selectClass}
            required
            disabled={!selectedWork || pending}
          >
            <option value="">Selecione a sub-obra</option>
            {options.subworks
              .filter((subwork) => subwork.work_id === workId)
              .map((subwork) => (
                <option key={subwork.id} value={subwork.id}>{subwork.name}</option>
              ))}
          </select>
          {selectedWork && !options.subworks.some((subwork) => subwork.work_id === workId) ? (
            <p className="text-xs text-muted-foreground">Nenhuma sub-obra cadastrada para esta obra.</p>
          ) : null}
        </div>

        <div className={fieldClass}>
          <Label htmlFor="workforceRoleOrPosition">Cargo / posição *</Label>
          <select
            id="workforceRoleOrPosition"
            value={cargoSelection}
            onChange={(event) => setCargoSelection(event.target.value)}
            className={selectClass}
            required
            disabled={!selectedSubwork || pending}
          >
            <option value="">Selecione um cargo ou posição</option>
            {availableRoles.map((role) => (
              <option key={`role:${role.id}`} value={`role:${role.id}`}>
                {role.name} — {role.level}
              </option>
            ))}
            {availablePositions.map((position) => (
              <option key={`position:${position.id}`} value={`position:${position.id}`}>
                Posição: {position.name}
              </option>
            ))}
          </select>
          {selectedSubwork && availableRoles.length === 0 && availablePositions.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Cadastre cargos e posições nesta sub-obra antes de abrir a vaga.
            </p>
          ) : null}
        </div>

        <div className={fieldClass}>
          <Label htmlFor="requestReason">Motivo da solicitação *</Label>
          <select
            id="requestReason"
            name="requestReason"
            value={requestReason}
            onChange={(event) => {
              const nextReason = event.target.value as typeof requestReason;
              setRequestReason(nextReason);
              if (nextReason !== "SUBSTITUICAO") setReplacementEmployeeId("");
            }}
            className={selectClass}
            disabled={pending}
          >
            {RECRUITMENT_REQUEST_REASONS.map((reason) => (
              <option key={reason.value} value={reason.value}>{reason.label}</option>
            ))}
          </select>
        </div>
        <div className={fieldClass}>
          <Label htmlFor="requester">Solicitante / gestor *</Label>
          <Input id="requester" name="requester" defaultValue={vacancy?.requester ?? ""} maxLength={150} required disabled={pending} />
        </div>
        {replacing ? (
          <div className={fieldClass}>
            <Label htmlFor="replacementEmployeeId">Funcionário substituído *</Label>
            <select
              id="replacementEmployeeId"
              name="replacementEmployeeId"
              value={replacementEmployeeId}
              onChange={(event) => setReplacementEmployeeId(event.target.value)}
              className={selectClass}
              required
              disabled={!selectedWork || availableEmployees.length === 0 || pending}
            >
              <option value="">
                {!selectedWork
                  ? "Selecione primeiro a obra"
                  : availableEmployees.length
                    ? "Selecione um funcionário alocado nesta obra"
                    : "Nenhum funcionário alocado nesta obra"}
              </option>
              {availableEmployees.map((employee) => (
                <option key={employee.id} value={employee.id}>{employee.name}</option>
              ))}
            </select>
          </div>
        ) : null}
        <div className={fieldClass}>
          <Label htmlFor="employmentType">Tipo de contratação *</Label>
          <select id="employmentType" name="employmentType" defaultValue={vacancy?.employment_type ?? "CLT"} className={selectClass} disabled={pending}>
            {EMPLOYMENT_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
          </select>
        </div>
        <div className={fieldClass}>
          <Label htmlFor="priority">Prioridade</Label>
          <select id="priority" name="priority" defaultValue={vacancy?.priority ?? "NORMAL"} className={selectClass} disabled={pending}>
            <option value="BAIXA">Baixa</option>
            <option value="NORMAL">Normal</option>
            <option value="ALTA">Alta</option>
          </select>
        </div>
        <div className={fieldClass}>
          <Label htmlFor="openingDate">Data de abertura *</Label>
          <Input id="openingDate" name="openingDate" type="date" defaultValue={openingDate} required disabled={pending} />
        </div>
        <div className={fieldClass}>
          <Label htmlFor="targetDate">Previsão para fechamento</Label>
          <Input id="targetDate" name="targetDate" type="date" defaultValue={vacancy?.target_date ?? ""} disabled={pending} />
        </div>
        <div className={fieldClass}>
          <Label htmlFor="salaryRange">Faixa salarial</Label>
          <Input id="salaryRange" name="salaryRange" defaultValue={vacancy?.salary_range ?? ""} maxLength={120} placeholder="Ex.: a combinar" disabled={pending} />
        </div>
        <div className={fieldClass}>
          <Label htmlFor="recruiter">Recrutador(a) responsável</Label>
          <Input id="recruiter" name="recruiter" defaultValue={vacancy?.recruiter ?? ""} maxLength={150} disabled={pending} />
        </div>
        <div className={`${fieldClass} sm:col-span-2 lg:col-span-3`}>
          <Label htmlFor="description">Descrição da vaga</Label>
          <Textarea id="description" name="description" defaultValue={vacancy?.description ?? ""} maxLength={5000} rows={4} disabled={pending} />
        </div>
        <div className={`${fieldClass} sm:col-span-2 lg:col-span-3`}>
          <Label htmlFor="requirements">Requisitos e qualificações</Label>
          <Textarea id="requirements" name="requirements" defaultValue={vacancy?.requirements ?? ""} maxLength={5000} rows={4} disabled={pending} />
        </div>
      </div>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending || !workId || !subworkId || !cargoSelection}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
          Salvar vaga
        </Button>
        <Button type="button" variant="outline" asChild>
          <Link href={vacancy ? `/rh/vagas/${vacancy.id}` : "/rh/vagas"}>
            <ArrowLeft className="h-4 w-4" aria-hidden />Cancelar
          </Link>
        </Button>
      </div>
    </form>
  );
}
