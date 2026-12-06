import type { Product, ProductImage } from "@/lib/types";

/** Fotos a mostrar para uma cor (com fallback para as fotos "de todas"). */
export function imagesForColor(images: ProductImage[], color: string | null) {
  if (color) {
    const tagged = images.filter(
      (im) => im.color && im.color.toLowerCase() === color.toLowerCase(),
    );
    if (tagged.length) return tagged;
  }
  const untagged = images.filter((im) => !im.color);
  return untagged.length ? untagged : images;
}

/**
 * Fotos da galeria na página do produto: as da cor escolhida vêm primeiro (viram a foto principal),
 * seguidas das gerais (sem cor). Fotos de outras cores ficam de fora.
 */
export function galleryForColor(images: ProductImage[], color: string | null) {
  const tagged = color ? images.filter((im) => im.color?.toLowerCase() === color.toLowerCase()) : [];
  return tagged.length ? [...tagged, ...images.filter((im) => !im.color)] : imagesForColor(images, color);
}

/** Cores distintas de um produto, na ordem em que aparecem nas variações. */
export function productColors(product: Product): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of product.variants) {
    if (v.color && !seen.has(v.color.toLowerCase())) {
      seen.add(v.color.toLowerCase());
      out.push(v.color);
    }
  }
  return out;
}

/**
 * Cores que aparecem na loja: as que ainda têm estoque. Se o produto esgotou por inteiro,
 * volta todas, pra continuar dando pra pedir o aviso de reposição.
 */
export function visibleColors(product: Product): string[] {
  const colors = productColors(product);
  const inStock = colors.filter((c) =>
    product.variants.some((v) => v.color?.toLowerCase() === c.toLowerCase() && v.stock > 0),
  );
  return inStock.length ? inStock : colors;
}

/** Um card da vitrine: um produto, opcionalmente recortado numa cor. */
export type ProductCardItem = {
  key: string;
  product: Product;
  color: string | null;
  colorLabel: string | null;
  href: string;
  image: ProductImage | null;
  priceFrom: number;
  compareAtFrom: number | null;
  inStock: boolean;
};

function cardForColor(product: Product, color: string | null, showLabel: boolean): ProductCardItem {
  const variants = color
    ? product.variants.filter((v) => v.color === color)
    : product.variants;
  const prices = variants.map((v) => v.price).filter((p) => p > 0);
  const priceFrom = prices.length ? Math.min(...prices) : product.price_from;
  const inStock = color
    ? variants.some((v) => v.stock > 0)
    : product.in_stock;

  return {
    key: color ? `${product.id}:${color}` : product.id,
    product,
    color,
    colorLabel: showLabel ? color : null,
    href: color ? `/p/${product.slug}?cor=${encodeURIComponent(color)}` : `/p/${product.slug}`,
    image: imagesForColor(product.images, color)[0] ?? null,
    priceFrom,
    compareAtFrom: product.compare_at_from,
    inStock,
  };
}

/** Um card por produto (sem separar por cor) — usado em "você também pode gostar". */
export function toCardItem(product: Product): ProductCardItem {
  return cardForColor(product, null, false);
}

/**
 * Reordena pra mandar os esgotados pro final, sem mexer na ordem relativa
 * de resto (sort é estável) — usado nas páginas de listagem (categoria,
 * busca), que mostram tudo, mas não querem "Esgotado" competindo com o que
 * dá pra comprar agora.
 */
export function sortInStockFirst(items: ProductCardItem[]): ProductCardItem[] {
  return [...items].sort((a, b) => Number(b.inStock) - Number(a.inStock));
}

/**
 * Explode a lista em um card por COR (roupa com várias cores aparece separada
 * na vitrine, cada uma com as fotos daquela cor). Produto sem cor / com uma
 * cor só vira um card normal. Mantém a ordem dos produtos; cores na ordem das
 * variações.
 */
export function explodeByColor(products: Product[]): ProductCardItem[] {
  return products.flatMap((p) => {
    const colors = productColors(p);
    if (colors.length <= 1 || p.split_by_color === false) {
      // um card só (produto sem cor, ou marcado pra "mostrar tudo junto")
      return [cardForColor(p, null, false)];
    }
    return visibleColors(p).map((c) => cardForColor(p, c, true));
  });
}
