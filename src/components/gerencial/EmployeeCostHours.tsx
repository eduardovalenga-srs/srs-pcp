"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

type EmployeeCostHoursContextValue = {
  hours: string;
  setHours: (value: string) => void;
};

const EmployeeCostHoursContext = createContext<EmployeeCostHoursContextValue | null>(null);

export function EmployeeCostHoursProvider({
  children,
  initialHours = 160,
}: {
  children: ReactNode;
  initialHours?: number;
}) {
  const [hours, setHours] = useState(String(initialHours));

  return (
    <EmployeeCostHoursContext.Provider value={{ hours, setHours }}>
      {children}
    </EmployeeCostHoursContext.Provider>
  );
}

export function MonthlyHoursInput() {
  const { hours, setHours } = useEmployeeCostHours();
  const parsedHours = Number(hours);
  const validHours = Number.isFinite(parsedHours) && parsedHours > 0;

  return (
    <label className="grid gap-1 text-sm">
      <span className="font-medium">Horas mensais para cálculo</span>
      <input
        type="number"
        name="monthlyHours"
        min="0.01"
        step="any"
        inputMode="decimal"
        value={hours}
        onChange={(event) => setHours(event.target.value)}
        className="h-10 w-48 rounded-md border bg-background px-3"
        aria-label="Quantidade de horas mensais para calcular custo por hora"
        aria-invalid={!validHours}
      />
      {!validHours ? (
        <span className="text-xs text-amber-700 dark:text-amber-400" role="status">
          Informe um valor maior que zero.
        </span>
      ) : null}
    </label>
  );
}

export function useEmployeeCostHours() {
  const context = useContext(EmployeeCostHoursContext);
  if (!context) {
    throw new Error("useEmployeeCostHours precisa estar dentro de EmployeeCostHoursProvider.");
  }
  return context;
}
