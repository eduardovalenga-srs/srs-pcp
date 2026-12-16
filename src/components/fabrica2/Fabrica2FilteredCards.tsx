"use client";

import Link from "next/link";
import { AlertTriangle, Paintbrush } from "lucide-react";

import type { FilteredKpiTotals, ProductionFilters } from "@/lib/types/production";
import { productionQueryString } from "@/lib/utils/filters";
import { formatQuantity, formatWeight } from "@/lib/utils/formatting";
import { cn } from "@/lib/utils";

interface Fabrica2FilteredCardsProps {
  filters: ProductionFilters;
  overdue: FilteredKpiTotals;
  acabamento: FilteredKpiTotals;
}

export function Fabrica2FilteredCards({ filters, overdue, acabamento }: Fabrica2FilteredCardsProps) {
  const cards = [
    {
      key: "overdue",
      label: "Atrasados",
      icon: <AlertTriangle className="h-4 w-4" aria-hidden />,
      active: filters.delivery === "OVERDUE",
      filter: { delivery: "OVERDUE" as const },
      ariaValue: overdue.records,
      details: [
        { label: "Registros", value: formatQuantity(overdue.records) },
        { label: "Qtd. total", value: formatQuantity(overdue.qty) },
        { label: "Peso total", value: `${formatWeight(overdue.weight)} kg` },
      ],
      tone: "danger" as const,
    },
    {
      key: "acabamento",
      label: "Acabamento",
      icon: <Paintbrush className="h-4 w-4" aria-hidden />,
      active: filters.processCode === "ACAB" && filters.processStatus === "CONCLUIDO",
      filter: { processCode: "ACAB" as const, processStatus: "CONCLUIDO" as const, processOverdue: false },
      ariaValue: acabamento.records,
      details: [
        { label: "Registros", value: formatQuantity(acabamento.records) },
        { label: "Qtd. total", value: formatQuantity(acabamento.qty) },
        { label: "Peso total", value: `${formatWeight(acabamento.weight)} kg` },
      ],
      tone: "success" as const,
    },
  ];

  return (
    <>
      {cards.map((card) => {
        const title = (
          <span className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            {card.icon}
            <span className="truncate">{card.label}</span>
          </span>
        );
        const body = (
          <div className="grid grid-cols-3 gap-2">
            {card.details.map((detail) => (
              <div key={detail.label} className="min-w-0">
                <span className="block truncate text-[11px] text-muted-foreground">{detail.label}</span>
                <span className="block truncate text-lg font-semibold tabular-nums">{detail.value}</span>
              </div>
            ))}
          </div>
        );
        const className = cn(
          "flex h-full flex-col gap-1 rounded border bg-card px-3 py-2 transition-colors col-span-2",
          card.tone === "danger" && "border-status-late/50 text-status-late",
          card.tone === "success" && "border-status-done/50",
          "hover:border-border hover:bg-accent/40",
          card.active && "border-primary bg-primary/5",
        );

        const next: ProductionFilters = { ...filters, ...card.filter, page: 1 };
        const query = productionQueryString(next);
        return (
          <Link
            key={card.key}
            href={query ? `/fabrica-2?${query}` : "/fabrica-2"}
            aria-label={`${card.label}: ${formatQuantity(card.ariaValue)} — aplicar filtro`}
            aria-current={card.active ? "true" : undefined}
            className={className}
          >
            {title}
            {body}
          </Link>
        );
      })}
    </>
  );
}
