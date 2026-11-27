import type { Tables } from "@/integrations/supabase/types";
import { labelCategoriaVeiculoTransfer } from "@/lib/categoriaVeiculoTransfer";
import { resolveMotoristaNome } from "@/lib/motoristaReservaAssign";
import { labelReservaStatus } from "@/lib/reservaStatus";
import { parseTrajetosTransfer } from "@/lib/transferTrajetos";

export type ReservaTransferExport = Tables<"reservas_transfer">;

export type MotoristaExport = {
  id: string;
  nome: string;
  portal_auth_user_id?: string | null;
};

type Campo = {
  header: string;
  value: (reserva: ReservaTransferExport, ctx: ExportContext) => unknown;
};

type ExportContext = {
  motoristas: MotoristaExport[];
  extrasPorReserva: Record<string, string[]>;
  numeroPorId: Map<string, number>;
  maxTrajetos: number;
  maxExtras: number;
};

const CAMPOS: Campo[] = [
  { header: "Nº reserva", value: (r) => r.numero_reserva },
  { header: "ID", value: (r) => r.id },
  { header: "Status", value: (r) => r.status },
  { header: "Status (rótulo)", value: (r) => labelReservaStatus(r.status) },
  { header: "Criada em", value: (r) => r.created_at },
  { header: "Atualizada em", value: (r) => r.updated_at },
  { header: "ID da conta", value: (r) => r.user_id },
  { header: "ID do cliente cadastrado", value: (r) => r.cadastro_cliente_id },
  { header: "ID da reserva par (ida/volta)", value: (r) => r.par_reserva_id },
  {
    header: "Nº da reserva par",
    value: (r, ctx) => (r.par_reserva_id ? ctx.numeroPorId.get(r.par_reserva_id) ?? "" : ""),
  },
  { header: "Nome completo", value: (r) => r.nome_completo },
  { header: "CPF/CNPJ", value: (r) => r.cpf_cnpj },
  { header: "E-mail", value: (r) => r.email },
  { header: "Telefone", value: (r) => r.telefone },
  { header: "Quem viaja", value: (r) => r.quem_viaja },
  { header: "Tipo de viagem", value: (r) => r.tipo_viagem },
  { header: "Perna da viagem", value: (r) => r.perna_viagem },
  { header: "Categoria do veículo", value: (r) => r.categoria_veiculo },
  {
    header: "Categoria do veículo (rótulo)",
    value: (r) => (r.categoria_veiculo ? labelCategoriaVeiculoTransfer(r.categoria_veiculo) : ""),
  },
  { header: "Observações", value: (r) => r.observacoes },
  { header: "Todas as observações", value: (r) => textoTodasObservacoes(r) },
  { header: "Formulário: Mensagem / Observações (ida)", value: (r) => observacaoDoFormulario(r).ida },
  { header: "Formulário: Mensagem / Observações (volta)", value: (r) => observacaoDoFormulario(r).volta },
  { header: "Formulário: Itinerário / Observações (por hora)", value: (r) => observacaoDoFormulario(r).itinerario },
  { header: "Formulário: Observações", value: (r) => observacaoDoFormulario(r).gerais },
  { header: "Método de pagamento", value: (r) => r.metodo_pagamento },
  { header: "Faturado", value: (r) => r.faturado },
  { header: "Esconder valores", value: (r) => r.esconder_valores },
  { header: "Embarque (ida)", value: (r) => r.ida_embarque },
  { header: "Desembarque (ida)", value: (r) => r.ida_desembarque },
  { header: "Data (ida)", value: (r) => r.ida_data },
  { header: "Hora (ida)", value: (r) => r.ida_hora },
  { header: "Passageiros (ida)", value: (r) => r.ida_passageiros },
  { header: "Cupom (ida)", value: (r) => r.ida_cupom },
  { header: "Mensagem (ida)", value: (r) => r.ida_mensagem },
  { header: "Embarque (volta)", value: (r) => r.volta_embarque },
  { header: "Desembarque (volta)", value: (r) => r.volta_desembarque },
  { header: "Data (volta)", value: (r) => r.volta_data },
  { header: "Hora (volta)", value: (r) => r.volta_hora },
  { header: "Passageiros (volta)", value: (r) => r.volta_passageiros },
  { header: "Cupom (volta)", value: (r) => r.volta_cupom },
  { header: "Mensagem (volta)", value: (r) => r.volta_mensagem },
  { header: "Endereço início (por hora)", value: (r) => r.por_hora_endereco_inicio },
  { header: "Ponto de encerramento (por hora)", value: (r) => r.por_hora_ponto_encerramento },
  { header: "Data (por hora)", value: (r) => r.por_hora_data },
  { header: "Hora (por hora)", value: (r) => r.por_hora_hora },
  { header: "Passageiros (por hora)", value: (r) => r.por_hora_passageiros },
  { header: "Quantidade de horas", value: (r) => r.por_hora_qtd_horas },
  { header: "Cupom (por hora)", value: (r) => r.por_hora_cupom },
  { header: "Itinerário (por hora)", value: (r) => r.por_hora_itinerario },
  { header: "ID do motorista", value: (r) => r.motorista_id },
  {
    header: "Motorista",
    value: (r, ctx) => nomeMotorista(r.motorista_id, ctx.motoristas),
  },
  { header: "ID do veículo", value: (r) => r.veiculo_id },
  { header: "Valor base", value: (r) => r.valor_base },
  { header: "Desconto", value: (r) => r.desconto },
  { header: "Valor total", value: (r) => r.valor_total },
  { header: "Repasse do motorista", value: (r) => r.repasse_motorista },
];

/**
 * Textos como aparecem nas caixas do formulário.
 * Ida e volta gravada em duas linhas guarda a mensagem da volta em `ida_mensagem` da perna volta.
 * As colunas cruas do banco continuam no CSV; estas quatro não descartam texto.
 */
export function observacaoDoFormulario(r: ReservaTransferExport): {
  ida: string;
  volta: string;
  itinerario: string;
  gerais: string;
} {
  const tipo = (r.tipo_viagem ?? "").trim();
  const perna = (r.perna_viagem ?? "").trim().toLowerCase();
  const gerais = r.observacoes ?? "";
  const mensagemIda = r.ida_mensagem ?? "";
  const mensagemVolta = r.volta_mensagem ?? "";
  const itinerario = r.por_hora_itinerario ?? "";

  if (perna === "volta" && tipo !== "ida_volta" && tipo !== "por_hora") {
    if (mensagemIda && mensagemVolta) {
      return { ida: mensagemIda, volta: mensagemVolta, itinerario, gerais };
    }
    return { ida: "", volta: mensagemVolta || mensagemIda, itinerario, gerais };
  }
  return { ida: mensagemIda, volta: mensagemVolta, itinerario, gerais };
}

/** Junta cada caixa de texto preenchida, sem descartar a mensagem que ficou fora de Observações. */
export function textoTodasObservacoes(r: ReservaTransferExport): string {
  const form = observacaoDoFormulario(r);
  const partes: string[] = [];
  const corpos: string[] = [];
  const push = (titulo: string, texto: string | null | undefined) => {
    const corpo = (texto ?? "").replace(/\r\n/g, "\n").trim();
    if (!corpo || corpos.includes(corpo)) return;
    corpos.push(corpo);
    partes.push(`${titulo}\n${corpo}`);
  };
  push("Mensagem / Observações (ida)", form.ida);
  push("Mensagem / Observações (volta)", form.volta);
  push("Itinerário / Observações", form.itinerario);
  push("Observações", form.gerais);
  push("Mensagem (ida)", r.ida_mensagem);
  push("Mensagem (volta)", r.volta_mensagem);
  push("Itinerário (por hora)", r.por_hora_itinerario);
  push("Observações", r.observacoes);
  return partes.join("\n\n");
}

/** O arquivo é a conta inteira. As datas do filtro entram no nome para identificar a tela de onde saiu. */
export function nomeArquivoReservasTransferCsv(dataDe: string, dataAte: string): string {
  const de = dataDe.trim();
  const ate = dataAte.trim();
  if (de && ate) return `reservas-transfer-todas-filtro-${de}_a_${ate}.csv`;
  if (de) return `reservas-transfer-todas-filtro-de-${de}.csv`;
  if (ate) return `reservas-transfer-todas-filtro-ate-${ate}.csv`;
  return "reservas-transfer-todas.csv";
}

function nomeMotorista(id: string | null | undefined, motoristas: MotoristaExport[]): string {
  const nome = resolveMotoristaNome(id, motoristas);
  return nome === "—" ? "" : nome;
}

function celula(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "boolean") return value ? "Sim" : "Não";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function linhaCsv(cells: string[]): string {
  return cells.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(";");
}

function camposDinamicos(ctx: ExportContext): Campo[] {
  const extras: Campo[] = [];
  for (let i = 0; i < ctx.maxExtras; i++) {
    const n = i + 1;
    extras.push(
      {
        header: `Motorista extra ${n} (ID)`,
        value: (r, c) => (c.extrasPorReserva[r.id] ?? [])[i] ?? "",
      },
      {
        header: `Motorista extra ${n}`,
        value: (r, c) => nomeMotorista((c.extrasPorReserva[r.id] ?? [])[i] ?? null, c.motoristas),
      },
    );
  }

  const trajetos: Campo[] = [];
  for (let i = 0; i < ctx.maxTrajetos; i++) {
    const n = i + 1;
    trajetos.push(
      { header: `Trajeto ${n} — embarque`, value: (r) => parseTrajetosTransfer(r.trajetos)[i]?.embarque ?? "" },
      { header: `Trajeto ${n} — desembarque`, value: (r) => parseTrajetosTransfer(r.trajetos)[i]?.desembarque ?? "" },
      { header: `Trajeto ${n} — data`, value: (r) => parseTrajetosTransfer(r.trajetos)[i]?.data ?? "" },
      { header: `Trajeto ${n} — hora`, value: (r) => parseTrajetosTransfer(r.trajetos)[i]?.hora ?? "" },
      { header: `Trajeto ${n} — passageiros`, value: (r) => parseTrajetosTransfer(r.trajetos)[i]?.passageiros ?? "" },
    );
  }

  trajetos.push({
    header: "Trajetos (JSON completo)",
    value: (r) => (r.trajetos == null ? "" : JSON.stringify(r.trajetos)),
  });

  return [...extras, ...trajetos];
}

/** CSV com separador `;` e BOM, para o Excel em português abrir cada campo numa coluna. */
export function buildReservasTransferCsv(
  reservas: ReservaTransferExport[],
  opts: { motoristas: MotoristaExport[]; extrasPorReserva: Record<string, string[]> },
): string {
  const numeroPorId = new Map(reservas.map((r) => [r.id, r.numero_reserva]));
  const ctx: ExportContext = {
    motoristas: opts.motoristas,
    extrasPorReserva: opts.extrasPorReserva,
    numeroPorId,
    maxTrajetos: reservas.reduce((max, r) => Math.max(max, parseTrajetosTransfer(r.trajetos).length), 0),
    maxExtras: reservas.reduce((max, r) => Math.max(max, (opts.extrasPorReserva[r.id] ?? []).length), 0),
  };
  const campos = [...CAMPOS, ...camposDinamicos(ctx)];
  const header = linhaCsv(campos.map((c) => c.header));
  const rows = reservas.map((reserva) => linhaCsv(campos.map((c) => celula(c.value(reserva, ctx)))));
  return `\uFEFF${[header, ...rows].join("\r\n")}`;
}

export function downloadReservasTransferCsv(csv: string, filename: string) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
