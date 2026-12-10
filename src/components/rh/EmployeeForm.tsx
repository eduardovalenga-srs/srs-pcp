"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type ChangeEvent } from "react";
import { ArrowLeft, Loader2, Save, Trash2, UserRound } from "lucide-react";
import { toast } from "sonner";

import { saveEmployeeAction } from "@/lib/actions/employees.actions";
import { EmployeePhotoViewer } from "@/components/rh/EmployeePhotoViewer";
import {
  EMPLOYEE_BILLING_MODEL_LABELS,
  EMPLOYEE_BILLING_MODELS,
  EMPLOYEE_COMPANIES,
} from "@/lib/types/employee";
import type { EmployeeRow } from "@/lib/types/database";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type EmployeeFormProps = {
  employee?: EmployeeRow | null;
  /** URL assinada da foto atual (bucket privado). */
  photoUrl?: string | null;
};

export function EmployeeForm({ employee = null, photoUrl = null }: EmployeeFormProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [companyCode, setCompanyCode] = useState(employee?.company_code ?? "752");
  const [photoPreview, setPhotoPreview] = useState<string | null>(photoUrl);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [removePhoto, setRemovePhoto] = useState(false);
  const objectUrlRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const company = EMPLOYEE_COMPANIES.find((item) => item.code === companyCode) ?? EMPLOYEE_COMPANIES[0]!;

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    };
  }, []);

  function releasePreview() {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }

  function handlePhotoChange(event: ChangeEvent<HTMLInputElement>) {
    releasePreview();
    const file = event.target.files?.[0] ?? null;
    if (!file) {
      setPhotoFile(null);
      setPhotoPreview(removePhoto ? null : photoUrl);
      return;
    }

    const url = URL.createObjectURL(file);
    objectUrlRef.current = url;
    setPhotoFile(file);
    setPhotoPreview(url);
    setRemovePhoto(false);
  }

  function handleRemovePhoto() {
    releasePreview();
    setPhotoFile(null);
    setPhotoPreview(null);
    setRemovePhoto(true);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function submit(formData: FormData) {
    setError("");
    startTransition(async () => {
      const result = await saveEmployeeAction({
        id: employee?.id ?? null,
        companyCode,
        companyName: company.name,
        name: String(formData.get("name") ?? ""),
        phone: String(formData.get("phone") ?? "") || null,
        billingModel: String(formData.get("billingModel") ?? "HORA") as "HORA" | "KG",
        admissionDate: String(formData.get("admissionDate") ?? "") || null,
        dismissalDate: String(formData.get("dismissalDate") ?? "") || null,
      });
      if (!result.success) {
        setError(result.message);
        toast.error(result.message);
        return;
      }

      const photo = photoFile;
      let photoWarning = "";
      if (result.id && photo instanceof File && photo.size > 0) {
        const uploadData = new FormData();
        uploadData.set("photo", photo);
        try {
          const response = await fetch(`/api/rh/funcionarios/${result.id}/foto`, {
            method: "POST",
            body: uploadData,
          });
          if (!response.ok) {
            const payload = (await response.json().catch(() => null)) as { error?: string } | null;
            photoWarning = payload?.error ?? "Não foi possível enviar a foto.";
          }
        } catch {
          photoWarning = "Não foi possível enviar a foto. Verifique a conexão e tente novamente.";
        }
      } else if (result.id && removePhoto) {
        try {
          const response = await fetch(`/api/rh/funcionarios/${result.id}/foto`, {
            method: "DELETE",
          });
          if (!response.ok) {
            const payload = (await response.json().catch(() => null)) as { error?: string } | null;
            photoWarning = payload?.error ?? "Não foi possível remover a foto.";
          }
        } catch {
          photoWarning = "Não foi possível remover a foto. Verifique a conexão e tente novamente.";
        }
      }

      const successMessage = result.registration
        ? `${result.message} Matrícula gerada: ${result.registration}.`
        : result.message;
      if (photoWarning) toast.warning(`${successMessage} ${photoWarning}`);
      else toast.success(successMessage);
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
      {employee ? <input type="hidden" name="id" value={employee.id} /> : null}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className={fieldClass}>
          <Label htmlFor="company">Empresa</Label>
          <select
            id="company"
            name="companyCode"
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
          <Label htmlFor="phone">Telefone</Label>
          <Input
            id="phone"
            name="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            defaultValue={employee?.phone ?? ""}
            maxLength={40}
            placeholder="(11) 99999-9999"
          />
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
        <div className={`${fieldClass} sm:col-span-2 lg:col-span-3`}>
          <Label htmlFor="photo">Foto do funcionário</Label>
          <div className="flex flex-wrap items-center gap-3">
            {photoPreview ? (
              <EmployeePhotoViewer
                src={photoPreview}
                alt={employee ? `Foto de ${employee.name}` : "Pré-visualização da foto"}
                triggerClassName="h-40 w-40 cursor-zoom-in"
              >
                {/* Pré-visualização local ou URL assinada do bucket privado. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={photoPreview}
                  alt=""
                  className="h-40 w-40 rounded-full border object-cover"
                />
              </EmployeePhotoViewer>
            ) : (
              <span
                className="flex h-40 w-40 items-center justify-center rounded-full border bg-muted text-muted-foreground"
                aria-hidden="true"
              >
                <UserRound className="h-14 w-14" />
              </span>
            )}
            <div className="flex min-w-0 flex-col gap-2">
              <input
                ref={fileInputRef}
                id="photo"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handlePhotoChange}
                disabled={pending}
                className="min-w-0 text-sm file:mr-3 file:rounded file:border-0 file:bg-muted file:px-3 file:py-1.5"
              />
              <span className="text-xs text-muted-foreground">
                JPEG, PNG ou WebP, até 5 MB. A foto é opcional.
              </span>
              {photoPreview || (employee?.photo_path && !removePhoto) ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-fit"
                  onClick={handleRemovePhoto}
                  disabled={pending}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                  Remover foto
                </Button>
              ) : null}
            </div>
          </div>
          {removePhoto ? <input type="hidden" name="removePhoto" value="true" /> : null}
        </div>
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
