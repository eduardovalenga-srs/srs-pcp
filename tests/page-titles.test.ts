import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Padrão das abas do navegador: o layout raiz declara
 * `title: { default: "Imperatriz", template: "%s · Imperatriz" }`, mas o
 * template SÓ se aplica a quem exporta `title` próprio — quem não exporta
 * mostra apenas "Imperatriz" (sem o nome da tela). Este teste trava o
 * inventário: toda tela precisa do export com o título esperado.
 *
 * A raiz (src/app/page.tsx) fica de fora: ela só redireciona para a home
 * do perfil e nunca renderiza um título próprio. Se uma tela passar a usar
 * `generateMetadata`, atualize a leitura abaixo junto com o inventário.
 */
const EXPECTED_TITLES: Record<string, string> = {
  "acesso-negado": "Acesso negado",
  "(auth)/login": "Entrar",
  "(auth)/redefinir-senha": "Redefinir senha",
  "(dashboard)/configuracoes": "Configurações",
  "(dashboard)/dashboard": "Dashboard",
  "(dashboard)/fabrica-1": "Fábrica 1",
  "(dashboard)/fabrica-2": "Fábrica 2",
  "(dashboard)/gestao-entregas": "Gestão de OF",
  "(dashboard)/grupos-produtos": "Grupos de produtos",
  "(dashboard)/importacao": "Importar planilha",
  "(dashboard)/pedidos": "Pedidos",
  "(dashboard)/pedidos/[id]": "Pedido",
  "(dashboard)/pedidos/[id]/editar": "Editar pedido",
  "(dashboard)/pedidos/novo": "Novo pedido",
  "(dashboard)/processos": "Processos",
  "(dashboard)/recebimento-mp": "Recebimento de MP",
  "(dashboard)/recebimento-mp/[id]": "Consulta de recebimento de MP",
  "(dashboard)/recebimento-mp/[id]/editar": "Editar nota de entrada",
  "(dashboard)/recebimento-mp/novo": "Nova nota de entrada",
  "(dashboard)/rh/funcionarios": "Funcionários",
  "(dashboard)/rh/cargos-aprovados": "Cargos e salários",
  "(dashboard)/rh/vagas": "Vagas de trabalho",
  "(dashboard)/rh/vagas/novo": "Abrir vaga",
  "(dashboard)/rh/vagas/[id]": "Detalhes da vaga",
  "(dashboard)/rh/vagas/[id]/editar": "Editar vaga",
  "(dashboard)/rh/funcionarios/[id]/editar": "Editar funcionário",
  "(dashboard)/rh/funcionarios/importacao": "Importar funcionários",
  "(dashboard)/rh/funcionarios/remuneracao/importacao": "Importar remuneração",
  "(dashboard)/rh/funcionarios/novo": "Novo funcionário",
  "(dashboard)/rh/alocacoes": "Alocações de funcionários",
  "(dashboard)/rh/cargos": "Cargos e salários",
  "(dashboard)/rh/clientes": "Obras",
  "(dashboard)/rh/obras": "Sub-Obras",
  "(dashboard)/rh/tributos": "Encargos",
  "(dashboard)/rh/encargos": "Encargos",
  "(dashboard)/rh/provisoes": "Provisões",
  "(dashboard)/rh/beneficios": "Benefícios",
  "(dashboard)/rh/epis": "EPIs",
  "(dashboard)/rh/outras-despesas": "Outras despesas",
  "(dashboard)/gerencial/dre": "DRE de mão de obra",
  "(dashboard)/gerencial/dre-custos": "Projeção DRE",
  "(dashboard)/gerencial/dre-projecao-custo-func-cargo": "DRE Projeção Custo Func Cargo",
  "(dashboard)/gerencial/custo-fun-sal-base": "Custo Fun Sal Base",
  "(dashboard)/romaneio": "Romaneio",
  "(dashboard)/romaneio/[id]": "Romaneio",
  "(dashboard)/romaneio/[id]/conferencia": "Conferência do romaneio",
  "(dashboard)/romaneio/novo": "Novo romaneio",
  "(dashboard)/sequenciamento": "Sequenciamento",
};

const APP_DIR = join(process.cwd(), "src", "app");
const TITLE_RE = /export const metadata = \{ title: "([^"]+)" \}/;

function listPages(): string[] {
  return readdirSync(APP_DIR, { recursive: true })
    .map(String)
    .filter((entry) => entry.endsWith("page.tsx"));
}

describe("títulos das abas (template \"%s · Imperatriz\")", () => {
  it("nenhuma tela ficou sem export de título", () => {
    const semTitulo = listPages().filter((entry) => {
      if (entry === "page.tsx") return false; // raiz só redireciona
      return !TITLE_RE.test(readFileSync(join(APP_DIR, entry), "utf8"));
    });
    expect(semTitulo).toEqual([]);
  });

  it("cada tela declara exatamente o título esperado", () => {
    const vistos: Record<string, string> = {};
    for (const entry of listPages()) {
      if (entry === "page.tsx") continue;
      const match = TITLE_RE.exec(readFileSync(join(APP_DIR, entry), "utf8"));
      if (match) {
        const route = entry.replace(/\\/g, "/").replace(/\/page\.tsx$/, "");
        vistos[route] = match[1]!;
      }
    }
    expect(vistos).toEqual(EXPECTED_TITLES);
  });
});
