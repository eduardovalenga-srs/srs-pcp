"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Flag, FlagOff, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { setEmployeeDismissalPlanAction } from "@/lib/actions/employees.actions";
import type { EmployeeDismissalPlanSummary } from "@/lib/types/employee";
import { formatDate } from "@/lib/utils/dates";
import { dismissalRecommendationFor } from "@/lib/utils/employee-experience";

function milestoneLabel(days: 45 | 90): string {
  return days === 45 ? "primeiro marco de 45 dias" : "segundo marco de 90 dias";
}

/**
 * Ação de marcar/desmarcar a intenção de desligamento.
 *
 * A confirmação abre um diálogo com a data recomendada calculada na hora.
 * Marcar não altera `dismissal_date` nem o status do funcionário.
 */
export function EmployeeDismissalPlanDialog({
  employeeId,
  employeeName,
  admissionDate,
  status,
  plan,
  today,
  canManage,
}: {
  employeeId: string;
  employeeName: string;
  admissionDate: string | null;
  status: string;
  plan?: EmployeeDismissalPlanSummary;
  today: string;
  canManage: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(plan?.note ?? "");
  const [pending, startTransition] = useTransition();
  const marked = plan?.status === "OPEN";
  const recommendation = dismissalRecommendationFor(admissionDate, today);
  const confirmDisabled = pending || (!marked && !recommendation);

  if (!canManage) return null;
  // Inativos não podem receber uma nova marcação; uma marcação antiga
  // ainda pode ser cancelada.
  if (!marked && status !== "ATIVO") return null;

  function submit() {
    startTransition(async () => {
      try {
        const result = await setEmployeeDismissalPlanAction({
          employeeId,
          marked: !marked,
          note,
        });
        if (!result.success) {
          toast.error(result.message);
          return;
        }
        toast.success(result.message);
        setOpen(false);
        router.refresh();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Não foi possível salvar a marcação.");
      }
    });
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => setOpen(true)}
        title={marked ? "Cancelar a marcação de desligamento" : "Marcar funcionário para desligamento"}
      >
        {marked ? (
          <>
            <FlagOff className="h-3.5 w-3.5" aria-hidden />
            Desmarcar
          </>
        ) : (
          <>
            <Flag className="h-3.5 w-3.5" aria-hidden />
            Marcar
          </>
        )}
      </Button>

      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) setNote(plan?.note ?? "");
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {marked ? "Cancelar marcação de desligamento" : "Marcar para desligamento"}
            </DialogTitle>
            <DialogDescription>{employeeName}</DialogDescription>
          </DialogHeader>

          {marked ? (
            <p className="text-sm text-muted-foreground">
              A marcação será cancelada. O funcionário continua ativo e a data de demissão não
              será alterada.
            </p>
          ) : recommendation ? (
            <div className="space-y-1 rounded border bg-muted/40 p-3 text-sm">
              <p>
                <span className="font-medium">Marco:</span> {milestoneLabel(recommendation.milestoneDays)} —{" "}
                {formatDate(recommendation.milestoneDate)}
              </p>
              <p>
                <span className="font-medium">Desligar até:</span>{" "}
                {formatDate(recommendation.recommendedDate)} (último dia útil antes do marco)
              </p>
              {recommendation.expired ? (
                <p className="flex items-center gap-1 font-medium text-status-blocked">
                  <AlertTriangle className="h-4 w-4" aria-hidden />
                  Data recomendada já vencida.
                </p>
              ) : (
                <p className="text-muted-foreground">
                  {recommendation.daysUntilRecommended === 0
                    ? "O prazo recomendado termina hoje."
                    : `Faltam ${recommendation.daysUntilRecommended} dia(s) corridos até a data recomendada.`}
                </p>
              )}
            </div>
          ) : (
            <div className="flex items-start gap-2 rounded border border-status-progress bg-status-progress-bg p-3 text-sm text-status-progress">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <p>
                Este funcionário não tem data de admissão válida. Cadastre a admissão para
                calcular o prazo de experiência e a data recomendada de desligamento.
              </p>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor={`dismissal-note-${employeeId}`}>Observação (opcional)</Label>
            <Textarea
              id={`dismissal-note-${employeeId}`}
              value={note}
              maxLength={500}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Informe o motivo ou o responsável pela marcação."
              disabled={pending}
            />
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setOpen(false)}
              disabled={pending}
            >
              Fechar
            </Button>
            <Button
              type="button"
              variant={marked ? "outline" : "destructive"}
              onClick={submit}
              disabled={confirmDisabled}
            >
              {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              {marked ? "Cancelar marcação" : "Marcar para desligamento"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
