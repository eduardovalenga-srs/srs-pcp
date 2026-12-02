"use client";

import { useState } from "react";
import Link from "next/link";
import { Truck } from "lucide-react";

import type { ChildItemFilters } from "@/lib/types/order";
import { childItemQueryString } from "@/lib/utils/filters";
import { formatQuantity, formatWeight } from "@/lib/utils/formatting";
import { cn } from "@/lib/utils";

interface ExpeditionTotals {
  count: number;
  qty: number;
  weight: number;
}

interface Fabrica1ExpeditionCardProps {
  filters: ChildItemFilters;
  active: boolean;
}

export function Fabrica1ExpeditionCard({ filters, active }: Fabrica1ExpeditionCardProps) {
  const [totals, setTotals] = useState<ExpeditionTotals | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const className = cn(
    "flex h-full flex-col gap-1 rounded border border-status-done/50 bg-card px-3 py-2 transition-colors col-span-2",
    totals !== null && "hover:border-border hover:bg-accent/40",
    active && "border-primary bg-primary/5",
  );
  const query = childItemQueryString({
    ...filters,
    processCode: "EXP",
    processStatus: "CONCLUIDO",
    processOverdue: false,
    page: 1,
  });

  const loadTotals = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/fabrica-1/expedition", { cache: "no-store" });
      const payload = (await response.json()) as ExpeditionTotals | { error?: string };
      if (!response.ok) {
        throw new Error("error" in payload ? payload.error : "Não foi possível carregar o resumo do KIT.");
      }
      setTotals(payload as ExpeditionTotals);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível carregar o resumo do KIT.");
    } finally {
      setLoading(false);
    }
  };

  const content = (
    <>
      <span className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        <Truck className="h-4 w-4" aria-hidden />
        <span className="truncate">KIT</span>
      </span>
      {totals ? (
        <div className="grid grid-cols-3 gap-2">
          <div className="min-w-0">
            <span className="block truncate text-[11px] text-muted-foreground">Registros</span>
            <span className="block truncate text-lg font-semibold tabular-nums">{formatQuantity(totals.count)}</span>
          </div>
          <div className="min-w-0">
            <span className="block truncate text-[11px] text-muted-foreground">Qtd. total</span>
            <span className="block truncate text-lg font-semibold tabular-nums">{formatQuantity(totals.qty)}</span>
          </div>
          <div className="min-w-0">
            <span className="block truncate text-[11px] text-muted-foreground">Peso total</span>
            <span className="block truncate text-lg font-semibold tabular-nums">{formatWeight(totals.weight)} kg</span>
          </div>
        </div>
      ) : (
        <>
          <span className="text-xs text-muted-foreground">Indicador global de expedição.</span>
          <button
            type="button"
            onClick={() => void loadTotals()}
            disabled={loading}
            className="self-start text-xs font-medium underline underline-offset-2 disabled:cursor-wait disabled:opacity-60"
          >
            {loading ? "Calculando…" : error ? "Tentar novamente" : "Calcular resumo"}
          </button>
          {error ? <span role="status" className="text-xs text-status-late">{error}</span> : null}
          <Link
            href={query ? `/fabrica-1?${query}` : "/fabrica-1"}
            className="self-start text-xs font-medium underline underline-offset-2"
          >
            Filtrar itens expedidos
          </Link>
        </>
      )}
    </>
  );

  return totals ? (
    <Link
      href={query ? `/fabrica-1?${query}` : "/fabrica-1"}
      aria-label={`KIT: ${formatQuantity(totals.count)} — aplicar filtro`}
      aria-current={active ? "true" : undefined}
      className={className}
    >
      {content}
    </Link>
  ) : (
    <div className={className}>{content}</div>
  );
}
