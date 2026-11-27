import { describe, expect, it } from "vitest";
import { buildReservasTransferCsv, type ReservaTransferExport } from "@/lib/exportReservasTransferCsv";

function reserva(partial: Partial<ReservaTransferExport> & Pick<ReservaTransferExport, "id" | "numero_reserva">): ReservaTransferExport {
  return {
    cadastro_cliente_id: null,
    categoria_veiculo: null,
    trajetos: [],
    cpf_cnpj: "",
    created_at: "2026-11-01T12:00:00.000Z",
    desconto: 0,
    email: "",
    esconder_valores: false,
    faturado: false,
    ida_cupom: null,
    ida_data: null,
    ida_desembarque: null,
    ida_embarque: null,
    ida_hora: null,
    ida_mensagem: null,
    ida_passageiros: null,
    metodo_pagamento: null,
    motorista_id: null,
    nome_completo: "",
    observacoes: null,
    par_reserva_id: null,
    perna_viagem: null,
    por_hora_cupom: null,
    por_hora_data: null,
    por_hora_endereco_inicio: null,
    por_hora_hora: null,
    por_hora_itinerario: null,
    por_hora_passageiros: null,
    por_hora_ponto_encerramento: null,
    por_hora_qtd_horas: null,
    quem_viaja: "cliente",
    repasse_motorista: null,
    status: "pendente",
    telefone: "",
    tipo_viagem: "ida",
    updated_at: "2026-11-01T12:00:00.000Z",
    user_id: "conta-1",
    valor_base: 0,
    valor_total: 0,
    veiculo_id: null,
    volta_cupom: null,
    volta_data: null,
    volta_desembarque: null,
    volta_embarque: null,
    volta_hora: null,
    volta_mensagem: null,
    volta_passageiros: null,
    ...partial,
  };
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted && ch === '"' && line[i + 1] === '"') {
      current += '"';
      i++;
      continue;
    }
    if (ch === '"') {
      quoted = !quoted;
      continue;
    }
    if (ch === ";" && !quoted) {
      cells.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current);
  return cells;
}

describe("buildReservasTransferCsv", () => {
  it("coloca cada campo da reserva numa coluna, com trajetos e motorista extra", () => {
    const ida = reserva({
      id: "ida-1",
      numero_reserva: 10,
      nome_completo: 'Ana "Silva"',
      observacoes: "voo 123; terminal 2",
      status: "confirmada",
      faturado: true,
      categoria_veiculo: "sedan",
      ida_embarque: "Aeroporto",
      ida_desembarque: "Hotel",
      ida_data: "2026-12-01",
      valor_total: 180.5,
      motorista_id: "portal-1",
      par_reserva_id: "volta-1",
      trajetos: [
        { embarque: "A", desembarque: "B", data: "2026-12-01", hora: "08:00", passageiros: 2 },
        { embarque: "B", desembarque: "C", data: "2026-12-01", hora: "10:00", passageiros: 2 },
      ],
    });
    const volta = reserva({ id: "volta-1", numero_reserva: 11, par_reserva_id: "ida-1", perna_viagem: "volta" });

    const csv = buildReservasTransferCsv([ida, volta], {
      motoristas: [
        { id: "ficha-1", nome: "João Motorista", portal_auth_user_id: "portal-1" },
        { id: "ficha-extra", nome: "Motorista extra" },
      ],
      extrasPorReserva: { "ida-1": ["ficha-extra"] },
    });

    expect(csv.startsWith("\uFEFF")).toBe(true);
    const linhas = csv.replace(/^\uFEFF/, "").split("\r\n").map(splitCsvLine);
    const header = linhas[0];
    expect(header).toContain("Nome completo");
    expect(header).toContain("Valor total");
    expect(header).toContain("Motorista");
    expect(header).toContain("Motorista extra 1");
    expect(header).toContain("Trajeto 1 — embarque");
    expect(header).toContain("Trajeto 2 — desembarque");
    expect(header).toContain("Trajetos (JSON completo)");
    expect(header).toContain("Nº da reserva par");

    const cells = linhas[1];
    expect(cells[header.indexOf("Nome completo")]).toBe('Ana "Silva"');
    expect(cells[header.indexOf("Motorista")]).toBe("João Motorista");
    expect(cells[header.indexOf("Motorista extra 1")]).toBe("Motorista extra");
    expect(cells[header.indexOf("Trajeto 2 — desembarque")]).toBe("C");
    expect(cells[header.indexOf("Nº da reserva par")]).toBe("11");
    expect(cells[header.indexOf("Faturado")]).toBe("Sim");
    expect(cells[header.indexOf("Observações")]).toBe("voo 123; terminal 2");
    expect(cells[header.indexOf("Valor total")]).toBe("180.5");
    expect(linhas).toHaveLength(3);
    expect(cells).toHaveLength(header.length);
    expect(linhas[2]).toHaveLength(header.length);
  });
});
