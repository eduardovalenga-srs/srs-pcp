import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { EmployeeAllocationPhoto } from "@/components/rh/EmployeeAllocationPhoto";

describe("foto do funcionário na posição", () => {
  it("mostra a miniatura clicável para abrir a imagem ampliada", () => {
    const markup = renderToStaticMarkup(
      createElement(EmployeeAllocationPhoto, {
        employeeName: "João da Silva",
        photoUrl: "https://example.test/employee-photo",
        fallback: createElement("span", null, "ícone de ocupação"),
      }),
    );

    expect(markup).toContain('aria-label="Ampliar Foto de João da Silva"');
    expect(markup).toContain('src="https://example.test/employee-photo"');
    expect(markup).toContain("h-7 w-7 rounded-full");
    expect(markup).not.toContain("ícone de ocupação");
  });

  it("mantém o ícone de ocupação quando não existe uma foto acessível", () => {
    const markup = renderToStaticMarkup(
      createElement(EmployeeAllocationPhoto, {
        employeeName: "João da Silva",
        photoUrl: null,
        fallback: createElement("span", null, "ícone de ocupação"),
      }),
    );

    expect(markup).toContain("ícone de ocupação");
    expect(markup).not.toContain("Ampliar Foto");
  });
});
