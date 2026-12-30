"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Flag, FlagOff, Loader2 } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { setEmployeeDismissalPlanAction } from "@/lib/actions/employees.actions";
import type { EmployeeDismissalPlanSummary } from "@/lib/types/employee";

/**
 * Ação de marcar/desmarcar a intenção de desligamento.
 *
 * Na marcação, o usuário informa manualmente a data prevista e a observação.
 * Marcar não altera `dismissal_date` nem o status do funcionário.
 */
export function EmployeeDismissalPlanDialog({
  employeeId,
  employeeName,
  status,
  plan,
  canManage,
}: {
  employeeId: string;
  employeeName: string;
  status: string;
  plan?: EmployeeDismissalPlanSummary;
  canManage: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(plan?.note ?? "");
  const [expectedDismissalDate, setExpectedDismissalDate] = useState(
    plan?.expected_dismissal_date ?? "",
  );
  const [pending, startTransition] = useTransition();
  const marked = plan?.status === "OPEN";
  const confirmDisabled = pending || (!marked && !expectedDismissalDate);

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
          expectedDismissalDate: marked ? null : expectedDismissalDate,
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
          if (next) {
            setNote(plan?.note ?? "");
            setExpectedDismissalDate(plan?.expected_dismissal_date ?? "");
          }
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
          ) : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor={`dismissal-expected-date-${employeeId}`}>
                  Data prevista de desligamento
                </Label>
                <Input
                  id={`dismissal-expected-date-${employeeId}`}
                  type="date"
                  value={expectedDismissalDate}
                  onChange={(event) => setExpectedDismissalDate(event.target.value)}
                  disabled={pending}
                  required
                />
              </div>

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
            </>
          )}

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
