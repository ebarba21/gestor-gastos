// Seccion Movimientos: listado virtualizado con filtros, busqueda, orden, seleccion
// multiple, edicion/borrado masivo (con confirmacion y recuento) y acciones de movimientos
// especiales. Toda la logica vive en transactionService/transactionFilters; aqui solo
// orquestacion de UI y estado local de la pagina.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { MOBILE_QUERY, useMediaQuery } from '../../hooks/useMediaQuery';
import { useSearchParams } from 'react-router-dom';
import type { Transaction } from '../../db/schema';
import { useTransactions } from '../../hooks/useTransactions';
import {
  filterTransactions,
  sortTransactions,
  type TxFilter,
  type TxSort,
  type SortField,
} from '../../lib/transactionFilters';
import { transactionService } from '../../services/transactionService';
import { EmptyState, ConfirmDialog, SwipeRow, VirtualList, type DialogButton } from '../common';
import { useToast } from '../../context/ToastContext';
import { TransactionRow, ROW_HEIGHT } from './TransactionRow';
import { computeIncomeCategoryIds } from '../../services/statsService';
import { TransactionFilters } from './TransactionFilters';
import { mergeSmartFilter, parseSmartSearch } from '../../lib/smartSearch';
import { todayISO } from '../../lib/dates';
import { summarizeAmounts } from '../../lib/movementFilterUi';
import { formatCents } from '../../lib/money';
import { TransactionFormModal } from './TransactionFormModal';
import { BulkEditModal } from './BulkEditModal';
import { SplitModal } from './SplitModal';
import { TransferModal } from './TransferModal';
import { RefundModal } from './RefundModal';
import { RowActionsModal } from './RowActionsModal';

const LOCALE = 'es-ES';
const CURRENCY = 'EUR';
const LIST_HEIGHT = 600;
// En PC la lista ocupa el alto de la ventana disponible (menos cabecera, buscador y orden) en
// lugar de una caja fija de 600 px que dejaba media pantalla vacia en monitores altos.
const DESKTOP_LIST_CHROME = 250;

function useDesktopListHeight(enabled: boolean): number {
  const compute = () =>
    typeof window === 'undefined' ? LIST_HEIGHT : Math.max(LIST_HEIGHT - 200, window.innerHeight - DESKTOP_LIST_CHROME);
  const [height, setHeight] = useState<number>(compute);
  useEffect(() => {
    if (!enabled) return;
    const onResize = () => setHeight(compute());
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [enabled]);
  return enabled ? height : LIST_HEIGHT;
}

const SORT_FIELDS: { field: SortField; label: string }[] = [
  { field: 'date', label: 'Fecha' },
  { field: 'concept', label: 'Concepto' },
  { field: 'amount', label: 'Importe' },
  { field: 'category', label: 'Categoría' },
  { field: 'account', label: 'Cuenta' },
  { field: 'type', label: 'Tipo' },
  { field: 'status', label: 'Estado' },
];

// Filtro y orden recordados durante la sesion del navegador, por perfil (diciembre 2026): si vas a
// otra seccion y vuelves, la lista sigue filtrada igual. Solo se guardan los criterios (ids y
// texto de busqueda) en sessionStorage del propio dispositivo, nunca movimientos. Si el
// almacenamiento no esta disponible (modo privado estricto, vista previa) se ignora.
const FILTER_STORAGE_PREFIX = 'gestor-gastos:movimientos:filtro:';

interface StoredListState {
  filter: TxFilter;
  sort: TxSort;
}

function readStoredListState(profileId: string): StoredListState | null {
  try {
    const raw = sessionStorage.getItem(FILTER_STORAGE_PREFIX + profileId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredListState>;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.filter !== 'object' || !parsed.filter) return null;
    const sort =
      parsed.sort && typeof parsed.sort.field === 'string' && (parsed.sort.dir === 'asc' || parsed.sort.dir === 'desc')
        ? parsed.sort
        : DEFAULT_SORT;
    return { filter: { ...parsed.filter, hideSplitChildren: true }, sort };
  } catch {
    return null;
  }
}

function writeStoredListState(profileId: string, state: StoredListState): void {
  try {
    sessionStorage.setItem(FILTER_STORAGE_PREFIX + profileId, JSON.stringify(state));
  } catch {
    // Sin almacenamiento de sesion: el filtro simplemente no se recuerda.
  }
}

const DEFAULT_SORT: TxSort = { field: 'date', dir: 'desc' };

export function TransactionsSection() {
  const isMobile = useMediaQuery(MOBILE_QUERY);
  const listHeight = useDesktopListHeight(!isMobile);
  const {
    profileId,
    transactions,
    accounts,
    categories,
    tags,
    merchants,
    loading,
    error,
    reload,
    accountNames,
    categoryNames,
    merchantNames,
  } = useTransactions();
  const { showToast } = useToast();

  // Filtro inicial: si se llega desde el resumen de importacion (?importBatchId=...), la lista
  // arranca ya filtrada por ese lote (ampliacion fase 6, "enlace a dashboard filtrado").
  const [searchParams, setSearchParams] = useSearchParams();
  const initialImportBatchId = searchParams.get('importBatchId') ?? undefined;
  // ?q=...: busqueda con sintaxis precargada (enlaces desde el cierre de mes o los informes).
  const initialQuery = searchParams.get('q') ?? undefined;
  // Un enlace con filtro (?importBatchId, ?q) manda sobre lo recordado.
  const [stored] = useState(() =>
    initialImportBatchId || initialQuery ? null : readStoredListState(profileId),
  );
  const [filter, setFilter] = useState<TxFilter>(
    () =>
      stored?.filter ?? {
        hideSplitChildren: true,
        importBatchId: initialImportBatchId,
        search: initialQuery,
      },
  );
  const [sort, setSort] = useState<TxSort>(() => stored?.sort ?? DEFAULT_SORT);
  // Cambio de perfil sin desmontar la seccion: se carga lo recordado de ese perfil.
  const [filterProfileId, setFilterProfileId] = useState(profileId);
  if (filterProfileId !== profileId) {
    const other = readStoredListState(profileId);
    setFilterProfileId(profileId);
    setFilter(other?.filter ?? { hideSplitChildren: true });
    setSort(other?.sort ?? DEFAULT_SORT);
  }
  useEffect(() => {
    if (filterProfileId === profileId) writeStoredListState(profileId, { filter, sort });
  }, [profileId, filterProfileId, filter, sort]);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // Modales / dialogos.
  // ?nuevo=1 (boton + de la barra inferior del movil) abre directamente el alta.
  const [creating, setCreating] = useState(() => searchParams.get('nuevo') === '1');
  useEffect(() => {
    if (searchParams.get('nuevo') === '1') {
      setCreating(true);
      const next = new URLSearchParams(searchParams);
      next.delete('nuevo');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [actionsFor, setActionsFor] = useState<Transaction | null>(null);
  const [splitFor, setSplitFor] = useState<Transaction | null>(null);
  const [refundFor, setRefundFor] = useState<Transaction | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ ids: string[]; count: number } | null>(null);

  // Lista filtrada y ordenada (memoizada). El aislamiento ya lo garantiza el hook.
  // Busqueda con sintaxis ("mercadona octubre", ">100 restaurantes", "#viaje"): lo que se
  // reconoce se convierte en filtros y se ensena como chips; el resto busca en concepto y notas.
  const smart = useMemo(
    () => (filter.search ? parseSmartSearch(filter.search, { categories, accounts, tags, today: todayISO() }) : null),
    [filter.search, categories, accounts, tags],
  );
  const effectiveFilter = useMemo(
    () => (smart ? mergeSmartFilter({ ...filter, search: undefined }, smart.filter) : filter),
    [smart, filter],
  );
  const visible = useMemo(() => {
    const filtered = filterTransactions(transactions, effectiveFilter);
    return sortTransactions(filtered, sort, { accountNames, categoryNames });
  }, [transactions, effectiveFilter, sort, accountNames, categoryNames]);
  const summary = useMemo(() => summarizeAmounts(visible), [visible]);
  const isFiltering = visible.length !== transactions.filter((t) => t.parentId === null).length;
  const incomeCategoryIds = useMemo(() => computeIncomeCategoryIds(categories), [categories]);

  const visibleIds = useMemo(() => visible.map((t) => t.id), [visible]);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.has(id));

  const selectedCount = selected.size;

  const toggleSelect = useCallback((id: string) => {
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  function toggleSelectAllVisible() {
    setSelected((cur) => {
      const next = new Set(cur);
      if (allVisibleSelected) visibleIds.forEach((id) => next.delete(id));
      else visibleIds.forEach((id) => next.add(id));
      return next;
    });
  }

  function clearSelection() {
    setSelected(new Set());
  }

  function setSortField(field: SortField) {
    setSort((cur) =>
      cur.field === field ? { field, dir: cur.dir === 'asc' ? 'desc' : 'asc' } : { field, dir: 'asc' },
    );
  }

  async function afterMutation() {
    clearSelection();
    await reload();
  }

  // Abre la confirmacion de borrado calculando el recuento real (arrastra patas de
  // transferencia y lineas de split enlazadas).
  async function openDelete(ids: string[]) {
    try {
      const effective = await transactionService.collectDeletionIds(profileId, ids);
      setDeleteTarget({ ids, count: effective.length });
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'No se pudo preparar el borrado.', 'error');
    }
  }

  const deleteButtons: DialogButton[] = deleteTarget
    ? [
        { label: 'Cancelar', variant: 'ghost' },
        {
          label: `Eliminar ${deleteTarget.count}`,
          variant: 'danger',
          onClick: async () => {
            const n = await transactionService.removeMany(profileId, deleteTarget.ids);
            showToast(`${n} movimiento(s) eliminados.`, 'success');
            await afterMutation();
          },
        },
      ]
    : [];

  const selectedIds = useMemo(() => [...selected], [selected]);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-semibold text-slate-100">Movimientos</h2>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setTransferOpen(true)}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm font-medium text-slate-200 hover:bg-slate-800"
          >
            Transferencia
          </button>
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-500"
          >
            Nuevo movimiento
          </button>
        </div>
      </div>

      {filter.importBatchId && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-800 bg-indigo-950/40 px-3 py-2 text-sm text-indigo-200">
          <span>Mostrando solo los movimientos de una importación.</span>
          <button
            type="button"
            onClick={() => setFilter((f) => ({ ...f, importBatchId: undefined }))}
            className="rounded-lg border border-indigo-700 px-2.5 py-1 text-xs font-medium hover:bg-indigo-900"
          >
            Quitar filtro
          </button>
        </div>
      )}

      <TransactionFilters
        filter={filter}
        searchChips={smart?.chips}
        onChange={(next) => setFilter({ ...next, hideSplitChildren: true })}
        accounts={accounts}
        categories={categories}
        tags={tags}
      />

      {/* Orden */}
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
        <span className="mr-1">Ordenar:</span>
        {SORT_FIELDS.map((s) => (
          <button
            key={s.field}
            type="button"
            onClick={() => setSortField(s.field)}
            aria-pressed={sort.field === s.field}
            className={[
              'rounded-lg border px-2 py-1',
              sort.field === s.field
                ? 'border-indigo-500 bg-indigo-600/20 text-indigo-200'
                : 'border-slate-700 hover:bg-slate-800',
            ].join(' ')}
          >
            {s.label}
            {sort.field === s.field ? (sort.dir === 'asc' ? ' ↑' : ' ↓') : ''}
          </button>
        ))}
      </div>

      {error && <p className="text-sm text-red-400">{error}</p>}

      {loading ? (
        <p className="text-sm text-slate-500">Cargando movimientos...</p>
      ) : transactions.length === 0 ? (
        <EmptyState
          icon="💸"
          title="Sin movimientos"
          description="Crea tu primer movimiento o importa un extracto para empezar."
        />
      ) : (
        <div className="rounded-xl border border-slate-800">
          {/* Cabecera con seleccionar todo y recuento */}
          <div className="flex items-center gap-3 border-b border-slate-800 bg-slate-900/60 px-3 py-2 text-xs text-slate-400">
            <input
              type="checkbox"
              checked={allVisibleSelected}
              onChange={toggleSelectAllVisible}
              aria-label="Seleccionar todos los visibles"
              className="h-4 w-4"
            />
            <span>
              {visible.length} movimiento(s)
              {isFiltering ? ' filtrados' : ''}
              {selectedCount > 0 ? ` · ${selectedCount} seleccionados` : ''}
            </span>
            {visible.length > 0 && (
              <span className="ml-auto flex flex-wrap justify-end gap-x-3 gap-y-0.5 tabular-nums" aria-label="Totales de lo filtrado">
                <span title="Suma de importes negativos">
                  Salidas <span className="text-slate-200">{formatCents(summary.outCents, LOCALE, CURRENCY)}</span>
                </span>
                <span title="Suma de importes positivos">
                  Entradas <span className="text-emerald-400">{formatCents(summary.inCents, LOCALE, CURRENCY)}</span>
                </span>
                <span title="Entradas menos salidas">
                  Neto{' '}
                  <span className={summary.netCents < 0 ? 'text-slate-200' : 'text-emerald-400'}>
                    {formatCents(summary.netCents, LOCALE, CURRENCY)}
                  </span>
                </span>
              </span>
            )}
          </div>

          {visible.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-slate-500">
              Ningún movimiento coincide con los filtros.
            </p>
          ) : (
            <VirtualList
              items={visible}
              rowHeight={ROW_HEIGHT}
              height={listHeight}
              keyFor={(t) => t.id}
              renderRow={(t) => (
                // Gestos en el movil: derecha abre la ficha para categorizar, izquierda abre las
                // acciones (dividir, transferencia, excluir, borrar). Los mismos botones siguen en
                // la fila (concepto y boton de acciones).
                <SwipeRow
                  className="h-full"
                  leading={{ label: 'Categorizar', className: 'bg-indigo-600 text-white', onTrigger: () => setEditing(t) }}
                  trailing={{ label: 'Acciones', className: 'bg-slate-700 text-slate-100', onTrigger: () => setActionsFor(t) }}
                >
                <TransactionRow
                  tx={t}
                  selected={selected.has(t.id)}
                  onToggleSelect={(id, ev) => {
                    ev.stopPropagation();
                    toggleSelect(id);
                  }}
                  onEdit={setEditing}
                  onActions={setActionsFor}
                  accountNames={accountNames}
                  categoryNames={categoryNames}
                  incomeCategoryIds={incomeCategoryIds}
                  merchantNames={merchantNames}
                  locale={LOCALE}
                  currency={CURRENCY}
                />
                </SwipeRow>
              )}
            />
          )}
        </div>
      )}

      {/* Barra de acciones masivas */}
      {selectedCount > 0 && (
        <div className="sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-700/50 bg-slate-900 px-4 py-3 shadow-lg">
          <span className="text-sm text-slate-200">{selectedCount} seleccionados</span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={clearSelection}
              className="rounded-lg px-3 py-1.5 text-sm text-slate-300 hover:bg-slate-800"
            >
              Limpiar
            </button>
            <button
              type="button"
              onClick={() => setBulkEditOpen(true)}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-500"
            >
              Editar
            </button>
            <button
              type="button"
              onClick={() => void openDelete(selectedIds)}
              className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-500"
            >
              Eliminar
            </button>
          </div>
        </div>
      )}

      {/* Modales */}
      <TransactionFormModal
        open={creating}
        onClose={() => setCreating(false)}
        profileId={profileId}
        accounts={accounts}
        categories={categories}
        tags={tags}
        onSaved={reload}
      />
      <TransactionFormModal
        open={editing !== null}
        onClose={() => setEditing(null)}
        profileId={profileId}
        accounts={accounts}
        categories={categories}
        tags={tags}
        onSaved={reload}
        tx={editing}
        merchantNames={merchantNames}
      />
      <TransferModal
        open={transferOpen}
        onClose={() => setTransferOpen(false)}
        profileId={profileId}
        accounts={accounts}
        onSaved={reload}
      />
      <BulkEditModal
        open={bulkEditOpen}
        onClose={() => setBulkEditOpen(false)}
        profileId={profileId}
        ids={selectedIds}
        accounts={accounts}
        categories={categories}
        tags={tags}
        onSaved={afterMutation}
      />
      <SplitModal
        open={splitFor !== null}
        onClose={() => setSplitFor(null)}
        profileId={profileId}
        tx={splitFor}
        categories={categories}
        locale={LOCALE}
        currency={CURRENCY}
        onSaved={reload}
      />
      <RefundModal
        open={refundFor !== null}
        onClose={() => setRefundFor(null)}
        profileId={profileId}
        tx={refundFor}
        transactions={transactions}
        locale={LOCALE}
        currency={CURRENCY}
        onSaved={reload}
      />
      <RowActionsModal
        open={actionsFor !== null}
        onClose={() => setActionsFor(null)}
        profileId={profileId}
        tx={actionsFor}
        accounts={accounts}
        merchants={merchants}
        merchantNames={merchantNames}
        onEdit={(t) => {
          setActionsFor(null);
          setEditing(t);
        }}
        onSplit={(t) => {
          setActionsFor(null);
          setSplitFor(t);
        }}
        onMarkRefund={(t) => {
          setActionsFor(null);
          setRefundFor(t);
        }}
        onDelete={(t) => {
          setActionsFor(null);
          void openDelete([t.id]);
        }}
        onChanged={reload}
      />
      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="Eliminar movimientos"
        message={
          deleteTarget ? (
            <span>
              Vas a eliminar <strong className="text-slate-100">{deleteTarget.count}</strong>{' '}
              movimiento(s).
              {deleteTarget.count > deleteTarget.ids.length && (
                <>
                  {' '}
                  Se incluyen patas de transferencia y líneas de split enlazadas a la selección.
                </>
              )}{' '}
              Esta acción no se puede deshacer.
            </span>
          ) : null
        }
        buttons={deleteButtons}
      />
    </section>
  );
}
