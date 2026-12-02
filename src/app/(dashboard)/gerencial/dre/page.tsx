import { redirect } from "next/navigation";

import { Header } from "@/components/layout/Header";
import { AccessDenied } from "@/components/shared/AccessDenied";
import { ErrorState } from "@/components/shared/ErrorState";
import { hasPermission } from "@/lib/auth/access";
import { getSessionUser } from "@/lib/auth/session";
import { getWorkforceDreData } from "@/lib/repositories/workforce-cost.repository";
import { createClient } from "@/lib/supabase/server";
import type { WorkforceDreData } from "@/lib/types/workforce-cost";
import {
  buildDre,
  buildRoleCostMap,
  formatCurrency,
  formatPercent,
  roleCostMapKey,
} from "@/lib/workforce-costs";

export const metadata = { title: "DRE de mão de obra" };

export default async function WorkforceDrePage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.access, "gerencial.dre.view")) {
    return (
      <>
        <Header title="DRE de mão de obra" />
        <AccessDenied />
      </>
    );
  }

  let data: WorkforceDreData | null = null;
  let loadError: unknown = null;
  try {
    const client = await createClient();
    data = await getWorkforceDreData(client);
  } catch (error) {
    loadError = error;
  }

  if (loadError || !data) {
    return (
      <>
        <Header title="DRE de mão de obra" />
        <ErrorState
          title="Não foi possível carregar a DRE"
          message={loadError instanceof Error ? loadError.message : "Erro desconhecido."}
        />
      </>
    );
  }

  const clients = data.nodes.filter((node) => node.node_type === "CLIENT");
  const locations = data.nodes.filter((node) => node.node_type === "LOCATION");
  const clientById = new Map(clients.map((client) => [client.id, client]));
  const clientIdByLocation = new Map(
    locations.map((location) => [location.id, location.parent_id]),
  );
  const roleCostByRoleId = buildRoleCostMap({
    roles: data.roles.flatMap((role) => {
      const applicableLocations = locations.filter((location) => {
        const clientId = location.parent_id;
        if (!clientId) return false;
        return role.client_id === null || role.client_id === clientId;
      });
      return applicableLocations.map((location) => ({
        id: role.id,
        client_id: location.parent_id as string,
        location_id: location.id,
        name: `${role.name} — ${role.level}`,
        base_salary: role.base_salary,
      }));
    }),
    items: data.items.map((item) => ({ ...item, value: Number(item.value) })),
    hoursByClient: new Map(Object.entries(data.hoursByClient)),
  });

  const dre = buildDre({
    nodes: data.nodes.map((node) => ({
      id: node.id,
      parent_id: node.parent_id,
      node_type: node.node_type,
      active: node.active,
      role_id: node.role_id,
      name: node.name,
    })),
    employees: data.employees,
    roleCostByRoleId,
  });
  const roleCosts = data.roles
    .filter((role) => role.active)
    .flatMap((role) => {
      const applicableLocations = locations.filter((location) => {
        const clientId = location.parent_id;
        if (!clientId) return false;
        return role.client_id === null || role.client_id === clientId;
      });
      return applicableLocations.map((location) => {
        const clientId = clientIdByLocation.get(location.id) ?? null;
        return {
          role,
          clientName: clientId ? clientById.get(clientId)?.name ?? "—" : "—",
          locationName: location.name,
          cost: roleCostByRoleId.get(roleCostMapKey(role.id, location.id)),
        };
      });
    });

  return (
    <>
      <Header
        title="DRE de mão de obra"
        description="Custo mensal estimado por obra, sub-obra, turno e área, considerando somente funcionários alocados."
      />

      <section className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <SummaryCard label="Funcionários alocados" value={String(dre.totals.employees)} />
          <SummaryCard label="Custo mensal" value={formatCurrency(dre.totals.monthlyCost)} />
          <SummaryCard label="Custo médio por funcionário" value={formatCurrency(dre.totals.costPerEmployee)} />
          <SummaryCard
            label="Sem cargo definido"
            value={String(dre.totals.employeesWithoutRole)}
            warning={dre.totals.employeesWithoutRole > 0}
          />
        </div>

        {dre.totals.employeesWithoutRole > 0 ? (
          <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
            {dre.totals.employeesWithoutRole} funcionário(s) alocado(s) em posições sem cargo
            padrão. Defina o cargo na posição da árvore para que o custo seja considerado.
          </p>
        ) : null}

        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="border-b bg-muted/40 text-left">
              <tr>
                <th className="px-3 py-2 font-medium">Obra</th>
                <th className="px-3 py-2 font-medium">Sub-Obra</th>
                <th className="px-3 py-2 font-medium">Turno</th>
                <th className="px-3 py-2 font-medium">Área</th>
                <th className="px-3 py-2 text-right font-medium">Funcionários</th>
                <th className="px-3 py-2 text-right font-medium">Custo mensal</th>
                <th className="px-3 py-2 text-right font-medium">Médio</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {dre.rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-muted-foreground">
                    Nenhum funcionário alocado com estrutura completa.
                  </td>
                </tr>
              ) : (
                dre.rows.map((row) => (
                  <tr key={`${row.clientId}-${row.locationId}-${row.areaId}-${row.shiftName}`}>
                    <td className="px-3 py-2">{row.clientName}</td>
                    <td className="px-3 py-2">{row.locationName}</td>
                    <td className="px-3 py-2">{row.shiftName ?? "—"}</td>
                    <td className="px-3 py-2">{row.areaName}</td>
                    <td className="px-3 py-2 text-right">{row.employees}</td>
                    <td className="px-3 py-2 text-right">{formatCurrency(row.monthlyCost)}</td>
                    <td className="px-3 py-2 text-right">{formatCurrency(row.costPerEmployee)}</td>
                  </tr>
                ))
              )}
            </tbody>
            {dre.rows.length > 0 ? (
              <tfoot className="border-t bg-muted/30 font-medium">
                <tr>
                  <td className="px-3 py-2" colSpan={4}>Total</td>
                  <td className="px-3 py-2 text-right">{dre.totals.employees}</td>
                  <td className="px-3 py-2 text-right">{formatCurrency(dre.totals.monthlyCost)}</td>
                  <td className="px-3 py-2 text-right">{formatCurrency(dre.totals.costPerEmployee)}</td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>

        <div className="rounded-lg border bg-card p-4">
          <h2 className="font-semibold">Parâmetros por cliente</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            O custo usa o salário-base e os componentes cadastrados por sub-obra/cargo. A DRE não
            inclui provisão de posições vagas.
          </p>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {Object.entries(data.hoursByClient).length === 0 ? (
              <li className="text-sm text-muted-foreground">Nenhuma hora mensal personalizada (padrão 160 h).</li>
            ) : (
              Object.entries(data.hoursByClient).map(([clientId, hours]) => {
                const name = data.nodes.find((node) => node.id === clientId)?.name ?? clientId;
                return (
                  <li key={clientId} className="rounded-md border px-3 py-2 text-sm">
                    {name}: {hours} h/mês
                  </li>
                );
              })
            )}
          </ul>
        </div>

        <div className="rounded-lg border bg-card p-4">
          <h2 className="font-semibold">Custo por cargo</h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="border-b text-left">
                <tr>
                  <th className="px-2 py-2 font-medium">Cargo</th>
                  <th className="px-2 py-2 font-medium">Obra</th>
                  <th className="px-2 py-2 font-medium">Sub-obra</th>
                  <th className="px-2 py-2 text-right font-medium">Salário</th>
                  <th className="px-2 py-2 text-right font-medium">Encargos</th>
                  <th className="px-2 py-2 text-right font-medium">Benefícios</th>
                  <th className="px-2 py-2 text-right font-medium">Mensal</th>
                  <th className="px-2 py-2 text-right font-medium">Hora</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {roleCosts.map(({ role, clientName, locationName, cost }) => (
                    <tr key={`${role.id}-${role.client_id ?? "global"}-${locationName}`}>
                      <td className="px-2 py-2">{role.name} — {role.level}</td>
                      <td className="px-2 py-2">{clientName}</td>
                      <td className="px-2 py-2">{locationName}</td>
                      <td className="px-2 py-2 text-right">
                        {role.base_salary === null ? "—" : formatCurrency(Number(role.base_salary))}
                      </td>
                      <td className="px-2 py-2 text-right">
                        {cost && cost.configured ? formatPercent(cost.charges / cost.baseSalary) : "—"}
                      </td>
                      <td className="px-2 py-2 text-right">
                        {cost && cost.configured ? formatCurrency(cost.benefits) : "—"}
                      </td>
                      <td className="px-2 py-2 text-right">
                        {cost && cost.configured ? formatCurrency(cost.monthlyTotal) : "—"}
                      </td>
                      <td className="px-2 py-2 text-right">
                        {cost && cost.configured ? formatCurrency(cost.hourlyCost) : "—"}
                      </td>
                    </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </>
  );
}

function SummaryCard({
  label,
  value,
  warning = false,
}: {
  label: string;
  value: string;
  warning?: boolean;
}) {
  return (
    <div className={`rounded-lg border bg-card p-4 ${warning ? "border-amber-300" : ""}`}>
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold">{value}</p>
    </div>
  );
}
