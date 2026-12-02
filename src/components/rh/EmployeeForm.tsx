"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ArrowLeft, Loader2, Save } from "lucide-react";
import { toast } from "sonner";

import { saveEmployeeAction } from "@/lib/actions/employees.actions";
import {
  EMPLOYEE_BILLING_MODEL_LABELS,
  EMPLOYEE_BILLING_MODELS,
  EMPLOYEE_COMPANIES,
} from "@/lib/types/employee";
import type { EmployeeRow } from "@/lib/types/database";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type EmployeeFormProps = { employee?: EmployeeRow | null };

export function EmployeeForm({ employee = null }: EmployeeFormProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [companyCode, setCompanyCode] = useState(employee?.company_code ?? "752");
  const company = EMPLOYEE_COMPANIES.find((item) => item.code === companyCode) ?? EMPLOYEE_COMPANIES[0]!;

  function submit(formData: FormData) {
    setError("");
    startTransition(async () => {
      const result = await saveEmployeeAction({
        id: employee?.id ?? null,
        companyCode,
        companyName: company.name,
        name: String(formData.get("name") ?? ""),
        billingModel: String(formData.get("billingModel") ?? "HORA") as "HORA" | "KG",
        admissionDate: String(formData.get("admissionDate") ?? "") || null,
        dismissalDate: String(formData.get("dismissalDate") ?? "") || null,
      });
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }
      toast.success(
        result.registration
          ? `${result.message} Matrícula gerada: ${result.registration}.`
          : result.message,
      );
      router.push("/rh/funcionarios");
    });
  }

  const fieldClass = "space-y-1.5";
  return (
    <form
      action={submit}
      className="space-y-5 rounded-lg border bg-card p-4 sm:p-6"
      aria-label={employee ? "Editar funcionário" : "Novo funcionário"}
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className={fieldClass}>
          <Label htmlFor="company">Empresa</Label>
          <select
            id="company"
            value={companyCode}
            onChange={(event) => setCompanyCode(event.target.value)}
            disabled={pending}
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            {EMPLOYEE_COMPANIES.map((item) => (
              <option key={item.code} value={item.code}>{item.name}</option>
            ))}
          </select>
        </div>
        {employee ? (
          <div className={fieldClass}>
            <Label htmlFor="registration">Matrícula</Label>
            <Input id="registration" value={employee.registration} readOnly aria-readonly="true" />
          </div>
        ) : (
          <p className="self-end pb-2 text-sm text-muted-foreground">
            A matrícula será gerada automaticamente ao salvar.
          </p>
        )}
        <div className={fieldClass}>
          <Label htmlFor="name">Nome</Label>
          <Input id="name" name="name" defaultValue={employee?.name} maxLength={180} required />
        </div>
        <div className={fieldClass}>
          <Label htmlFor="billingModel">Modelo de cobrança</Label>
          <select
            id="billingModel"
            name="billingModel"
            defaultValue={employee?.billing_model ?? "HORA"}
            disabled={pending}
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            {EMPLOYEE_BILLING_MODELS.map((model) => (
              <option key={model} value={model}>
                {EMPLOYEE_BILLING_MODEL_LABELS[model]}
              </option>
            ))}
          </select>
        </div>
        <div className={fieldClass}>
          <Label htmlFor="admissionDate">Data de admissão</Label>
          <Input id="admissionDate" name="admissionDate" type="date" defaultValue={employee?.admission_date ?? ""} />
        </div>
        <div className={fieldClass}>
          <Label htmlFor="dismissalDate">Data de demissão</Label>
          <Input id="dismissalDate" name="dismissalDate" type="date" defaultValue={employee?.dismissal_date ?? ""} />
        </div>
        {employee ? (
          <div className={`${fieldClass} justify-self-start`}>
            <Label>Status (automático)</Label>
            <span className={`inline-flex h-9 items-center rounded-full px-3 text-sm font-medium ${employee.dismissal_date ? "bg-muted text-muted-foreground" : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"}`}>
              {employee.dismissal_date ? "Inativo" : "Ativo"}
            </span>
          </div>
        ) : null}
      </div>
      <p className="text-sm text-muted-foreground">
        A alocação em obra, sub-obra, área e turno, bem como o líder e o encarregado da sub-obra, é gerenciada na árvore de alocações.
      </p>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
          Salvar funcionário
        </Button>
        <Button type="button" variant="outline" asChild>
          <Link href="/rh/funcionarios"><ArrowLeft className="h-4 w-4" aria-hidden />Voltar para lista</Link>
        </Button>
      </div>
    </form>
  );
}
