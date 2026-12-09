// Ayudas PURAS para la barra de filtros de Movimientos (diciembre 2026): importes sin signo,
// cascada categoria -> subcategoria, atajos de fecha, chips de filtros activos y resumen de lo
// filtrado. Sin acceso a datos ni a React, para poder testearlas aisladas.
import type { Category, Transaction } from '../db/schema';
import { monthRange, parseISO, shiftDays, shiftMonths, shiftYears, yearRange } from './dates';
import { compareNames, sortByName } from './sortByName';
import type { TxFilter } from './transactionFilters';

// ---------------------------------------------------------------------------------------------
// Importes escritos a mano
// ---------------------------------------------------------------------------------------------

export interface ParsedAmountInput {
  cents?: number; // magnitud en centimos (entero >= 0); undefined si esta vacio o es invalido
  signIgnored: boolean; // se ha escrito un signo (+ o -) y se ha descartado
  invalid: boolean; // hay texto que no es un importe
}

// Interpreta lo escrito en un campo de importe del filtro. Acepta coma o punto decimal
// ("12,5", "12.50"), separador de miles en formato espanol ("1.234,56"), espacios y el simbolo
// del euro. El signo se descarta: el sentido (salida/entrada) se elige aparte. Convierte a
// centimos con aritmetica entera (nunca floats para dinero). Tolera estados intermedios de
// escritura ("12,", "-") sin marcarlos como error.
export function parseAmountInput(text: string): ParsedAmountInput {
  let t = text.replace(/[\s€]/g, '');
  let signIgnored = false;
  if (/^[+\-−]/.test(t)) {
    signIgnored = true;
    t = t.slice(1);
  }
  if (t === '') return { signIgnored, invalid: false };

  if (t.includes(',') && t.includes('.')) {
    // "1.234,56": el punto es de miles y la coma decimal.
    t = t.replace(/\./g, '').replace(',', '.');
  } else if (t.includes(',')) {
    t = t.replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(t)) {
    // "1.234" o "12.345.678": solo puntos de miles.
    t = t.replace(/\./g, '');
  }

  const m = /^(\d*)(?:\.(\d{0,2}))?$/.exec(t);
  if (!m || (m[1] === '' && (m[2] === undefined || m[2] === ''))) {
    return { signIgnored, invalid: true };
  }
  const euros = m[1] === '' ? 0 : Number(m[1]);
  const fraction = (m[2] ?? '').padEnd(2, '0');
  const cents = euros * 100 + Number(fraction);
  if (!Number.isSafeInteger(cents)) return { signIgnored, invalid: true };
  return { cents, signIgnored, invalid: false };
}

// Centimos -> texto para el campo (con coma decimal y sin simbolo): 1250 -> "12,50".
export function formatCentsForInput(cents: number): string {
  const abs = Math.abs(cents);
  const euros = Math.floor(abs / 100);
  const rest = abs % 100;
  return rest === 0 ? String(euros) : `${euros},${String(rest).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------------------------
// Categoria -> subcategoria
// ---------------------------------------------------------------------------------------------

export interface SubcategoryOption {
  id: string;
  label: string;
  parentId: string;
}

export interface CategoryFilterOptions {
  roots: Category[];
  subcategories: SubcategoryOption[];
}

// Opciones de los desplegables de categoria y subcategoria, en orden alfabetico. Con una
// categoria elegida, la subcategoria solo ofrece sus hijas. Sin categoria, ofrece todas con el
// nombre de la categoria padre entre parentesis para distinguir homonimos ("Comida (Vacaciones)").
export function categoryFilterOptions(
  categories: Category[],
  selectedCategoryId: string | undefined,
): CategoryFilterOptions {
  const active = categories.filter((c) => c.archivedAt === null);
  const roots = sortByName(active.filter((c) => c.parentId === null));
  const rootNames = new Map(roots.map((c) => [c.id, c.name]));
  const subs = active.filter(
    (c): c is Category & { parentId: string } =>
      c.parentId !== null &&
      rootNames.has(c.parentId) &&
      (selectedCategoryId === undefined || c.parentId === selectedCategoryId),
  );
  const subcategories = subs
    .map((c) => ({
      id: c.id,
      parentId: c.parentId,
      name: c.name,
      parentName: rootNames.get(c.parentId) ?? '',
    }))
    .sort((a, b) => compareNames(a.name, b.name) || compareNames(a.parentName, b.parentName))
    .map((c) => ({
      id: c.id,
      parentId: c.parentId,
      label: selectedCategoryId === undefined ? `${c.name} (${c.parentName})` : c.name,
    }));
  return { roots, subcategories };
}

// Cambio de categoria en el filtro. Si la subcategoria elegida no pertenece a la nueva
// categoria, se quita (si no, el filtro se quedaria sin resultados sin motivo aparente).
export function withCategory(
  filter: TxFilter,
  categoryId: string | undefined,
  categories: Category[],
): TxFilter {
  const subId = filter.subcategoryIds?.[0];
  const sub = subId ? categories.find((c) => c.id === subId) : undefined;
  const keepSub = categoryId !== undefined && sub !== undefined && sub.parentId === categoryId;
  return {
    ...filter,
    categoryIds: categoryId ? [categoryId] : undefined,
    subcategoryIds: keepSub ? filter.subcategoryIds : undefined,
  };
}

// Cambio de subcategoria. Elegir una subcategoria fija tambien su categoria padre, para que
// ambos desplegables cuenten lo mismo.
export function withSubcategory(
  filter: TxFilter,
  subcategoryId: string | undefined,
  categories: Category[],
): TxFilter {
  if (!subcategoryId) return { ...filter, subcategoryIds: undefined };
  const sub = categories.find((c) => c.id === subcategoryId);
  return {
    ...filter,
    subcategoryIds: [subcategoryId],
    categoryIds: sub?.parentId ? [sub.parentId] : filter.categoryIds,
  };
}

// ---------------------------------------------------------------------------------------------
// Atajos de fecha
// ---------------------------------------------------------------------------------------------

export type DatePreset = 'thisMonth' | 'lastMonth' | 'last30' | 'last90' | 'thisYear' | 'lastYear';

export const DATE_PRESETS: { id: DatePreset; label: string }[] = [
  { id: 'thisMonth', label: 'Este mes' },
  { id: 'lastMonth', label: 'Mes pasado' },
  { id: 'last30', label: 'Últimos 30 días' },
  { id: 'last90', label: 'Últimos 90 días' },
  { id: 'thisYear', label: 'Este año' },
  { id: 'lastYear', label: 'Año pasado' },
];

export function datePresetRange(preset: DatePreset, today: string): { from: string; to: string } {
  switch (preset) {
    case 'thisMonth':
      return monthRange(today);
    case 'lastMonth':
      return monthRange(shiftMonths(today, -1));
    case 'last30':
      return { from: shiftDays(today, -29), to: today };
    case 'last90':
      return { from: shiftDays(today, -89), to: today };
    case 'thisYear':
      return yearRange(today);
    case 'lastYear':
      return yearRange(shiftYears(today, -1));
  }
}

// Atajo que coincide exactamente con las fechas del filtro (para marcarlo como activo).
export function activeDatePreset(filter: TxFilter, today: string): DatePreset | undefined {
  if (!filter.dateFrom || !filter.dateTo) return undefined;
  return DATE_PRESETS.find((p) => {
    const r = datePresetRange(p.id, today);
    return r.from === filter.dateFrom && r.to === filter.dateTo;
  })?.id;
}

// ---------------------------------------------------------------------------------------------
// Chips de filtros activos
// ---------------------------------------------------------------------------------------------

export interface ActiveFilterChip {
  key: string;
  label: string;
  // Lo que hay que aplicar al filtro para quitar solo este chip.
  remove: (filter: TxFilter) => TxFilter;
}

export interface FilterNameLookups {
  accountNames: Map<string, string>;
  categoryNames: Map<string, string>;
  tagNames: Map<string, string>;
}

const TYPE_LABELS = { expense: 'Gasto', income: 'Ingreso', transfer: 'Transferencia' } as const;
const STATUS_LABELS = { cleared: 'Confirmado', pending: 'Pendiente', reconciled: 'Conciliado' } as const;

function formatDateEs(iso: string): string {
  const { y, m, d } = parseISO(iso);
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}

function formatEurosLabel(cents: number): string {
  return `${formatCentsForInput(cents)} €`;
}

function without<T>(arr: T[] | undefined, value: T): T[] | undefined {
  const next = (arr ?? []).filter((x) => x !== value);
  return next.length > 0 ? next : undefined;
}

// Lista legible de lo que esta filtrando la barra (sin la busqueda de texto, que ya se ve en su
// campo, ni el filtro interno de lineas de split). Cada chip sabe quitarse a si mismo.
export function describeActiveFilters(
  filter: TxFilter,
  names: FilterNameLookups,
  today: string,
): ActiveFilterChip[] {
  const chips: ActiveFilterChip[] = [];
  const nameOr = (map: Map<string, string>, id: string) => map.get(id) ?? 'Desconocida';

  for (const id of filter.accountIds ?? []) {
    chips.push({
      key: `acc-${id}`,
      label: `Cuenta: ${nameOr(names.accountNames, id)}`,
      remove: (f) => ({ ...f, accountIds: without(f.accountIds, id) }),
    });
  }
  for (const id of filter.categoryIds ?? []) {
    chips.push({
      key: `cat-${id}`,
      label: `Categoría: ${nameOr(names.categoryNames, id)}`,
      // Quitar la categoria quita tambien su subcategoria (la cascada no tendria sentido).
      remove: (f) => ({ ...f, categoryIds: without(f.categoryIds, id), subcategoryIds: undefined }),
    });
  }
  for (const id of filter.subcategoryIds ?? []) {
    chips.push({
      key: `sub-${id}`,
      label: `Subcategoría: ${nameOr(names.categoryNames, id)}`,
      remove: (f) => ({ ...f, subcategoryIds: without(f.subcategoryIds, id) }),
    });
  }
  for (const id of filter.tagIds ?? []) {
    chips.push({
      key: `tag-${id}`,
      label: `#${nameOr(names.tagNames, id)}`,
      remove: (f) => ({ ...f, tagIds: without(f.tagIds, id) }),
    });
  }
  for (const t of filter.types ?? []) {
    chips.push({
      key: `type-${t}`,
      label: TYPE_LABELS[t],
      remove: (f) => ({ ...f, types: without(f.types, t) }),
    });
  }
  for (const s of filter.statuses ?? []) {
    chips.push({
      key: `status-${s}`,
      label: STATUS_LABELS[s],
      remove: (f) => ({ ...f, statuses: without(f.statuses, s) }),
    });
  }

  const preset = activeDatePreset(filter, today);
  if (preset) {
    chips.push({
      key: 'dates',
      label: DATE_PRESETS.find((p) => p.id === preset)!.label,
      remove: (f) => ({ ...f, dateFrom: undefined, dateTo: undefined }),
    });
  } else {
    if (filter.dateFrom) {
      chips.push({
        key: 'from',
        label: `Desde ${formatDateEs(filter.dateFrom)}`,
        remove: (f) => ({ ...f, dateFrom: undefined }),
      });
    }
    if (filter.dateTo) {
      chips.push({
        key: 'to',
        label: `Hasta ${formatDateEs(filter.dateTo)}`,
        remove: (f) => ({ ...f, dateTo: undefined }),
      });
    }
  }

  if (filter.direction) {
    chips.push({
      key: 'direction',
      label: filter.direction === 'out' ? 'Solo salidas (−)' : 'Solo entradas (+)',
      remove: (f) => ({ ...f, direction: undefined }),
    });
  }
  const min = filter.absAmountMinCents;
  const max = filter.absAmountMaxCents;
  if (min !== undefined && max !== undefined) {
    chips.push({
      key: 'amount',
      label: `Importe ${formatEurosLabel(min)} a ${formatEurosLabel(max)}`,
      remove: (f) => ({ ...f, absAmountMinCents: undefined, absAmountMaxCents: undefined }),
    });
  } else if (min !== undefined) {
    chips.push({
      key: 'amount',
      label: `Importe ≥ ${formatEurosLabel(min)}`,
      remove: (f) => ({ ...f, absAmountMinCents: undefined }),
    });
  } else if (max !== undefined) {
    chips.push({
      key: 'amount',
      label: `Importe ≤ ${formatEurosLabel(max)}`,
      remove: (f) => ({ ...f, absAmountMaxCents: undefined }),
    });
  }
  // Rango con signo heredado (enlaces antiguos): se ensena para poder quitarlo.
  if (filter.amountMinCents !== undefined || filter.amountMaxCents !== undefined) {
    chips.push({
      key: 'signed-amount',
      label: 'Rango de importe con signo',
      remove: (f) => ({ ...f, amountMinCents: undefined, amountMaxCents: undefined }),
    });
  }

  if (filter.excluded === 'exclude') {
    chips.push({ key: 'excl', label: 'Solo los que cuentan', remove: (f) => ({ ...f, excluded: undefined }) });
  } else if (filter.excluded === 'only') {
    chips.push({ key: 'excl', label: 'Solo excluidos', remove: (f) => ({ ...f, excluded: undefined }) });
  }
  if (filter.onlyUncategorized) {
    chips.push({
      key: 'uncat',
      label: 'Sin categoría',
      remove: (f) => ({ ...f, onlyUncategorized: undefined }),
    });
  }
  return chips;
}

// ---------------------------------------------------------------------------------------------
// Resumen de lo filtrado
// ---------------------------------------------------------------------------------------------

export interface FilteredSummary {
  count: number;
  outCents: number; // suma de salidas (<= 0)
  inCents: number; // suma de entradas (>= 0)
  netCents: number;
}

// Totales de los movimientos visibles. Suma entera en centimos.
export function summarizeAmounts(txs: Pick<Transaction, 'amountCents'>[]): FilteredSummary {
  let outCents = 0;
  let inCents = 0;
  for (const t of txs) {
    if (t.amountCents < 0) outCents += t.amountCents;
    else inCents += t.amountCents;
  }
  return { count: txs.length, outCents, inCents, netCents: outCents + inCents };
}
