import { z } from "zod";

const groupValues = [
  "CONTRIBUICAO_PATRONAL",
  "FGTS",
  "PROVISOES_13_FERIAS",
  "AVISO_PREVIO",
] as const;

export const saveCostItemSchema = z.object({
  id: z.string().uuid("Item inválido.").nullable().optional(),
  subworkId: z.string().uuid("Selecione uma sub-obra válida."),
  roleId: z.string().uuid("Cargo inválido.").nullable().optional(),
  category: z.enum(["TRIBUTO", "BENEFICIO", "OUTRA_DESPESA"]),
  code: z.string().trim().max(60, "Máximo de 60 caracteres").optional().default(""),
  name: z.string().trim().min(1, "Informe o nome").max(120, "Máximo de 120 caracteres"),
  description: z.string().trim().max(2000, "Máximo de 2000 caracteres").nullable().optional(),
  valueType: z.enum(["FIXO", "PERCENTUAL"]),
  value: z.coerce
    .number()
    .min(0, "Informe um valor maior ou igual a zero.")
    .max(1_000_000, "Valor acima do limite permitido."),
  baseGroups: z.array(z.enum(groupValues)).max(2, "Use no máximo dois grupos na base.").optional(),
  calcGroup: z.enum(groupValues).nullable().optional(),
  validFrom: z.string().date("Informe a data inicial."),
  validTo: z.string().date("Informe a data final.").nullable().optional(),
  active: z.boolean().optional(),
}).superRefine((value, context) => {
  if (value.valueType === "FIXO" && (value.baseGroups?.length ?? 0) > 0) {
    context.addIssue({
      code: "custom",
      path: ["baseGroups"],
      message: "Valores fixos não usam grupos de base.",
    });
  }
  if (value.valueType === "FIXO" && value.calcGroup) {
    context.addIssue({
      code: "custom",
      path: ["calcGroup"],
      message: "Valores fixos não alimentam grupos de cálculo.",
    });
  }
  if (value.validTo && value.validFrom && value.validTo < value.validFrom) {
    context.addIssue({
      code: "custom",
      path: ["validTo"],
      message: "A data final não pode ser anterior à inicial.",
    });
  }
});

export type SaveCostItemInput = z.input<typeof saveCostItemSchema>;
export type SaveCostItemOutput = z.output<typeof saveCostItemSchema>;

export const setCostItemActiveSchema = z.object({
  id: z.string().uuid("Item inválido."),
  active: z.boolean(),
});
export type SetCostItemActiveInput = z.input<typeof setCostItemActiveSchema>;

export const deleteCostItemSchema = z.object({
  id: z.string().uuid("Item inválido."),
});
export type DeleteCostItemInput = z.input<typeof deleteCostItemSchema>;

export const saveTaxTableSchema = z.object({
  tableKind: z.enum(["ENCARGOS", "PROVISOES"]),
  id: z.string().uuid("Tabela inválida.").nullable().optional(),
  name: z.string().trim().min(1, "Informe o nome da tabela").max(120, "Máximo de 120 caracteres"),
  description: z.string().trim().max(2000, "Máximo de 2000 caracteres").nullable().optional(),
  rates: z.object({
    CPP: z.coerce.number().min(0).max(1_000_000).optional(),
    RAT: z.coerce.number().min(0).max(1_000_000).optional(),
    TERCEIROS: z.coerce.number().min(0).max(1_000_000).optional(),
    FGTS: z.coerce.number().min(0).max(1_000_000).optional(),
    PROV_13: z.coerce.number().min(0).max(1_000_000).optional(),
    PROV_FERIAS: z.coerce.number().min(0).max(1_000_000).optional(),
    PROV_1_3: z.coerce.number().min(0).max(1_000_000).optional(),
    INSS_PROV: z.coerce.number().min(0).max(1_000_000).optional(),
    FGTS_PROV: z.coerce.number().min(0).max(1_000_000).optional(),
    AVISO_PREVIO: z.coerce.number().min(0).max(1_000_000).optional(),
    FGTS_AVISO: z.coerce.number().min(0).max(1_000_000).optional(),
    MULTA_FGTS: z.coerce.number().min(0).max(1_000_000).optional(),
    ABONO_FINAL_ANO: z.coerce.number().min(0).max(1_000_000).optional(),
  }),
}).superRefine(({ tableKind, rates }, context) => {
  const required = tableKind === "ENCARGOS"
    ? ["CPP", "RAT", "TERCEIROS", "FGTS"] as const
    : ["ABONO_FINAL_ANO", "PROV_13", "PROV_FERIAS", "PROV_1_3", "INSS_PROV", "FGTS_PROV", "AVISO_PREVIO", "FGTS_AVISO", "MULTA_FGTS"] as const;
  for (const code of required) {
    if (rates[code] === undefined) {
      context.addIssue({
        code: "custom",
        path: ["rates", code],
        message: "Informe este percentual.",
      });
    }
  }
});
export type SaveTaxTableInput = z.input<typeof saveTaxTableSchema>;
export type SaveTaxTableOutput = z.output<typeof saveTaxTableSchema>;

export const setTaxTableActiveSchema = z.object({
  id: z.string().uuid("Tabela inválida."),
  active: z.boolean(),
});
export type SetTaxTableActiveInput = z.input<typeof setTaxTableActiveSchema>;

export const deleteTaxTableSchema = z.object({
  id: z.string().uuid("Tabela inválida."),
  tableKind: z.enum(["ENCARGOS", "PROVISOES"]),
});
export type DeleteTaxTableInput = z.input<typeof deleteTaxTableSchema>;

export const saveTaxTableItemSchema = z.object({
  id: z.string().uuid("Item inválido.").nullable().optional(),
  taxTableId: z.string().uuid("Selecione uma tabela tributária."),
  code: z.string().trim().max(60, "Máximo de 60 caracteres").optional().default(""),
  name: z.string().trim().min(1, "Informe o encargo").max(120, "Máximo de 120 caracteres"),
  description: z.string().trim().max(2000, "Máximo de 2000 caracteres").nullable().optional(),
  valueType: z.enum(["FIXO", "PERCENTUAL"]),
  value: z.coerce
    .number()
    .min(0, "Informe um valor maior ou igual a zero.")
    .max(1_000_000, "Valor acima do limite permitido."),
  baseGroups: z.array(z.enum(groupValues)).max(3, "Use no máximo três grupos na base.").optional(),
  calcGroup: z.enum(groupValues).nullable().optional(),
  validFrom: z.string().date("Informe a data inicial."),
  validTo: z.string().date("Informe a data final.").nullable().optional(),
  active: z.boolean().optional(),
}).superRefine((item, context) => {
  if (item.valueType === "FIXO" && (item.baseGroups?.length ?? 0) > 0) {
    context.addIssue({
      code: "custom",
      path: ["baseGroups"],
      message: "Valores fixos não usam grupos de base.",
    });
  }
  if (item.valueType === "FIXO" && item.calcGroup) {
    context.addIssue({
      code: "custom",
      path: ["calcGroup"],
      message: "Valores fixos não alimentam grupos de cálculo.",
    });
  }
  if (item.validTo && item.validTo < item.validFrom) {
    context.addIssue({
      code: "custom",
      path: ["validTo"],
      message: "A data final não pode ser anterior à inicial.",
    });
  }
});
export type SaveTaxTableItemInput = z.input<typeof saveTaxTableItemSchema>;
export type SaveTaxTableItemOutput = z.output<typeof saveTaxTableItemSchema>;

export const setTaxTableItemActiveSchema = z.object({
  id: z.string().uuid("Item inválido."),
  active: z.boolean(),
});
export type SetTaxTableItemActiveInput = z.input<typeof setTaxTableItemActiveSchema>;

export const deleteTaxTableItemSchema = z.object({
  id: z.string().uuid("Item inválido."),
});
export type DeleteTaxTableItemInput = z.input<typeof deleteTaxTableItemSchema>;

export const saveBenefitTableSchema = z.object({
  id: z.string().uuid("Tabela inválida.").nullable().optional(),
  name: z.string().trim().min(1, "Informe o nome da tabela").max(120, "Máximo de 120 caracteres"),
  description: z.string().trim().max(2000, "Máximo de 2000 caracteres").nullable().optional(),
  benefits: z.object({
    VALE_ALIMENTACAO: z.coerce.number().min(0).max(1_000_000),
    VALE_REFEICAO: z.coerce.number().min(0).max(1_000_000),
    VALE_TRANSPORTE: z.coerce.number().min(0).max(1_000_000),
    PLANO_SAUDE: z.coerce.number().min(0).max(1_000_000),
    SEGURO_VIDA: z.coerce.number().min(0).max(1_000_000),
    BONIFICACAO: z.coerce.number().min(0).max(1_000_000),
    OUTROS_BENEFICIOS: z.coerce.number().min(0).max(1_000_000),
  }),
});
export type SaveBenefitTableInput = z.input<typeof saveBenefitTableSchema>;
export type SaveBenefitTableOutput = z.output<typeof saveBenefitTableSchema>;

export const setBenefitTableActiveSchema = z.object({
  id: z.string().uuid("Tabela inválida."),
  active: z.boolean(),
});
export type SetBenefitTableActiveInput = z.input<typeof setBenefitTableActiveSchema>;
