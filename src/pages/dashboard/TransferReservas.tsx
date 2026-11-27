import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Plus, RefreshCw, Filter, X, Download } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { purgeR2Record } from "@/lib/r2Registro";
import { toast } from "sonner";
import CriarReservaTransferDialog from "@/components/transfer/CriarReservaTransferDialog";
import DetalhesReservaTransferSheet from "@/components/reservas/DetalhesReservaTransferSheet";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { generateTransferPDF, getTransferReservaPdfBase64 } from "@/lib/pdfGenerator";
import ComunicarDialog from "@/components/comunicar/ComunicarDialog";
import { Tables } from "@/integrations/supabase/types";
import { ConfirmDeleteDialog } from "@/components/ConfirmDeleteDialog";
import { badgeToneReservaStatus, labelReservaStatus, RESERVA_STATUS_OPTIONS } from "@/lib/reservaStatus";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatDbCalendarDatePtBr, toAgendaDayKey } from "@/lib/painelAgendaReservas";
import { useConfiguracoes } from "@/contexts/ConfiguracoesContext";
import { mostrarValorReserva } from "@/lib/valorReservaJanela";
import { parseTrajetosTransfer } from "@/lib/transferTrajetos";
import { useUserPlan } from "@/hooks/useUserPlan";
import { freePlanLockedReservaIdsByCreationDay } from "@/lib/freePlanLocks";
import { cn } from "@/lib/utils";
import { usePainelListPagination } from "@/hooks/usePainelListPagination";
import { PainelPaginationBar } from "@/components/painel/PainelPaginationBar";
import { buildTransferDadosComunicarCliente } from "@/lib/comunicarReservaCliente";
import { fetchAllSupabasePages } from "@/lib/supabaseFetchAll";
import { abrevCategoriaVeiculoTransfer, labelCategoriaVeiculoTransfer } from "@/lib/categoriaVeiculoTransfer";
import { formatTransferTipoViagemExibicao } from "@/lib/transferPernaViagem";
import { motoristaAssignValue, motoristaMatchesAssignment, resolveMotoristaNome } from "@/lib/motoristaReservaAssign";
import { listExtrasDoOperador } from "@/lib/reservaMotoristasExtra";
import ReservaListaAcoes from "@/components/reservas/ReservaListaAcoes";
import { buildReservasTransferCsv, downloadReservasTransferCsv, nomeArquivoReservasTransferCsv } from "@/lib/exportReservasTransferCsv";

type Reserva = Tables<"reservas_transfer">;

function transferPrimaryDayKey(r: Reserva): string | null {
  if (r.tipo_viagem === "por_hora") return toAgendaDayKey(r.por_hora_data) ?? toAgendaDayKey(r.ida_data);
  return toAgendaDayKey(r.ida_data);
}

function datasDaReserva(r: Reserva): string[] {
  return [
    toAgendaDayKey(r.ida_data),
    toAgendaDayKey(r.volta_data),
    toAgendaDayKey(r.por_hora_data),
    ...parseTrajetosTransfer(r.trajetos).map((t) => toAgendaDayKey(t.data)),
  ].filter((dia): dia is string => Boolean(dia));
}

/** A reserva entra se alguma data dela cai no intervalo. Sem data nenhuma, ela permanece na lista. */
function reservaEntraNoFiltroDeData(r: Reserva, dataDe: string, dataAte: string): boolean {
  if (!dataDe && !dataAte) return true;
  const datas = datasDaReserva(r);
  if (datas.length === 0) return true;
  return datas.some((dia) => {
    if (dataDe && dia < dataDe) return false;
    if (dataAte && dia > dataAte) return false;
    return true;
  });
}

function transferDisplayDateCell(r: Reserva): string {
  if (r.tipo_viagem === "por_hora") return formatDbCalendarDatePtBr(r.por_hora_data ?? r.ida_data);
  return formatDbCalendarDatePtBr(r.ida_data);
}

function valorDaLinha(r: Reserva, financeiroBloqueado: boolean): string {
  const datas = [
    r.ida_data,
    r.volta_data,
    r.por_hora_data,
    ...parseTrajetosTransfer((r as { trajetos?: unknown }).trajetos).map((t) => t.data),
  ];
  if (!mostrarValorReserva(financeiroBloqueado, datas)) return "—";
  return Number(r.valor_total).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export default function TransferReservasPage() {
  const { plano, loading: planLoading } = useUserPlan();
  const { config } = useConfiguracoes();
  const financeiroBloqueado = config.financeiro_bloqueado === true;
  const [dialogOpen, setDialogOpen] = useState(false);
  const [reservaEdicao, setReservaEdicao] = useState<Reserva | null>(null);
  const [reservas, setReservas] = useState<Reserva[]>([]);
  const [motoristasOpts, setMotoristasOpts] = useState<{ id: string; nome: string; portal_auth_user_id?: string | null }[]>([]);
  const [extrasPorReserva, setExtrasPorReserva] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Reserva | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [comunicarOpen, setComunicarOpen] = useState(false);
  const [comunicarLinha, setComunicarLinha] = useState<Reserva | null>(null);
  const [comunicarPayload, setComunicarPayload] = useState<Record<string, unknown> | null>(null);
  const comunicarSeq = useRef(0);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);

  const [filterDataDe, setFilterDataDe] = useState("");
  const [filterDataAte, setFilterDataAte] = useState("");
  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [filterMotorista, setFilterMotorista] = useState<string>("all");
  const [filterFaturado, setFilterFaturado] = useState<string>("all");
  const [filterSearch, setFilterSearch] = useState("");

  const fetchAll = useCallback(async () => {
    setLoading(true);
    const { data: auth } = await supabase.auth.getUser();
    const uid = auth.user?.id;
    if (!uid) {
      setReservas([]);
      setMotoristasOpts([]);
      setExtrasPorReserva({});
      setLoading(false);
      return;
    }

    const [res, mot] = await Promise.all([
      fetchAllSupabasePages((from, to) =>
        supabase
          .from("reservas_transfer")
          .select("*")
          .order("created_at", { ascending: false })
          .range(from, to),
      ),
      supabase
        .from("solicitacoes_motoristas")
        .select("id, nome, portal_auth_user_id")
        .eq("user_id", uid)
        .eq("status", "cadastrado"),
    ]);

    if (res.error) {
      toast.error(`Erro ao carregar reservas: ${res.error}`);
      setReservas([]);
    } else setReservas((res.data as Reserva[]) || []);

    const extraRows = await listExtrasDoOperador("transfer", uid);
    const extraMap: Record<string, string[]> = {};
    for (const row of extraRows) {
      extraMap[row.reserva_id] = [...(extraMap[row.reserva_id] ?? []), row.motorista_id];
    }
    setExtrasPorReserva(extraMap);

    if (!mot.error && mot.data) {
      setMotoristasOpts(
        (mot.data as { id: string; portal_auth_user_id: string | null; nome: string }[]).map((m) => ({
          id: m.id,
          nome: m.nome,
          portal_auth_user_id: m.portal_auth_user_id,
        })),
      );
    } else {
      setMotoristasOpts([]);
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  const motoristaNome = useCallback(
    (motoristaId: string | null, reservaId?: string) => {
      const extras = reservaId ? extrasPorReserva[reservaId] ?? [] : [];
      const nomes = [motoristaId, ...extras]
        .map((id) => resolveMotoristaNome(id, motoristasOpts))
        .filter((nome, index, all) => nome !== "—" && all.indexOf(nome) === index);
      return nomes.length > 0 ? nomes.join(", ") : "—";
    },
    [motoristasOpts, extrasPorReserva],
  );

  const reservasFiltradas = useMemo(() => {
    const q = filterSearch.trim().toLowerCase();
    return reservas.filter((r) => {
      if (filterStatus !== "all" && (r.status ?? "").trim() !== filterStatus) return false;
      if (filterMotorista !== "all") {
        const mid = (r.motorista_id ?? "").trim();
        if (filterMotorista === "__sem__") {
          if (mid !== "") return false;
        } else if (!motoristaMatchesAssignment(mid, { id: filterMotorista, portal_auth_user_id: filterMotorista })) {
          const chosen = motoristasOpts.find((m) => motoristaAssignValue(m) === filterMotorista || m.id === filterMotorista);
          const extras = extrasPorReserva[r.id] ?? [];
          const extraHit = extras.some((id) => !chosen || motoristaMatchesAssignment(id, chosen) || id === filterMotorista);
          if ((!chosen || !motoristaMatchesAssignment(mid, chosen)) && !extraHit) return false;
        }
      }
      if (filterFaturado === "sim" && !(r as { faturado?: boolean }).faturado) return false;
      if (filterFaturado === "nao" && (r as { faturado?: boolean }).faturado) return false;
      if (!reservaEntraNoFiltroDeData(r, filterDataDe, filterDataAte)) return false;
      if (q) {
        const blob = `${r.nome_completo ?? ""} ${r.telefone ?? ""} ${r.email ?? ""} ${r.numero_reserva ?? ""} ${labelCategoriaVeiculoTransfer(r.categoria_veiculo)} ${abrevCategoriaVeiculoTransfer(r.categoria_veiculo) ?? ""}`.toLowerCase();
        if (!blob.includes(q)) return false;
      }
      return true;
    });
  }, [reservas, filterDataDe, filterDataAte, filterStatus, filterMotorista, filterFaturado, filterSearch, motoristasOpts, extrasPorReserva]);

  const { slice: reservasPage, page, setPage, totalPages, totalItems } = usePainelListPagination(reservasFiltradas);

  const freeLockedReservaIds = useMemo(
    () => freePlanLockedReservaIdsByCreationDay(plano, reservas.map((r) => ({ id: r.id, created_at: r.created_at }))),
    [plano, reservas],
  );

  const limparFiltros = () => {
    setFilterDataDe("");
    setFilterDataAte("");
    setFilterStatus("all");
    setFilterMotorista("all");
    setFilterFaturado("all");
    setFilterSearch("");
  };

  const confirmDelete = async () => {
    if (!deleteId) return;
    setDeleteLoading(true);
    try {
      const { error } = await supabase.from("reservas_transfer").delete().eq("id", deleteId);
      if (error) toast.error("Erro ao excluir");
      else {
        try {
          await purgeR2Record("reservas_transfer", deleteId);
        } catch (e) {
          toast.warning(e instanceof Error ? e.message : "Reserva excluída, mas o arquivo na Cloudflare ficou.");
        }
        toast.success("Reserva excluída");
        setDeleteId(null);
        fetchAll();
      }
    } finally {
      setDeleteLoading(false);
    }
  };

  const handleComunicar = async (r: Reserva) => {
    const seq = ++comunicarSeq.current;
    try {
      const payload = await buildTransferDadosComunicarCliente(r);
      if (seq !== comunicarSeq.current) return;
      setComunicarLinha(r);
      setComunicarPayload(payload);
      setComunicarOpen(true);
    } catch {
      if (seq !== comunicarSeq.current) return;
      toast.error("Erro ao preparar dados para comunicação.");
    }
  };

  const handleDownload = async (r: Reserva) => {
    toast.info("Gerando PDF...");
    await generateTransferPDF(r.id);
  };

  const exportarCsv = () => {
    if (reservas.length === 0) {
      toast.error("Não há reservas para exportar.");
      return;
    }
    const csv = buildReservasTransferCsv(reservas, { motoristas: motoristasOpts, extrasPorReserva });
    const arquivo = nomeArquivoReservasTransferCsv(filterDataDe, filterDataAte);
    downloadReservasTransferCsv(csv, arquivo);
    const foraDaTela = reservas.length - reservasFiltradas.length;
    toast.success(
      foraDaTela > 0
        ? `${reservas.length} reserva(s) exportadas, a conta inteira. ${foraDaTela} não apareciam na tela por causa do filtro.`
        : `${reservas.length} reserva(s) exportadas, a conta inteira.`,
    );
  };

  const filtrosAtivos =
    filterDataDe !== "" ||
    filterDataAte !== "" ||
    filterStatus !== "all" ||
    filterMotorista !== "all" ||
    filterFaturado !== "all" ||
    filterSearch.trim() !== "";

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-foreground">Reservas</h1>
          <p className="text-pretty break-words text-muted-foreground">
            Transfer ({reservasFiltradas.length}
            {filtrosAtivos ? ` de ${reservas.length}` : ""})
            {!planLoading && freeLockedReservaIds.size > 0 ? (
              <span className="mt-1 block text-xs text-muted-foreground sm:ml-2 sm:mt-0 sm:inline">
                · {freeLockedReservaIds.size} reserva(s) acima do limite diário do plano FREE (visíveis, só leitura nas ações)
              </span>
            ) : null}
          </p>
        </div>
        <div className="flex w-full shrink-0 flex-wrap gap-2 sm:w-auto sm:justify-end">
          <Button variant="outline" size="icon" className="h-10 w-10 shrink-0 sm:h-9 sm:w-9" onClick={fetchAll} aria-label="Atualizar lista">
            <RefreshCw className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="outline"
            className="min-h-10 flex-1 sm:min-h-9 sm:flex-initial"
            onClick={exportarCsv}
            disabled={loading || reservas.length === 0}
          >
            <Download className="mr-2 h-4 w-4 shrink-0" /> Exportar CSV
          </Button>
          <Button
            className="min-h-10 flex-1 bg-primary px-4 text-primary-foreground sm:min-h-9 sm:flex-initial"
            onClick={() => {
              setReservaEdicao(null);
              setDialogOpen(true);
            }}
          >
            <Plus className="mr-2 h-4 w-4 shrink-0" /> Criar Reserva
          </Button>
        </div>
      </div>

      <div className="rounded-xl border border-border bg-card p-4 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Filter className="h-4 w-4 text-[#FF6600]" />
          <span className="text-sm font-medium text-foreground">Filtros</span>
          {filtrosAtivos ? (
            <Button type="button" variant="ghost" size="sm" className="h-8 text-muted-foreground" onClick={limparFiltros}>
              <X className="h-3.5 w-3.5 mr-1" />
              Limpar
            </Button>
          ) : null}
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">Data (de)</Label>
            <Input type="date" value={filterDataDe} onChange={(e) => setFilterDataDe(e.target.value)} className="h-9" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">Data (até)</Label>
            <Input type="date" value={filterDataAte} onChange={(e) => setFilterDataAte(e.target.value)} className="h-9" />
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">Estado</Label>
            <Select value={filterStatus} onValueChange={setFilterStatus}>
              <SelectTrigger className="h-9">
                <SelectValue placeholder="Todos" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os estados</SelectItem>
                {RESERVA_STATUS_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">Motorista</Label>
            <Select value={filterMotorista} onValueChange={setFilterMotorista}>
              <SelectTrigger className="h-9">
                <SelectValue placeholder="Todos" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="__sem__">Sem motorista</SelectItem>
                {motoristasOpts.map((m) => (
                  <SelectItem key={m.id} value={motoristaAssignValue(m)}>
                    {m.nome}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">Faturado</Label>
            <Select value={filterFaturado} onValueChange={setFilterFaturado}>
              <SelectTrigger className="h-9">
                <SelectValue placeholder="Todos" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos</SelectItem>
                <SelectItem value="sim">Sim — faturado</SelectItem>
                <SelectItem value="nao">Não — não faturado</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 sm:col-span-2 xl:col-span-1">
            <Label className="text-xs text-muted-foreground">Cliente / contacto / nº</Label>
            <Input
              placeholder="Pesquisar…"
              value={filterSearch}
              onChange={(e) => setFilterSearch(e.target.value)}
              className="h-9"
            />
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-border bg-card overflow-hidden">
        {loading ? (
          <p className="text-sm text-muted-foreground p-6">Carregando...</p>
        ) : reservasFiltradas.length === 0 ? (
          <p className="text-sm text-muted-foreground p-6">
            {reservas.length === 0 ? "Nenhuma reserva encontrada." : "Nenhuma reserva corresponde aos filtros."}
          </p>
        ) : (
          <div className="p-0">
            <div className="divide-y divide-border md:hidden">
              {reservasPage.map((r) => {
                const rowLocked = !planLoading && freeLockedReservaIds.has(r.id);
                return (
                  <article key={r.id} className={cn("space-y-2 p-3", rowLocked && "bg-muted/30")}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className={cn("truncate font-medium", rowLocked && "opacity-60")}>{r.nome_completo}</p>
                        <p className={cn("text-xs text-muted-foreground", rowLocked && "opacity-60")}>
                          #{r.numero_reserva} · {r.telefone}
                        </p>
                      </div>
                      <Badge variant={badgeToneReservaStatus(r.status)} className={cn("shrink-0", rowLocked && "opacity-60")}>
                        {labelReservaStatus(r.status)}
                      </Badge>
                    </div>
                    <p className={cn("text-sm break-words text-muted-foreground", rowLocked && "opacity-60")}>
                      {r.ida_embarque && r.ida_desembarque ? `${r.ida_embarque} → ${r.ida_desembarque}` : "—"}
                    </p>
                    <div className={cn("flex flex-wrap items-center gap-1", rowLocked && "opacity-60")}>
                      <Badge variant="secondary">{formatTransferTipoViagemExibicao(r.tipo_viagem, r.perna_viagem)}</Badge>
                      {r.perna_viagem === "ida" || r.perna_viagem === "volta" ? (
                        <Badge variant="outline" className="border-[#FF6600]/60 text-[#FF6600]">
                          {r.perna_viagem === "volta" ? "VOLTA" : "IDA"}
                        </Badge>
                      ) : null}
                      {(r as { faturado?: boolean }).faturado ? (
                        <Badge variant="outline" className="border-amber-500/50 text-amber-600 dark:text-amber-400">
                          Faturado
                        </Badge>
                      ) : null}
                      <span className="text-xs text-muted-foreground">{transferDisplayDateCell(r)}</span>
                      <span className="text-sm font-semibold">{valorDaLinha(r, financeiroBloqueado)}</span>
                    </div>
                    <ReservaListaAcoes
                      locked={rowLocked}
                      onEdit={() => {
                        setReservaEdicao(r);
                        setDialogOpen(true);
                      }}
                      onView={() => {
                        setSelected(r);
                        setSheetOpen(true);
                      }}
                      onComunicar={() => void handleComunicar(r)}
                      onDownload={() => handleDownload(r)}
                      onDelete={() => setDeleteId(r.id)}
                    />
                  </article>
                );
              })}
            </div>
            <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nº</TableHead>
                  <TableHead>Cliente</TableHead>
                  <TableHead>Contato</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead>Categoria</TableHead>
                  <TableHead>Trajeto</TableHead>
                  <TableHead>Data</TableHead>
                  <TableHead>Motorista</TableHead>
                  <TableHead>Valor</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="whitespace-nowrap text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
              {reservasPage.map((r) => {
                const rowLocked = !planLoading && freeLockedReservaIds.has(r.id);
                return (
                <TableRow key={r.id} className={cn(rowLocked && "bg-muted/30")}>
                  <TableCell className={cn("font-mono text-sm text-muted-foreground", rowLocked && "opacity-60")}>#{r.numero_reserva}</TableCell>
                  <TableCell className={cn("font-medium", rowLocked && "opacity-60")}>{r.nome_completo}</TableCell>
                  <TableCell className={cn(rowLocked && "opacity-60")}>
                    <div className="text-sm">{r.telefone}</div>
                    <div className="text-xs text-muted-foreground">{r.email}</div>
                  </TableCell>
                  <TableCell className={cn(rowLocked && "opacity-60")}>
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge variant="secondary">
                        {formatTransferTipoViagemExibicao(r.tipo_viagem, r.perna_viagem)}
                      </Badge>
                      {r.perna_viagem === "ida" || r.perna_viagem === "volta" ? (
                        <Badge
                          variant="outline"
                          className="border-[#FF6600]/60 text-[#FF6600] dark:border-[#FF6600]/50 dark:text-[#FF6600]"
                        >
                          {r.perna_viagem === "volta" ? "VOLTA" : "IDA"}
                        </Badge>
                      ) : null}
                      {(r as { faturado?: boolean }).faturado ? (
                        <Badge variant="outline" className="border-amber-500/50 text-amber-600 dark:text-amber-400">
                          Faturado
                        </Badge>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className={cn(rowLocked && "opacity-60")}>
                    {r.categoria_veiculo ? (
                      <Badge variant="outline" title={labelCategoriaVeiculoTransfer(r.categoria_veiculo)}>
                        {abrevCategoriaVeiculoTransfer(r.categoria_veiculo) ?? labelCategoriaVeiculoTransfer(r.categoria_veiculo)}
                      </Badge>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell className={cn("max-w-[200px] truncate text-sm", rowLocked && "opacity-60")}>
                    {r.ida_embarque && r.ida_desembarque ? `${r.ida_embarque} → ${r.ida_desembarque}` : "—"}
                  </TableCell>
                  <TableCell className={cn("text-sm", rowLocked && "opacity-60")}>{transferDisplayDateCell(r)}</TableCell>
                  <TableCell className={cn("max-w-[140px] truncate text-sm text-muted-foreground", rowLocked && "opacity-60")}>
                    {motoristaNome(r.motorista_id, r.id)}
                  </TableCell>
                  <TableCell className={cn("font-semibold", rowLocked && "opacity-60")}>
                    {valorDaLinha(r, financeiroBloqueado)}
                  </TableCell>
                  <TableCell className={cn(rowLocked && "opacity-60")}>
                    <Badge variant={badgeToneReservaStatus(r.status)}>{labelReservaStatus(r.status)}</Badge>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right">
                    <ReservaListaAcoes
                      locked={rowLocked}
                      onEdit={() => {
                        setReservaEdicao(r);
                        setDialogOpen(true);
                      }}
                      onView={() => {
                        setSelected(r);
                        setSheetOpen(true);
                      }}
                      onComunicar={() => void handleComunicar(r)}
                      onDownload={() => handleDownload(r)}
                      onDelete={() => setDeleteId(r.id)}
                    />
                  </TableCell>
                </TableRow>
                );
              })}
            </TableBody>
          </Table>
            </div>
          <div className="px-4 pb-4">
            <PainelPaginationBar page={page} totalPages={totalPages} totalItems={totalItems} onPageChange={setPage} />
          </div>
        </div>
        )}
      </div>

      <CriarReservaTransferDialog
        open={dialogOpen}
        onOpenChange={(o) => {
          setDialogOpen(o);
          if (!o) setReservaEdicao(null);
        }}
        onCreated={fetchAll}
        reservaEdicao={reservaEdicao}
      />

      <DetalhesReservaTransferSheet
        reserva={selected}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        onComunicar={handleComunicar}
        onDownload={handleDownload}
      />

      <ConfirmDeleteDialog
        open={deleteId !== null}
        onOpenChange={(o) => !o && setDeleteId(null)}
        title="Excluir reserva de transfer?"
        description="Esta ação remove permanentemente a reserva do sistema. Deseja continuar?"
        onConfirm={confirmDelete}
        loading={deleteLoading}
      />

      {comunicarLinha && comunicarPayload && (
        <ComunicarDialog
          key={comunicarLinha.id}
          open={comunicarOpen}
          onOpenChange={(o) => {
            setComunicarOpen(o);
            if (!o) {
              setComunicarLinha(null);
              setComunicarPayload(null);
            }
          }}
          dados={comunicarPayload}
          telefone={
            typeof comunicarPayload.telefone === "string" && comunicarPayload.telefone.trim() !== ""
              ? comunicarPayload.telefone
              : comunicarLinha.telefone
          }
          titulo="Comunicar — Reserva Transfer"
          onGerarPDF={() => generateTransferPDF(comunicarLinha.id)}
          webhookTipo="transfer_reserva"
          getConfirmacaoReservaPdfBase64={() => getTransferReservaPdfBase64(comunicarLinha.id)}
        />
      )}
    </div>
  );
}
