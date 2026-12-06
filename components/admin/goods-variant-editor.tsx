"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Label } from "@/components/ui/input";
import { guessColorHex } from "@/lib/color-names";
import { parseMoney } from "@/lib/format";
import type { Product } from "@/lib/types";

type Row = { id?: string; color: string; hex: string; stock: string };

/**
 * Preço e estoque de brinquedo/livro: um preço e um peso pro produto e, se ele vier em mais de uma
 * cor, uma linha por cor com o estoque de cada. Emite <input type="hidden" name="variants">.
 */
export function GoodsVariantEditor({ product, noun }: { product: Product | null; noun: string }) {
  const variants = product?.variants ?? [];
  const [hasColors, setHasColors] = useState(() => variants.some((v) => v.color));
  const [price, setPrice] = useState(() => {
    const nonZero = variants.map((v) => v.price).filter((p) => p > 0);
    return nonZero.length ? String(Math.min(...nonZero)) : "";
  });
  const [weight, setWeight] = useState(() => String(variants[0]?.weight_grams || 300));
  const [rows, setRows] = useState<Row[]>(() =>
    variants.length
      ? variants.map((v) => ({ id: v.id, color: v.color ?? "", hex: v.color_hex ?? "", stock: String(v.stock) }))
      : [{ color: "", hex: "", stock: "0" }],
  );
  // produto que já tinha cores mantém a escolha dele; senão começa com um card só na vitrine
  const [split, setSplit] = useState(() => (variants.filter((v) => v.color).length > 1 ? (product?.split_by_color ?? false) : false));

  const patch = (i: number, p: Partial<Row>) => setRows((cur) => cur.map((r, j) => (j === i ? { ...r, ...p } : r)));

  const used = hasColors ? rows : rows.slice(0, 1);
  const flat = used.map((r) => {
    const color = hasColors ? r.color.trim() || null : null;
    return {
      id: r.id,
      size: null,
      color,
      colorHex: color ? r.hex || guessColorHex(color) : null,
      price: parseMoney(price) ?? 0,
      stock: parseInt(r.stock || "0", 10) || 0,
      weightGrams: parseInt(weight || "300", 10) || 300,
    };
  });
  const total = flat.reduce((n, v) => n + v.stock, 0);
  const names = rows.map((r) => r.color.trim().toLowerCase());
  const repeated = (i: number) => names[i] !== "" && names.indexOf(names[i]) !== i;

  return (
    <div className="space-y-4 rounded-2xl border border-border bg-surface p-5">
      <input type="hidden" name="variants" value={JSON.stringify(flat)} />
      {/* com cores a escolha é sua; sem cores o valor não muda nada na vitrine */}
      {(!hasColors || split) && <input type="hidden" name="splitByColor" value="on" />}

      <div>
        <Label className="mb-0">Preço e estoque</Label>
        <p className="mt-1 text-xs text-muted">
          Um preço só pro {noun}. Se ele vier em várias cores, marque abaixo e informe o estoque de cada uma.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Preço R$">
          <Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="59.90" />
        </Field>
        {!hasColors && (
          <Field label="Estoque">
            <Input inputMode="numeric" value={rows[0].stock} onChange={(e) => patch(0, { stock: e.target.value.replace(/[^\d]/g, "") })} />
          </Field>
        )}
        <Field label="Peso com caixa (g)" hint="para o frete">
          <Input inputMode="numeric" value={weight} onChange={(e) => setWeight(e.target.value.replace(/[^\d]/g, ""))} />
        </Field>
      </div>

      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={hasColors}
          disabled={hasColors && rows.length > 1}
          onChange={(e) => setHasColors(e.target.checked)}
          className="mt-0.5 accent-primary"
        />
        <span>
          <span className="font-semibold">Tem variação de cor</span>
          {hasColors && rows.length > 1 && (
            <span className="block text-xs text-muted">Pra desmarcar, deixe só uma cor na lista.</span>
          )}
        </span>
      </label>

      {hasColors && (
        <>
          <div className="space-y-2">
            {rows.map((r, i) => (
              <div key={r.id ?? `new-${i}`} className="flex items-center gap-2">
                <input
                  type="color"
                  value={r.hex || guessColorHex(r.color) || "#cccccc"}
                  onChange={(e) => patch(i, { hex: e.target.value })}
                  className="h-9 w-9 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
                  aria-label="Tom da bolinha"
                />
                <input
                  value={r.color}
                  required
                  ref={(el) => el?.setCustomValidity(repeated(i) ? "Essa cor já está na lista." : "")}
                  onChange={(e) => patch(i, { color: e.target.value })}
                  placeholder="Cor (ex.: Verde)"
                  className="h-10 min-w-0 flex-1 rounded-lg border border-border px-2.5 text-sm"
                />
                <input
                  inputMode="numeric"
                  value={r.stock}
                  onChange={(e) => patch(i, { stock: e.target.value.replace(/[^\d]/g, "") })}
                  aria-label="Estoque desta cor"
                  className="h-10 w-20 rounded-lg border border-border px-2.5 text-sm"
                />
                <span className="hidden text-xs text-muted sm:inline">em estoque</span>
                <button
                  type="button"
                  onClick={() => setRows((cur) => cur.filter((_, j) => j !== i))}
                  disabled={rows.length === 1}
                  className="p-1.5 text-muted hover:text-danger disabled:opacity-30"
                  aria-label="Remover cor"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between">
            <Button type="button" size="sm" variant="outline" onClick={() => setRows((cur) => [...cur, { color: "", hex: "", stock: "0" }])}>
              <Plus className="h-4 w-4" /> Adicionar cor
            </Button>
            <span className="text-xs text-muted">
              {flat.length} cor{flat.length === 1 ? "" : "es"} · {total} peças
            </span>
          </div>

          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={split} onChange={(e) => setSplit(e.target.checked)} className="mt-0.5 accent-primary" />
            <span>
              <span className="font-semibold">Mostrar cada cor separada na vitrine</span>
              <span className="block text-xs text-muted">
                Desligado: um card só, com as cores pra escolher dentro. As fotos de cada cor você adiciona depois de salvar.
              </span>
            </span>
          </label>
        </>
      )}
    </div>
  );
}
