"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, FileText, ImagePlus, Plus, ScanLine, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, ModalContent } from "@/components/ui/modal";
import { Spinner } from "@/components/ui/misc";
import { importInvoiceItemsAction, type ImportItem, type ImportResult } from "@/app/admin/produtos/import-actions";
import { addImageUrlAction } from "@/app/admin/actions";
import { uploadToStorage } from "@/lib/admin-upload";
import { computeMargins } from "@/lib/pricing-math";
import { resizeImageForUpload } from "@/lib/image-resize";
import { formatBRL, parseMoney } from "@/lib/format";
import { guessColorHex } from "@/lib/color-names";
import type { ExistingProduct, ScanItemResult, ScanResponse } from "@/lib/invoice-types";
import type { CategoryKind, PricingSettings } from "@/lib/types";
import { cn } from "@/lib/utils";

type CategoryOption = { id: string; name: string; kind: CategoryKind };

const MAX_IMAGE_MB = 10;
const MAX_IMAGES_PER_ROW = 8;

/** colorKey: de qual variação de cor é a foto (null = vale para o produto todo) */
type RowImage = { id: string; file: File; url: string; colorKey: string | null };
type ColorRow = { key: string; color: string; hex: string; quantity: string };

type Row = {
  key: string;
  include: boolean;
  mode: "new" | "restock";
  name: string;
  quantity: string;
  cost: string;
  price: string;
  size: string;
  color: string;
  /** variações de cor (vazio = produto sem variação, usa `color` e `quantity`) */
  colors: ColorRow[];
  categoryId: string;
  productId: string;
  variantId: string;
  suggestedPrice: number | null;
  /** fotos escolhidas (já redimensionadas) — sobem depois que o produto é criado */
  images: RowImage[];
  imgBusy: boolean;
};

const SELECT =
  "h-10 w-full rounded-xl border border-border bg-surface px-2.5 text-sm outline-none focus:border-primary";

let seq = 0;
const newKey = () => `r${++seq}`;
const money = (n: number) => String(n).replace(".", ",");

function rowFromScan(it: ScanItemResult, categories: CategoryOption[]): Row {
  const cat = it.kind ? categories.find((c) => c.kind === it.kind) : undefined;
  return {
    key: newKey(),
    include: true,
    mode: it.match ? "restock" : "new",
    name: it.name,
    quantity: String(it.quantity),
    cost: money(it.unitCost),
    price: it.suggestedPrice != null ? money(it.suggestedPrice) : "",
    size: it.size ?? "",
    color: it.color ?? "",
    colors: [],
    categoryId: cat?.id ?? "",
    productId: it.match?.productId ?? "",
    variantId: it.match?.variantId ?? "",
    suggestedPrice: it.suggestedPrice,
    images: [],
    imgBusy: false,
  };
}

const blankRow = (): Row => ({
  key: newKey(),
  include: true,
  mode: "new",
  name: "",
  quantity: "1",
  cost: "",
  price: "",
  size: "",
  color: "",
  colors: [],
  categoryId: "",
  productId: "",
  variantId: "",
  suggestedPrice: null,
  images: [],
  imgBusy: false,
});

const newColor = (color = "", quantity = "1"): ColorRow => ({ key: newKey(), color, hex: "", quantity });

/** Quantidade total da linha: soma das cores quando há variação. */
function rowQuantity(r: Row): number {
  if (r.mode === "new" && r.colors.length > 0) return r.colors.reduce((n, c) => n + Math.round(parseMoney(c.quantity) ?? 0), 0);
  return Math.round(parseMoney(r.quantity) ?? 0);
}

/** A nota costuma trazer uma linha por cor: junta as de mesmo nome, tamanho e custo num produto só. */
function groupColorLines(rows: Row[]): Row[] {
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const id = r.mode === "new" && r.color.trim() ? [r.name, r.size, r.cost].join("|").toLowerCase() : r.key;
    groups.set(id, [...(groups.get(id) ?? []), r]);
  }
  return [...groups.values()].map((same) => {
    if (same.length === 1) return same[0];
    const colors: ColorRow[] = [];
    for (const r of same) {
      const found = colors.find((c) => c.color.toLowerCase() === r.color.trim().toLowerCase());
      if (found) found.quantity = String(Number(found.quantity) + Number(r.quantity));
      else colors.push(newColor(r.color.trim(), r.quantity));
    }
    return { ...same[0], color: "", colors };
  });
}

const fmtPct = (n: number) => `${n.toFixed(1).replace(".", ",")}%`;

/** Custo, preço e quantidade que a linha vai efetivamente usar (null se faltar algo pra calcular margem). */
function rowEconomics(r: Row, existing: ExistingProduct[]): { cost: number; price: number; qty: number } | null {
  const cost = parseMoney(r.cost);
  const qty = rowQuantity(r);
  if (cost == null || cost <= 0) return null;
  if (r.mode === "new") {
    const price = parseMoney(r.price);
    return price != null && price > 0 ? { cost, price, qty } : null;
  }
  const price = existing.find((p) => p.id === r.productId)?.variants.find((v) => v.id === r.variantId)?.price;
  return price != null && price > 0 ? { cost, price, qty } : null;
}

/** Margem que está sendo trabalhada naquele item, com as mesmas contas da página de Precificação. */
function MarginInfo({ cost, price, pricing, prefix }: { cost: number; price: number; pricing: PricingSettings; prefix?: string }) {
  const m = computeMargins(cost, price, pricing);
  if (m.contribPct == null || m.contribValue == null || m.grossPct == null) return null;
  const target = pricing.targetMarginPercent;
  const tone = m.contribPct < 0 ? "text-danger" : m.contribPct < target ? "text-warning" : "text-success";
  return (
    <p className="col-span-full text-[11px] text-muted">
      {prefix}
      <span title="Contribuição = o que sobra do preço depois do custo, embalagem, taxa do Mercado Pago e imposto">
        Margem de contribuição{" "}
        <span className={cn("font-semibold", tone)}>
          {fmtPct(m.contribPct)} ({formatBRL(m.contribValue)}/un)
        </span>
      </span>{" "}
      · meta {fmtPct(target)} · bruta {fmtPct(m.grossPct)}
      {m.markup != null && <> · preço = {m.markup.toFixed(1).replace(".", ",")}x o custo</>}
      {m.contribPct < 0 && <span className="font-semibold text-danger"> — venderia no prejuízo</span>}
    </p>
  );
}

/**
 * Cadastro de produtos por nota: lê a foto/PDF da nota com IA, mostra os itens (nome, quantidade,
 * custo, preço sugerido) pra você conferir e cadastra tudo de uma vez — produto novo (rascunho) ou
 * soma ao estoque de um produto que já existe.
 */
export function InvoiceImportDialog({
  categories,
  existing,
  pricing,
  variant = "outline",
}: {
  categories: CategoryOption[];
  existing: ExistingProduct[];
  pricing: PricingSettings;
  variant?: "outline" | "primary";
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const imgInputRef = useRef<HTMLInputElement>(null);
  const imgTargetRef = useRef<{ row: string; color: string | null }>({ row: "", color: null });
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"pick" | "scanning" | "review" | "saving" | "done">("pick");
  const [rows, setRows] = useState<Row[]>([]);
  const [info, setInfo] = useState<{ supplier: string | null; date: string | null; message: string | null }>({
    supplier: null,
    date: null,
    message: null,
  });
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<ImportResult[]>([]);
  const [progress, setProgress] = useState<string | null>(null);
  const [imageNotes, setImageNotes] = useState<Record<number, { text: string; ok: boolean }>>({});

  const revokeRows = (list: Row[]) => list.forEach((r) => r.images.forEach((im) => URL.revokeObjectURL(im.url)));

  function reset() {
    revokeRows(rows);
    setProgress(null);
    setImageNotes({});
    setStep("pick");
    setRows([]);
    setInfo({ supplier: null, date: null, message: null });
    setError(null);
    setResults([]);
  }

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (!next) {
      if (step === "done") router.refresh();
      reset();
    }
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    setStep("scanning");
    try {
      const prepared = file.type === "application/pdf" ? file : await resizeImageForUpload(file, { maxDimension: 2400 });
      const body = new FormData();
      body.append("file", prepared);
      const res = await fetch("/api/admin/products/scan-invoice", { method: "POST", body });
      const json = (await res.json().catch(() => ({}))) as ScanResponse & { error?: string };
      if (!res.ok) throw new Error(json.error || "Falha ao ler a nota");
      setInfo({ supplier: json.supplier, date: json.invoiceDate, message: json.message ?? null });
      setRows(json.items.length > 0 ? groupColorLines(json.items.map((it) => rowFromScan(it, categories))) : [blankRow()]);
      setStep("review");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao ler a nota");
      setStep("pick");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const patch = (key: string, p: Partial<Row>) => setRows((cur) => cur.map((r) => (r.key === key ? { ...r, ...p } : r)));

  /** Item em branco no fim da lista; rola até ele e foca o nome. */
  function addManualRow() {
    const row = blankRow();
    setRows((cur) => [...cur, row]);
    requestAnimationFrame(() => {
      const el = document.getElementById(`inv-row-${row.key}`);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      el?.querySelector<HTMLInputElement>("input[type=text], input:not([type])")?.focus();
    });
  }

  function removeRow(key: string) {
    setRows((cur) => {
      const gone = cur.find((x) => x.key === key);
      if (gone) revokeRows([gone]);
      return cur.filter((x) => x.key !== key);
    });
  }

  /** Liga as variações: o que já estava em cor/quantidade vira a primeira linha. */
  function startColors(r: Row) {
    patch(r.key, { colors: [newColor(r.color, r.quantity), newColor()], color: "" });
  }

  function patchColor(rowKey: string, colorKey: string, p: Partial<ColorRow>) {
    setRows((cur) =>
      cur.map((r) => (r.key === rowKey ? { ...r, colors: r.colors.map((c) => (c.key === colorKey ? { ...c, ...p } : c)) } : r)),
    );
  }

  /** Remove uma cor (e as fotos dela). Sem nenhuma, a linha volta a ser um produto simples. */
  function removeColor(rowKey: string, colorKey: string) {
    setRows((cur) =>
      cur.map((r) => {
        if (r.key !== rowKey) return r;
        r.images.filter((im) => im.colorKey === colorKey).forEach((im) => URL.revokeObjectURL(im.url));
        const colors = r.colors.filter((c) => c.key !== colorKey);
        const last = r.colors.find((c) => c.key === colorKey);
        return {
          ...r,
          colors,
          images: r.images.filter((im) => im.colorKey !== colorKey),
          ...(colors.length === 0 && last ? { color: last.color, quantity: last.quantity } : {}),
        };
      }),
    );
  }

  function pickImages(row: string, color: string | null = null) {
    imgTargetRef.current = { row, color };
    imgInputRef.current?.click();
  }

  /** Redimensiona já na escolha (HEIC do iPhone vira JPEG) — assim a miniatura abre em qualquer navegador. */
  async function addImages(files: FileList | null) {
    const { row: key, color: colorKey } = imgTargetRef.current;
    if (imgInputRef.current) imgInputRef.current.value = "";
    if (!files?.length || !key) return;
    setError(null);
    patch(key, { imgBusy: true });
    const added: RowImage[] = [];
    let problem: string | null = null;
    for (const file of Array.from(files)) {
      if (file.size > MAX_IMAGE_MB * 1024 * 1024) {
        problem = `"${file.name}" passa de ${MAX_IMAGE_MB} MB. Reduza a imagem.`;
        continue;
      }
      try {
        const prepared = await resizeImageForUpload(file);
        added.push({ id: newKey(), file: prepared, url: URL.createObjectURL(prepared), colorKey });
      } catch {
        problem = `Não consegui abrir "${file.name}".`;
      }
    }
    setRows((cur) =>
      cur.map((r) => {
        if (r.key !== key) return r;
        const room = Math.max(0, MAX_IMAGES_PER_ROW - r.images.filter((im) => im.colorKey === colorKey).length);
        added.slice(room).forEach((im) => URL.revokeObjectURL(im.url));
        return { ...r, images: [...r.images, ...added.slice(0, room)], imgBusy: false };
      }),
    );
    if (problem) setError(problem);
  }

  function removeImage(key: string, id: string) {
    setRows((cur) =>
      cur.map((r) => {
        if (r.key !== key) return r;
        const gone = r.images.find((im) => im.id === id);
        if (gone) URL.revokeObjectURL(gone.url);
        return { ...r, images: r.images.filter((im) => im.id !== id) };
      }),
    );
  }

  function buildPayload(): { items: ImportItem[]; sources: Row[]; problem: string | null } {
    const items: ImportItem[] = [];
    const sources: Row[] = [];
    for (const r of rows.filter((x) => x.include)) {
      const qty = r.mode === "new" && r.colors.length > 0 ? rowQuantity(r) : Math.round(parseMoney(r.quantity) ?? NaN);
      const cost = r.cost.trim() === "" ? 0 : (parseMoney(r.cost) ?? NaN);
      if (!Number.isFinite(qty) || qty < 0) return { items, sources, problem: `Quantidade inválida em “${r.name || "item"}”.` };
      if (!Number.isFinite(cost) || cost < 0) return { items, sources, problem: `Custo inválido em “${r.name || "item"}”.` };
      if (r.mode === "new") {
        const price = parseMoney(r.price);
        if (r.name.trim().length < 2) return { items, sources, problem: "Dê um nome a todos os produtos novos." };
        if (!r.categoryId) return { items, sources, problem: `Escolha a categoria de “${r.name}”.` };
        if (price == null || price <= 0) return { items, sources, problem: `Informe o preço de venda de “${r.name}”.` };
        if (r.colors.some((c) => !c.color.trim())) return { items, sources, problem: `Dê nome a todas as cores de “${r.name}”.` };
        if (new Set(r.colors.map((c) => c.color.trim().toLowerCase())).size !== r.colors.length)
          return { items, sources, problem: `Há cores repetidas em “${r.name}”.` };
        items.push({
          mode: "new",
          name: r.name.trim(),
          categoryId: r.categoryId,
          size: r.size.trim() || null,
          color: r.color.trim() || null,
          colors: r.colors.length
            ? r.colors.map((c) => ({
                color: c.color.trim(),
                colorHex: c.hex || guessColorHex(c.color),
                quantity: Math.max(0, Math.round(parseMoney(c.quantity) ?? 0)),
              }))
            : undefined,
          quantity: qty,
          cost,
          price,
        });
        sources.push(r);
      } else {
        if (!r.productId || !r.variantId) return { items, sources, problem: `Escolha o produto e a variação de “${r.name || "item"}”.` };
        if (qty < 1) return { items, sources, problem: `Quantidade da reposição de “${r.name || "item"}” deve ser ao menos 1.` };
        items.push({ mode: "restock", productId: r.productId, variantId: r.variantId, quantity: qty, cost: cost > 0 ? cost : null });
        sources.push(r);
      }
    }
    return { items, sources, problem: items.length === 0 ? "Marque ao menos um item." : null };
  }

  async function submit() {
    const { items, sources, problem } = buildPayload();
    if (problem) {
      setError(problem);
      return;
    }
    if (rows.some((r) => r.imgBusy)) {
      setError("Espera as fotos terminarem de carregar.");
      return;
    }
    setError(null);
    setStep("saving");
    setProgress("Cadastrando os produtos…");
    const res = await importInvoiceItemsAction(items);
    if (!res.ok) {
      setError(res.error);
      setProgress(null);
      setStep("review");
      return;
    }

    // Foto só sobe depois que o produto existe (o arquivo vai numa pasta com o id dele).
    const notes: Record<number, { text: string; ok: boolean }> = {};
    const withPhotos = res.results.filter((r) => r.ok && r.productId && (sources[r.index]?.images.length ?? 0) > 0);
    const totalPhotos = withPhotos.reduce((n, r) => n + sources[r.index].images.length, 0);
    let sent = 0;
    for (const r of withPhotos) {
      const imgs = sources[r.index].images;
      let ok = 0;
      let lastError = "";
      for (const im of imgs) {
        setProgress(`Enviando fotos… ${sent + 1} de ${totalPhotos}`);
        try {
          const path = await uploadToStorage(im.file, { productId: r.productId!, kind: "image" });
          const fd = new FormData();
          fd.append("productId", r.productId!);
          fd.append("url", path);
          const color = sources[r.index].colors.find((c) => c.key === im.colorKey)?.color.trim();
          if (color) fd.append("color", color);
          await addImageUrlAction(fd);
          ok++;
        } catch (err) {
          lastError = err instanceof Error ? err.message : "falha no envio";
        }
        sent++;
      }
      notes[r.index] =
        ok === imgs.length
          ? { text: `${ok} foto${ok === 1 ? "" : "s"} enviada${ok === 1 ? "" : "s"}`, ok: true }
          : { text: `${ok} de ${imgs.length} fotos enviadas (${lastError}) — adicione o resto abrindo o produto`, ok: false };
    }

    setImageNotes(notes);
    setProgress(null);
    setResults(res.results);
    setStep("done");
  }

  /** Miniaturas + botão de adicionar, do produto todo (colorKey null) ou de uma cor. */
  const photoStrip = (r: Row, colorKey: string | null) => {
    const list = r.images.filter((im) => im.colorKey === colorKey);
    return (
      <div className="flex flex-wrap gap-2">
        {list.map((im) => (
          <div key={im.id} className="relative h-16 w-16 overflow-hidden rounded-lg border border-border bg-black/5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={im.url} alt="" className="h-full w-full object-cover" />
            <button
              type="button"
              onClick={() => removeImage(r.key, im.id)}
              aria-label="Remover foto"
              className="absolute right-0.5 top-0.5 rounded-full bg-black/60 p-0.5 text-white hover:bg-black/80"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ))}
        {list.length < MAX_IMAGES_PER_ROW && (
          <button
            type="button"
            onClick={() => pickImages(r.key, colorKey)}
            disabled={r.imgBusy || step === "saving"}
            className="flex h-16 w-16 flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-border text-[10px] text-muted transition hover:border-foreground/40 hover:text-foreground disabled:opacity-60"
          >
            {r.imgBusy ? <Spinner className="h-4 w-4" /> : <ImagePlus className="h-4 w-4" />}
            {r.imgBusy ? "lendo…" : colorKey ? "Foto" : "Adicionar"}
          </button>
        )}
      </div>
    );
  };

  const selected = rows.filter((r) => r.include).length;
  const totalCost = rows
    .filter((r) => r.include)
    .reduce((s, r) => s + (parseMoney(r.cost) ?? 0) * rowQuantity(r), 0);

  // margem do lote inteiro (só itens com custo, preço e quantidade válidos)
  const batch = (() => {
    let revenue = 0;
    let contrib = 0;
    for (const r of rows.filter((x) => x.include)) {
      const eco = rowEconomics(r, existing);
      if (!eco || eco.qty < 1) continue;
      const m = computeMargins(eco.cost, eco.price, pricing);
      if (m.contribValue == null) continue;
      revenue += eco.price * eco.qty;
      contrib += m.contribValue * eco.qty;
    }
    return revenue > 0 ? { revenue, contrib, pct: (contrib / revenue) * 100 } : null;
  })();

  return (
    <>
      <Button size="sm" variant={variant} onClick={() => setOpen(true)}>
        <ScanLine className="h-4 w-4" />
        Cadastrar por nota
      </Button>

      <Modal open={open} onOpenChange={onOpenChange}>
        <ModalContent
          title="Cadastrar produtos por nota"
          description="Envie a foto ou o PDF da nota de compra; a IA lê os itens e você confere antes de cadastrar."
          className="max-w-3xl"
        >
          <input
            ref={fileRef}
            type="file"
            accept="image/*,.heic,.heif,application/pdf"
            className="hidden"
            onChange={(e) => onFile(e.target.files?.[0])}
          />
          <input
            ref={imgInputRef}
            type="file"
            accept="image/*,.heic,.heif"
            multiple
            className="hidden"
            onChange={(e) => addImages(e.target.files)}
          />

          {(step === "pick" || step === "scanning") && (
            <div className="space-y-3">
              <button
                type="button"
                disabled={step === "scanning"}
                onClick={() => fileRef.current?.click()}
                className="flex w-full flex-col items-center gap-2 rounded-2xl border border-dashed border-border px-4 py-10 text-center transition hover:border-foreground/40 disabled:opacity-70"
              >
                {step === "scanning" ? <Spinner className="h-6 w-6" /> : <FileText className="h-7 w-7 text-muted" />}
                <span className="text-sm font-semibold">
                  {step === "scanning" ? "Lendo a nota… (pode levar alguns segundos)" : "Escolher foto ou PDF da nota"}
                </span>
                <span className="text-xs text-muted">JPG, PNG, WebP, HEIC (iPhone) ou PDF · até 10 MB</span>
              </button>
              {error && <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}
              <button
                type="button"
                disabled={step === "scanning"}
                onClick={() => {
                  setRows([blankRow()]);
                  setStep("review");
                }}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-border px-4 py-3 text-sm font-semibold transition hover:bg-black/5 disabled:opacity-60"
              >
                <Plus className="h-4 w-4" /> Adicionar produto manualmente
              </button>
            </div>
          )}

          {(step === "review" || step === "saving") && (
            <div className="space-y-4">
              {(info.supplier || info.date || info.message) && (
                <div className="rounded-xl bg-black/[0.04] px-3 py-2 text-xs text-muted">
                  {info.supplier && <span className="mr-3 font-semibold text-foreground">{info.supplier}</span>}
                  {info.date && <span className="mr-3">nota de {info.date.split("-").reverse().join("/")}</span>}
                  {info.message && <span className="block text-warning">{info.message}</span>}
                </div>
              )}

              <div className="space-y-3">
                {rows.map((r) => {
                  const product = existing.find((p) => p.id === r.productId);
                  const eco = rowEconomics(r, existing);
                  return (
                    <div
                      key={r.key}
                      id={`inv-row-${r.key}`}
                      className={cn("space-y-3 rounded-2xl border border-border p-3.5", !r.include && "opacity-50")}
                    >
                      <div className="flex items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={r.include}
                          onChange={(e) => patch(r.key, { include: e.target.checked })}
                          aria-label="Incluir este item"
                          className="h-4 w-4 shrink-0 accent-foreground"
                        />
                        <Input
                          value={r.name}
                          onChange={(e) => patch(r.key, { name: e.target.value })}
                          placeholder="Nome do produto"
                          className="h-10"
                        />
                        <button
                          type="button"
                          onClick={() => removeRow(r.key)}
                          aria-label="Remover item"
                          className="shrink-0 rounded-lg p-2 text-muted hover:bg-danger/10 hover:text-danger"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>

                      <div className="inline-flex rounded-full border border-border bg-black/[0.03] p-0.5 text-xs">
                        {(["new", "restock"] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => patch(r.key, { mode: m })}
                            className={cn(
                              "rounded-full px-3 py-1 font-medium transition",
                              r.mode === m ? "bg-background text-foreground shadow-sm" : "text-muted hover:text-foreground",
                            )}
                          >
                            {m === "new" ? "Produto novo" : "Somar ao estoque de um existente"}
                          </button>
                        ))}
                      </div>

                      {r.mode === "new" ? (
                        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-6">
                          <label className="col-span-2 text-[11px] font-medium text-muted sm:col-span-3">
                            Categoria
                            <select
                              value={r.categoryId}
                              onChange={(e) => patch(r.key, { categoryId: e.target.value })}
                              className={cn(SELECT, "mt-1 font-normal text-foreground")}
                            >
                              <option value="">Escolha…</option>
                              {categories.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className={cn("text-[11px] font-medium text-muted", r.colors.length ? "col-span-2 sm:col-span-3" : "sm:col-span-2")}>
                            Tamanho
                            <Input value={r.size} onChange={(e) => patch(r.key, { size: e.target.value })} className="mt-1 h-10" />
                          </label>
                          {r.colors.length === 0 && (
                            <>
                              <label className="text-[11px] font-medium text-muted">
                                Cor
                                <Input value={r.color} onChange={(e) => patch(r.key, { color: e.target.value })} className="mt-1 h-10" />
                              </label>
                              <label className="text-[11px] font-medium text-muted sm:col-span-2">
                                Quantidade
                                <Input
                                  inputMode="numeric"
                                  value={r.quantity}
                                  onChange={(e) => patch(r.key, { quantity: e.target.value })}
                                  className="mt-1 h-10"
                                />
                              </label>
                            </>
                          )}
                          <label className={cn("text-[11px] font-medium text-muted", r.colors.length ? "sm:col-span-3" : "sm:col-span-2")}>
                            Custo unit. (R$)
                            <Input
                              inputMode="decimal"
                              value={r.cost}
                              onChange={(e) => patch(r.key, { cost: e.target.value })}
                              className="mt-1 h-10"
                            />
                          </label>
                          <label className={cn("text-[11px] font-medium text-muted", r.colors.length ? "sm:col-span-3" : "col-span-2 sm:col-span-2")}>
                            Preço de venda (R$)
                            <Input
                              inputMode="decimal"
                              value={r.price}
                              onChange={(e) => patch(r.key, { price: e.target.value })}
                              className="mt-1 h-10"
                            />
                          </label>
                          {r.suggestedPrice != null && (
                            <p className="col-span-full text-[11px] text-muted">
                              Sugerido pela Precificação: <span className="font-semibold text-foreground">{formatBRL(r.suggestedPrice)}</span>
                              {parseMoney(r.price) !== r.suggestedPrice && (
                                <button
                                  type="button"
                                  onClick={() => patch(r.key, { price: money(r.suggestedPrice!) })}
                                  className="ml-2 font-semibold text-primary hover:underline"
                                >
                                  usar
                                </button>
                              )}
                            </p>
                          )}
                          {eco && <MarginInfo cost={eco.cost} price={eco.price} pricing={pricing} />}

                          {r.colors.length === 0 ? (
                            <button
                              type="button"
                              onClick={() => startColors(r)}
                              className="col-span-full justify-self-start text-xs font-semibold text-primary hover:underline"
                            >
                              + Este produto tem variações de cor
                            </button>
                          ) : (
                            <div className="col-span-full space-y-2.5">
                              <p className="text-[11px] font-medium text-muted">
                                Cores <span className="font-normal">— um produto só, com {rowQuantity(r)} peça{rowQuantity(r) === 1 ? "" : "s"} no total</span>
                              </p>
                              {r.colors.map((c) => (
                                <div key={c.key} className="space-y-2 rounded-xl border border-border p-2.5">
                                  <div className="flex items-center gap-2">
                                    <input
                                      type="color"
                                      value={c.hex || guessColorHex(c.color) || "#cccccc"}
                                      onChange={(e) => patchColor(r.key, c.key, { hex: e.target.value })}
                                      aria-label="Tom da bolinha"
                                      className="h-9 w-9 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                                    />
                                    <Input
                                      value={c.color}
                                      onChange={(e) => patchColor(r.key, c.key, { color: e.target.value })}
                                      placeholder="Cor (ex.: Verde)"
                                      className="h-10 min-w-0 flex-1"
                                    />
                                    <Input
                                      inputMode="numeric"
                                      value={c.quantity}
                                      onChange={(e) => patchColor(r.key, c.key, { quantity: e.target.value })}
                                      aria-label="Quantidade desta cor"
                                      className="h-10 w-20 shrink-0"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => removeColor(r.key, c.key)}
                                      aria-label="Remover cor"
                                      className="shrink-0 rounded-lg p-1.5 text-muted hover:bg-danger/10 hover:text-danger"
                                    >
                                      <Trash2 className="h-4 w-4" />
                                    </button>
                                  </div>
                                  {photoStrip(r, c.key)}
                                </div>
                              ))}
                              <button
                                type="button"
                                onClick={() => patch(r.key, { colors: [...r.colors, newColor()] })}
                                className="text-xs font-semibold text-primary hover:underline"
                              >
                                + Adicionar cor
                              </button>
                            </div>
                          )}

                          <div className="col-span-full">
                            <p className="mb-1.5 text-[11px] font-medium text-muted">
                              {r.colors.length ? "Fotos gerais" : "Fotos"}{" "}
                              <span className="font-normal">(opcional — dá pra adicionar depois no produto)</span>
                            </p>
                            {photoStrip(r, null)}
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-6">
                          <label className="col-span-2 text-[11px] font-medium text-muted sm:col-span-3">
                            Produto
                            <select
                              value={r.productId}
                              onChange={(e) => {
                                const p = existing.find((x) => x.id === e.target.value);
                                patch(r.key, { productId: e.target.value, variantId: p?.variants.length === 1 ? p.variants[0].id : "" });
                              }}
                              className={cn(SELECT, "mt-1 font-normal text-foreground")}
                            >
                              <option value="">Escolha…</option>
                              {existing.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="col-span-2 text-[11px] font-medium text-muted sm:col-span-3">
                            Variação
                            <select
                              value={r.variantId}
                              onChange={(e) => patch(r.key, { variantId: e.target.value })}
                              disabled={!product}
                              className={cn(SELECT, "mt-1 font-normal text-foreground")}
                            >
                              <option value="">Escolha…</option>
                              {product?.variants.map((v) => (
                                <option key={v.id} value={v.id}>
                                  {v.label} (estoque {v.stock})
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="text-[11px] font-medium text-muted sm:col-span-3">
                            Quantidade a somar
                            <Input
                              inputMode="numeric"
                              value={r.quantity}
                              onChange={(e) => patch(r.key, { quantity: e.target.value })}
                              className="mt-1 h-10"
                            />
                          </label>
                          <label className="text-[11px] font-medium text-muted sm:col-span-3">
                            Novo custo unit. (R$)
                            <Input
                              inputMode="decimal"
                              value={r.cost}
                              onChange={(e) => patch(r.key, { cost: e.target.value })}
                              className="mt-1 h-10"
                            />
                          </label>
                          {eco && (
                            <MarginInfo cost={eco.cost} price={eco.price} pricing={pricing} prefix={`No preço atual (${formatBRL(eco.price)}): `} />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={addManualRow}
                disabled={step === "saving"}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border px-4 py-3 text-sm font-semibold text-primary transition hover:border-primary/50 hover:bg-primary/5 disabled:opacity-60"
              >
                <Plus className="h-4 w-4" /> Adicionar produto manualmente
              </button>

              {error && <p className="rounded-lg bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}

              <div className="sticky bottom-0 -mx-1 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-background px-1 pt-3">
                <p className="text-xs text-muted">
                  {selected} item{selected === 1 ? "" : "ns"} · custo total {formatBRL(totalCost)}
                  {batch && (
                    <span className="block">
                      Venda estimada {formatBRL(batch.revenue)} · contribuição{" "}
                      <span className={cn("font-semibold", batch.pct < 0 ? "text-danger" : batch.pct < pricing.targetMarginPercent ? "text-warning" : "text-success")}>
                        {formatBRL(batch.contrib)} ({fmtPct(batch.pct)})
                      </span>{" "}
                      · meta {fmtPct(pricing.targetMarginPercent)}
                    </span>
                  )}
                  <span className="block">Produtos novos entram como rascunho (não aparecem na loja) até você revisar o nome e ativar.</span>
                  {progress && <span className="block font-medium text-foreground">{progress}</span>}
                </p>
                <div className="flex items-center gap-2">
                  <Button variant="ghost" onClick={reset} disabled={step === "saving"}>
                    Outra nota
                  </Button>
                  <Button onClick={submit} disabled={step === "saving" || selected === 0}>
                    {step === "saving" ? <Spinner /> : `Cadastrar ${selected} item${selected === 1 ? "" : "ns"}`}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {step === "done" && (
            <div className="space-y-4">
              <ul className="divide-y divide-border rounded-2xl border border-border text-sm">
                {results.map((r) => (
                  <li key={r.index} className="flex items-start gap-2.5 px-3.5 py-2.5">
                    {r.ok ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                    ) : (
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{r.label}</span>
                      {r.error && <span className="block text-xs text-danger">{r.error}</span>}
                      {imageNotes[r.index] && (
                        <span className={cn("block text-xs", imageNotes[r.index].ok ? "text-muted" : "text-warning")}>
                          {imageNotes[r.index].text}
                        </span>
                      )}
                    </span>
                    {r.ok && r.productId && (
                      <Link prefetch={false} href={`/admin/produtos/${r.productId}`} className="shrink-0 text-xs font-semibold text-primary hover:underline">
                        abrir
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted">
                Produtos novos foram criados como <strong>rascunho</strong>: abra cada um para ajustar o nome, conferir as fotos e ativar na loja.
              </p>
              <div className="flex items-center gap-2">
                <Button onClick={() => onOpenChange(false)}>Concluir</Button>
                <Button variant="ghost" onClick={reset}>
                  Cadastrar outra nota
                </Button>
              </div>
            </div>
          )}
        </ModalContent>
      </Modal>
    </>
  );
}
