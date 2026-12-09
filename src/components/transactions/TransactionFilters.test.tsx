// Comportamiento de la barra de filtros de Movimientos (diciembre 2026): el importe se aplica
// mientras escribes (sin salir del campo), la subcategoria depende de la categoria y los
// desplegables van en orden alfabetico.
import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Account, Category, Tag } from '../../db/schema';
import type { TxFilter } from '../../lib/transactionFilters';
import { TransactionFilters } from './TransactionFilters';

function cat(id: string, name: string, parentId: string | null = null): Category {
  return { id, profileId: 'A', name, parentId, kind: 'expense', color: null, icon: null, archivedAt: null, sortOrder: 0, createdAt: 1, updatedAt: 1 } as Category;
}

const categories = [
  cat('vac', 'Vacaciones'),
  cat('coche', 'Coche'),
  cat('vac-ocio', 'Ocio', 'vac'),
  cat('vac-comida', 'Comida', 'vac'),
  cat('coche-gas', 'Gasolina', 'coche'),
];
const accounts = [
  { id: 'rev', name: 'Revolut', archivedAt: null },
  { id: 'ib', name: 'Ibercaja', archivedAt: null },
] as Account[];
const tags: Tag[] = [];

let lastFilter: TxFilter = {};
function Harness() {
  const [filter, setFilter] = useState<TxFilter>({});
  lastFilter = filter;
  return (
    <TransactionFilters filter={filter} onChange={setFilter} accounts={accounts} categories={categories} tags={tags} />
  );
}

function optionLabels(select: HTMLElement): string[] {
  return within(select).getAllByRole('option').map((o) => o.textContent ?? '');
}

describe('TransactionFilters', () => {
  it('aplica el importe minimo mientras se escribe, sin signo', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: /Filtros/ }));
    await user.type(screen.getByLabelText(/Mínimo/), '-50');
    await waitFor(() => expect(lastFilter.absAmountMinCents).toBe(5000));
    expect(screen.getByText(/No hace falta el signo/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Quitar filtro Importe ≥ 50 €' })).toBeInTheDocument();
  });

  it('ordena las categorias y filtra las subcategorias por la categoria elegida', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: /Filtros/ }));
    const catSelect = screen.getByLabelText('Categoría');
    const subSelect = screen.getByLabelText('Subcategoría');
    expect(optionLabels(catSelect)).toEqual(['Todas', 'Coche', 'Vacaciones']);
    expect(optionLabels(subSelect)).toEqual(['Todas', 'Comida (Vacaciones)', 'Gasolina (Coche)', 'Ocio (Vacaciones)']);

    await user.selectOptions(catSelect, 'vac');
    expect(optionLabels(screen.getByLabelText('Subcategoría'))).toEqual(['Todas', 'Comida', 'Ocio']);
    await user.selectOptions(screen.getByLabelText('Subcategoría'), 'vac-ocio');
    expect(lastFilter).toMatchObject({ categoryIds: ['vac'], subcategoryIds: ['vac-ocio'] });

    await user.selectOptions(screen.getByLabelText('Categoría'), 'coche');
    expect(lastFilter).toMatchObject({ categoryIds: ['coche'], subcategoryIds: undefined });
  });

  it('las cuentas salen en orden alfabetico y un chip quita su filtro', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: /Filtros/ }));
    const ib = screen.getByRole('button', { name: 'Ibercaja' });
    const rev = screen.getByRole('button', { name: 'Revolut' });
    expect(ib.compareDocumentPosition(rev) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(ib);
    expect(lastFilter.accountIds).toEqual(['ib']);
    await user.click(screen.getByRole('button', { name: 'Quitar filtro Cuenta: Ibercaja' }));
    expect(lastFilter.accountIds).toBeUndefined();
  });
});
