"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Pencil, Save, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  deleteWorkforceEpiAction,
  saveWorkforceEpiAction,
  setWorkforceEpiActiveAction,
} from "@/lib/actions/workforce-epi.actions";
import type { WorkforceEpiRow } from "@/lib/types/database";
import { formatCurrency } from "@/lib/workforce-costs";

type EpiDraft = {
  id: string | null;
  name: string;
  ca: string;
  estimatedValue: string;
};

const EMPTY_DRAFT: EpiDraft = { id: null, name: "", ca: "", estimatedValue: "" };

export function WorkforceEpisManager({
  epis,
  canManage,
}: {
  epis: WorkforceEpiRow[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<EpiDraft>(EMPTY_DRAFT);
  const [search, setSearch] = useState("");
  const filteredEpis = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("pt-BR");
    return epis.filter((epi) =>
      `${epi.name} ${epi.ca}`.toLocaleLowerCase("pt-BR").includes(query),
    );
  }, [epis, search]);

  function resetDraft() {
    setDraft(EMPTY_DRAFT);
  }

  function saveEpi(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    startTransition(async () => {
      const result = await saveWorkforceEpiAction({
        ...draft,
        estimatedValue: draft.estimatedValue.trim() ? Number(draft.estimatedValue) : null,
      });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      resetDraft();
      router.refresh();
    });
  }

  function toggleEpi(epi: WorkforceEpiRow) {
    startTransition(async () => {
      const result = await setWorkforceEpiActiveAction({ id: epi.id, active: !epi.active });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      router.refresh();
    });
  }

  function removeEpi(epi: WorkforceEpiRow) {
    if (!window.confirm(`Excluir o EPI “${epi.name}” (CA ${epi.ca})?`)) return;
    startTransition(async () => {
      const result = await deleteWorkforceEpiAction({ id: epi.id });
      if (!result.success) {
        toast.error(result.message);
        return;
      }
      toast.success(result.message);
      if (draft.id === epi.id) resetDraft();
      router.refresh();
    });
  }

  function startEditing(epi: WorkforceEpiRow) {
    setDraft({
      id: epi.id,
      name: epi.name,
      ca: epi.ca,
      estimatedValue:
        epi.estimated_value === null || epi.estimated_value === undefined
          ? ""
          : String(epi.estimated_value),
    });
    document.getElementById("workforce-epi-name")?.focus();
  }

  return (
    <div className="space-y-8">
      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold">Catálogo de EPIs</h2>
          <p className="text-sm text-muted-foreground">
            Cadastre o nome, o CA e o valor estimado. Preços pendentes não entram no cálculo da DRE.
          </p>
        </div>

        {canManage ? (
          <form onSubmit={saveEpi} className="grid gap-4 rounded-lg border bg-card p-4 md:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="workforce-epi-name">Nome do EPI</Label>
              <Input
                id="workforce-epi-name"
                value={draft.name}
                onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
                maxLength={160}
                required
                disabled={pending}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="workforce-epi-ca">CA</Label>
              <Input
                id="workforce-epi-ca"
                value={draft.ca}
                onChange={(event) => setDraft((current) => ({ ...current, ca: event.target.value }))}
                maxLength={120}
                placeholder="Ex.: 33135, NA ou SEM CA"
                required
                disabled={pending}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="workforce-epi-value">Valor estimado (R$)</Label>
              <Input
                id="workforce-epi-value"
                type="number"
                min="0"
                step="0.01"
                value={draft.estimatedValue}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, estimatedValue: event.target.value }))
                }
                placeholder="Deixe vazio enquanto não souber"
                disabled={pending}
              />
            </div>
            <div className="flex items-end gap-2">
              <Button type="submit" disabled={pending}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Save className="h-4 w-4" aria-hidden />}
                {draft.id ? "Salvar alterações" : "Cadastrar EPI"}
              </Button>
              {draft.id ? (
                <Button type="button" variant="outline" onClick={resetDraft} disabled={pending}>
                  <X className="h-4 w-4" aria-hidden />
                  Cancelar
                </Button>
              ) : null}
            </div>
          </form>
        ) : null}

        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted-foreground">
            {epis.length} EPI(s) cadastrados · {epis.filter((epi) => epi.active).length} ativo(s)
          </p>
          <Input
            aria-label="Buscar EPI por nome ou CA"
            className="sm:max-w-xs"
            placeholder="Buscar por nome ou CA"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>

        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full min-w-[650px] text-sm">
            <thead className="border-b bg-muted/40 text-left">
              <tr>
                <th className="px-3 py-2 font-medium">EPI</th>
                <th className="px-3 py-2 font-medium">CA</th>
                <th className="px-3 py-2 text-right font-medium">Valor estimado</th>
                <th className="px-3 py-2 font-medium">Situação</th>
                {canManage ? <th className="px-3 py-2 text-right font-medium">Ações</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y">
              {filteredEpis.length === 0 ? (
                <tr>
                  <td colSpan={canManage ? 5 : 4} className="px-3 py-8 text-center text-muted-foreground">
                    Nenhum EPI encontrado.
                  </td>
                </tr>
              ) : (
                filteredEpis.map((epi) => (
                  <tr key={epi.id} className={!epi.active ? "text-muted-foreground" : undefined}>
                    <td className="px-3 py-2 font-medium">{epi.name}</td>
                    <td className="px-3 py-2">{epi.ca}</td>
                    <td className="px-3 py-2 text-right">
                      {epi.estimated_value === null
                        ? <span className="text-amber-700 dark:text-amber-300">Pendente</span>
                        : formatCurrency(Number(epi.estimated_value))}
                    </td>
                    <td className="px-3 py-2">{epi.active ? "Ativo" : "Inativo"}</td>
                    {canManage ? (
                      <td className="px-3 py-2">
                        <div className="flex justify-end gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => startEditing(epi)}
                            disabled={pending}
                            aria-label={`Editar ${epi.name}`}
                          >
                            <Pencil className="h-4 w-4" aria-hidden />
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => toggleEpi(epi)}
                            disabled={pending}
                          >
                            {epi.active ? "Inativar" : "Reativar"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => removeEpi(epi)}
                            disabled={pending}
                            aria-label={`Excluir ${epi.name}`}
                          >
                            <Trash2 className="h-4 w-4" aria-hidden />
                          </Button>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>


    </div>
  );
}
