// Barra de filtros del listado de movimientos. Estado controlado por el padre (la seccion).
// Solo presentacion: traduce interaccion de UI a un objeto TxFilter. La logica (importes,
// cascada de categorias, atajos de fecha, chips) vive en lib/movementFilterUi.
//
// Diciembre 2026: todo se aplica mientras escribes (sin tener que salir del campo), la
// subcategoria depende de la categoria, los desplegables van en orden alfabetico, el importe se
// escribe sin signo y el sentido (salidas/entradas) se elige aparte, y los filtros activos se ven
// como chips que se quitan de uno en uno aunque el panel este cerrado.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Account, Category, Tag } from '../../db/schema';
import type { AmountDirection, TxFilter } from '../../lib/transactionFilters';
import {
  DATE_PRESETS,
  activeDatePreset,
  categoryFilterOptions,
  datePresetRange,
  describeActiveFilters,
  formatCentsForInput,
  parseAmountInput,
  withCategory,
  withSubcategory,
} from '../../lib/movementFilterUi';
import { sortByName } from '../../lib/sortByName';
import { todayISO } from '../../lib/dates';

interface TransactionFiltersProps {
  filter: TxFilter;
  onChange: (next: TxFilter) => void;
  accounts: Account[];
  categories: Category[];
  tags: Tag[];
  // Como se ha interpretado la busqueda (busqueda con sintaxis).
  searchChips?: string[];
}

const controlClass =
  'rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-sm text-slate-100 outline-none focus:border-slate-500 disabled:opacity-50';
const legendClass = 'text-xs font-medium uppercase tracking-wide text-slate-500';

// Pausa corta antes de recorrer todos los movimientos: el campo responde al instante y la lista
// se actualiza en cuanto dejas de teclear un momento, sin tener que salir del campo.
const SEARCH_DEBOUNCE_MS = 150;
const AMOUNT_DEBOUNCE_MS = 250;

export function TransactionFilters({
  filter,
  onChange,
  accounts,
  categories,
  tags,
  searchChips,
}: TransactionFiltersProps) {
  const [expanded, setExpanded] = useState(false);
  const today = todayISO();

  // Ultimo filtro conocido: los cambios con pausa (busqueda, importes) se aplican sobre el
  // filtro vigente cuando vence la pausa, no sobre el que habia al empezar a teclear.
  const filterRef = useRef(filter);
  filterRef.current = filter;
  function patch(part: Partial<TxFilter>) {
    onChange({ ...filterRef.current, ...part });
  }

  const selectedCategoryId = filter.categoryIds?.[0];
  const { roots, subcategories } = useMemo(
    () => categoryFilterOptions(categories, selectedCategoryId),
    [categories, selectedCategoryId],
  );
  const sortedAccounts = useMemo(
    () => sortByName(accounts.filter((a) => a.archivedAt === null || filter.accountIds?.includes(a.id))),
    [accounts, filter.accountIds],
  );
  const sortedTags = useMemo(() => sortByName(tags), [tags]);
  const chips = useMemo(
    () =>
      describeActiveFilters(
        filter,
        {
          accountNames: new Map(accounts.map((a) => [a.id, a.name])),
          categoryNames: new Map(categories.map((c) => [c.id, c.name])),
          tagNames: new Map(tags.map((t) => [t.id, t.name])),
        },
        today,
      ),
    [filter, accounts, categories, tags, today],
  );

  // --- Busqueda con pausa corta ---
  const [searchText, setSearchText] = useState(filter.search ?? '');
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    setSearchText((cur) => ((cur || undefined) === filter.search ? cur : filter.search ?? ''));
  }, [filter.search]);
  function onSearchChange(value: string) {
    setSearchText(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => patch({ search: value.trim() ? value : undefined }), SEARCH_DEBOUNCE_MS);
  }

  // --- Importes sin signo, aplicados mientras escribes ---
  const [minText, setMinText] = useState(() =>
    filter.absAmountMinCents !== undefined ? formatCentsForInput(filter.absAmountMinCents) : '',
  );
  const [maxText, setMaxText] = useState(() =>
    filter.absAmountMaxCents !== undefined ? formatCentsForInput(filter.absAmountMaxCents) : '',
  );
  const minParsed = parseAmountInput(minText);
  const maxParsed = parseAmountInput(maxText);
  // Si el filtro cambia desde fuera (chip, Limpiar), el campo se alinea; si coincide con lo que
  // ya hay escrito (p. ej. "12," mientras tecleas), se respeta lo escrito.
  useEffect(() => {
    setMinText((cur) =>
      parseAmountInput(cur).cents === filter.absAmountMinCents
        ? cur
        : filter.absAmountMinCents !== undefined
          ? formatCentsForInput(filter.absAmountMinCents)
          : '',
    );
  }, [filter.absAmountMinCents]);
  useEffect(() => {
    setMaxText((cur) =>
      parseAmountInput(cur).cents === filter.absAmountMaxCents
        ? cur
        : filter.absAmountMaxCents !== undefined
          ? formatCentsForInput(filter.absAmountMaxCents)
          : '',
    );
  }, [filter.absAmountMaxCents]);
  const amountTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function scheduleAmount(field: 'absAmountMinCents' | 'absAmountMaxCents', text: string, immediate = false) {
    const parsed = parseAmountInput(text);
    if (parsed.invalid) return; // se avisa debajo del campo; el filtro no cambia
    if (amountTimer.current) clearTimeout(amountTimer.current);
    const apply = () => {
      if (filterRef.current[field] !== parsed.cents) patch({ [field]: parsed.cents });
    };
    if (immediate) apply();
    else amountTimer.current = setTimeout(apply, AMOUNT_DEBOUNCE_MS);
  }

  useEffect(
    () => () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
      if (amountTimer.current) clearTimeout(amountTimer.current);
    },
    [],
  );

  function clearAll() {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (amountTimer.current) clearTimeout(amountTimer.current);
    setSearchText('');
    setMinText('');
    setMaxText('');
    onChange({});
  }

  function toggleInArray<T>(arr: T[] | undefined, value: T): T[] | undefined {
    const cur = arr ?? [];
    const next = cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value];
    return next.length > 0 ? next : undefined;
  }

  const activePreset = activeDatePreset(filter, today);
  const datesReversed = !!filter.dateFrom && !!filter.dateTo && filter.dateFrom > filter.dateTo;
  const amountsReversed =
    minParsed.cents !== undefined && maxParsed.cents !== undefined && minParsed.cents > maxParsed.cents;
  const selectedCategoryHasSubs = selectedCategoryId === undefined || subcategories.length > 0;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          placeholder="Buscar: mercadona octubre, >50 super, #viaje"
          value={searchText}
          onChange={(e) => onSearchChange(e.target.value)}
          aria-label="Buscar movimientos"
          className={`${controlClass} min-w-[12rem] flex-1`}
        />
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className={[
            'rounded-lg border px-3 py-1.5 text-sm',
            chips.length > 0
              ? 'border-indigo-500 bg-indigo-600/20 text-indigo-200'
              : 'border-slate-700 text-slate-300 hover:bg-slate-800',
          ].join(' ')}
        >
          {expanded ? 'Ocultar filtros' : 'Filtros'}
          {chips.length > 0 ? ` (${chips.length})` : ''}
        </button>
        {(chips.length > 0 || filter.search) && (
          <button
            type="button"
            onClick={clearAll}
            className="rounded-lg px-3 py-1.5 text-sm text-slate-400 hover:bg-slate-800"
          >
            Limpiar todo
          </button>
        )}
      </div>

      {searchChips && searchChips.length > 0 && (searchChips.length > 1 || !searchChips[0]!.startsWith('Texto')) && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs" aria-label="Búsqueda interpretada">
          <span className="text-slate-500">Buscando:</span>
          {searchChips.map((c) => (
            <span key={c} className="rounded-full border border-slate-700 bg-slate-800/60 px-2 py-0.5 text-slate-300">
              {c}
            </span>
          ))}
        </div>
      )}

      {/* Filtros activos: visibles aunque el panel este cerrado, cada uno se quita por separado */}
      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs" aria-label="Filtros activos">
          <span className="text-slate-500">Filtrando:</span>
          {chips.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => onChange(c.remove(filterRef.current))}
              aria-label={`Quitar filtro ${c.label}`}
              className="inline-flex items-center gap-1 rounded-full border border-indigo-700 bg-indigo-950/50 px-2 py-0.5 text-indigo-200 hover:bg-indigo-900"
            >
              {c.label}
              <span aria-hidden="true" className="text-indigo-400">
                ✕
              </span>
            </button>
          ))}
        </div>
      )}

      {expanded && (
        <div className="grid gap-4 rounded-lg border border-slate-800 bg-slate-900/60 p-4 sm:grid-cols-2">
          {/* Fechas: atajos + rango libre */}
          <fieldset className="sm:col-span-2">
            <legend className={legendClass}>Fechas</legend>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {DATE_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={activePreset === p.id}
                  onClick={() => {
                    if (activePreset === p.id) {
                      patch({ dateFrom: undefined, dateTo: undefined });
                    } else {
                      const r = datePresetRange(p.id, today);
                      patch({ dateFrom: r.from, dateTo: r.to });
                    }
                  }}
                  className={chipClass(activePreset === p.id)}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-3">
              <label className="text-sm text-slate-300">
                Desde
                <input
                  type="date"
                  value={filter.dateFrom ?? ''}
                  onChange={(e) => patch({ dateFrom: e.target.value || undefined })}
                  className={`${controlClass} mt-1 w-full`}
                />
              </label>
              <label className="text-sm text-slate-300">
                Hasta
                <input
                  type="date"
                  value={filter.dateTo ?? ''}
                  onChange={(e) => patch({ dateTo: e.target.value || undefined })}
                  className={`${controlClass} mt-1 w-full`}
                />
              </label>
            </div>
            {datesReversed && (
              <p className="mt-1 text-xs text-amber-400">
                La fecha "Desde" es posterior a "Hasta": no puede haber resultados.
              </p>
            )}
          </fieldset>

          {/* Categoria -> subcategoria (cascada) */}
          <label className="text-sm text-slate-300">
            Categoría
            <select
              value={selectedCategoryId ?? ''}
              onChange={(e) => onChange(withCategory(filterRef.current, e.target.value || undefined, categories))}
              className={`${controlClass} mt-1 w-full`}
            >
              <option value="">Todas</option>
              {roots.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm text-slate-300">
            Subcategoría
            <select
              value={filter.subcategoryIds?.[0] ?? ''}
              onChange={(e) =>
                onChange(withSubcategory(filterRef.current, e.target.value || undefined, categories))
              }
              disabled={!selectedCategoryHasSubs}
              className={`${controlClass} mt-1 w-full`}
            >
              <option value="">{selectedCategoryHasSubs ? 'Todas' : 'Esta categoría no tiene subcategorías'}</option>
              {subcategories.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>

          {/* Importe: sentido + rango sin signo */}
          <fieldset className="sm:col-span-2">
            <legend className={legendClass}>Importe</legend>
            <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Sentido del importe">
              {(
                [
                  [undefined, 'Salidas y entradas'],
                  ['out', 'Solo salidas (−)'],
                  ['in', 'Solo entradas (+)'],
                ] as [AmountDirection | undefined, string][]
              ).map(([d, label]) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={filter.direction === d}
                  onClick={() => patch({ direction: d })}
                  className={chipClass(filter.direction === d)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-3">
              <AmountField
                label="Mínimo"
                value={minText}
                parsed={minParsed}
                onChange={(v) => {
                  setMinText(v);
                  scheduleAmount('absAmountMinCents', v);
                }}
                onCommit={() => scheduleAmount('absAmountMinCents', minText, true)}
              />
              <AmountField
                label="Máximo"
                value={maxText}
                parsed={maxParsed}
                onChange={(v) => {
                  setMaxText(v);
                  scheduleAmount('absAmountMaxCents', v);
                }}
                onCommit={() => scheduleAmount('absAmountMaxCents', maxText, true)}
              />
            </div>
            <p className="mt-1.5 text-xs text-slate-500">
              Escribe el importe <strong className="text-slate-400">sin signo</strong>, en euros (vale 12,50 o 12.50).
              En la lista los gastos salen en negativo (−) y lo que entra en positivo (+): para ver solo uno de los
              dos, elige el sentido arriba. Ejemplo: gastos de 50 € o más = "Solo salidas" y mínimo 50.
            </p>
            {amountsReversed && (
              <p className="mt-1 text-xs text-amber-400">El mínimo es mayor que el máximo: no puede haber resultados.</p>
            )}
          </fieldset>

          {/* Cuentas */}
          <fieldset>
            <legend className={legendClass}>Cuentas</legend>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {sortedAccounts.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => patch({ accountIds: toggleInArray(filter.accountIds, a.id) })}
                  aria-pressed={filter.accountIds?.includes(a.id) ?? false}
                  className={chipClass(filter.accountIds?.includes(a.id) ?? false)}
                >
                  {a.name}
                </button>
              ))}
            </div>
          </fieldset>

          {/* Etiquetas */}
          {sortedTags.length > 0 && (
            <fieldset>
              <legend className={legendClass}>Etiquetas</legend>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {sortedTags.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => patch({ tagIds: toggleInArray(filter.tagIds, t.id) })}
                    aria-pressed={filter.tagIds?.includes(t.id) ?? false}
                    className={chipClass(filter.tagIds?.includes(t.id) ?? false)}
                  >
                    {t.name}
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          {/* Tipo */}
          <fieldset>
            <legend className={legendClass}>Tipo</legend>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {(['expense', 'income', 'transfer'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => patch({ types: toggleInArray(filter.types, t) })}
                  aria-pressed={filter.types?.includes(t) ?? false}
                  className={chipClass(filter.types?.includes(t) ?? false)}
                >
                  {t === 'expense' ? 'Gasto' : t === 'income' ? 'Ingreso' : 'Transferencia'}
                </button>
              ))}
            </div>
          </fieldset>

          {/* Estado */}
          <fieldset>
            <legend className={legendClass}>Estado</legend>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {(['cleared', 'pending', 'reconciled'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => patch({ statuses: toggleInArray(filter.statuses, s) })}
                  aria-pressed={filter.statuses?.includes(s) ?? false}
                  className={chipClass(filter.statuses?.includes(s) ?? false)}
                >
                  {s === 'cleared' ? 'Confirmado' : s === 'pending' ? 'Pendiente' : 'Conciliado'}
                </button>
              ))}
            </div>
          </fieldset>

          {/* Exclusion y sin categoria */}
          <label className="text-sm text-slate-300">
            Estadísticas
            <select
              value={filter.excluded ?? 'all'}
              onChange={(e) => {
                const v = e.target.value as NonNullable<TxFilter['excluded']>;
                patch({ excluded: v === 'all' ? undefined : v });
              }}
              className={`${controlClass} mt-1 w-full`}
            >
              <option value="all">Todos</option>
              <option value="exclude">Solo los que cuentan</option>
              <option value="only">Solo excluidos</option>
            </select>
          </label>
          <label className="flex items-end gap-2 text-sm text-slate-300">
            <input
              type="checkbox"
              checked={filter.onlyUncategorized ?? false}
              onChange={(e) => patch({ onlyUncategorized: e.target.checked || undefined })}
              className="mb-2 h-4 w-4"
            />
            Solo sin categoría
          </label>
        </div>
      )}
    </div>
  );
}

function AmountField({
  label,
  value,
  parsed,
  onChange,
  onCommit,
}: {
  label: string;
  value: string;
  parsed: ReturnType<typeof parseAmountInput>;
  onChange: (value: string) => void;
  onCommit: () => void;
}) {
  return (
    <label className="text-sm text-slate-300">
      {label} (€, sin signo)
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        placeholder="0,00"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onCommit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onCommit();
        }}
        aria-invalid={parsed.invalid}
        className={`${controlClass} mt-1 w-full ${parsed.invalid ? 'border-red-500' : ''}`}
      />
      {parsed.invalid && <span className="mt-0.5 block text-xs text-red-400">Escribe solo números, p. ej. 12,50.</span>}
      {!parsed.invalid && parsed.signIgnored && (
        <span className="mt-0.5 block text-xs text-amber-400">
          No hace falta el signo: se ignora. Para ver solo gastos o solo entradas, elige el sentido arriba.
        </span>
      )}
    </label>
  );
}

function chipClass(active: boolean): string {
  return [
    'rounded-full border px-2.5 py-1 text-xs',
    active
      ? 'border-indigo-500 bg-indigo-600/20 text-indigo-200'
      : 'border-slate-700 text-slate-300 hover:bg-slate-800',
  ].join(' ');
}
