import { describe, it, expect } from 'vitest';
import type { Category } from '../db/schema';
import { syncDefaults } from '../db/index';
import {
  activeDatePreset,
  categoryFilterOptions,
  datePresetRange,
  describeActiveFilters,
  formatCentsForInput,
  parseAmountInput,
  summarizeAmounts,
  withCategory,
  withSubcategory,
} from './movementFilterUi';
import { filterTransactions } from './transactionFilters';

function cat(id: string, name: string, parentId: string | null = null, archivedAt: number | null = null): Category {
  return {
    ...syncDefaults(),
    id,
    profileId: 'A',
    name,
    parentId,
    kind: 'expense',
    color: null,
    icon: null,
    archivedAt,
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
  } as Category;
}

const CATS: Category[] = [
  cat('vac', 'Vacaciones'),
  cat('coche', 'Coche'),
  cat('casa', 'Casa'),
  cat('vac-comida', 'Comida', 'vac'),
  cat('vac-ocio', 'Ocio', 'vac'),
  cat('casa-comida', 'Comida', 'casa'),
  cat('coche-gas', 'Gasolina', 'coche'),
  cat('coche-park', 'Parking', 'coche'),
  cat('old', 'Antigua', null, 5),
  cat('coche-old', 'Peajes', 'coche', 5),
];

describe('parseAmountInput', () => {
  it('acepta coma o punto decimal y devuelve centimos enteros', () => {
    expect(parseAmountInput('12,5').cents).toBe(1250);
    expect(parseAmountInput('12.50').cents).toBe(1250);
    expect(parseAmountInput('0,07').cents).toBe(7);
    expect(parseAmountInput('100').cents).toBe(10000);
  });

  it('entiende miles en formato espanol, espacios y el simbolo del euro', () => {
    expect(parseAmountInput('1.234,56').cents).toBe(123456);
    expect(parseAmountInput('1.234').cents).toBe(123400);
    expect(parseAmountInput(' 50 € ').cents).toBe(5000);
  });

  it('descarta el signo y lo avisa', () => {
    expect(parseAmountInput('-50')).toEqual({ cents: 5000, signIgnored: true, invalid: false });
    expect(parseAmountInput('+7,5').cents).toBe(750);
  });

  it('tolera estados intermedios de escritura', () => {
    expect(parseAmountInput('')).toEqual({ signIgnored: false, invalid: false });
    expect(parseAmountInput('-')).toEqual({ signIgnored: true, invalid: false });
    expect(parseAmountInput('12,').cents).toBe(1200);
  });

  it('marca como invalido lo que no es un importe', () => {
    expect(parseAmountInput('abc').invalid).toBe(true);
    expect(parseAmountInput('1,234,5').invalid).toBe(true);
    expect(parseAmountInput('12,345').invalid).toBe(true);
    expect(parseAmountInput(',').invalid).toBe(true);
  });

  it('formatCentsForInput es el inverso legible', () => {
    expect(formatCentsForInput(1250)).toBe('12,50');
    expect(formatCentsForInput(5000)).toBe('50');
    expect(formatCentsForInput(-7)).toBe('0,07');
  });
});

describe('categoryFilterOptions', () => {
  it('ordena las categorias alfabeticamente y oculta las archivadas', () => {
    const { roots } = categoryFilterOptions(CATS, undefined);
    expect(roots.map((c) => c.name)).toEqual(['Casa', 'Coche', 'Vacaciones']);
  });

  it('sin categoria elegida ofrece todas las subcategorias con su padre', () => {
    const { subcategories } = categoryFilterOptions(CATS, undefined);
    expect(subcategories.map((s) => s.label)).toEqual([
      'Comida (Casa)',
      'Comida (Vacaciones)',
      'Gasolina (Coche)',
      'Ocio (Vacaciones)',
      'Parking (Coche)',
    ]);
  });

  it('con categoria elegida solo ofrece sus subcategorias, en orden alfabetico', () => {
    const { subcategories } = categoryFilterOptions(CATS, 'coche');
    expect(subcategories.map((s) => s.label)).toEqual(['Gasolina', 'Parking']);
  });
});

describe('cascada categoria y subcategoria', () => {
  it('cambiar de categoria quita una subcategoria que ya no le pertenece', () => {
    const f = withCategory({ categoryIds: ['vac'], subcategoryIds: ['vac-ocio'] }, 'coche', CATS);
    expect(f).toMatchObject({ categoryIds: ['coche'], subcategoryIds: undefined });
  });

  it('mantiene la subcategoria si sigue perteneciendo a la categoria', () => {
    const f = withCategory({ subcategoryIds: ['coche-gas'] }, 'coche', CATS);
    expect(f.subcategoryIds).toEqual(['coche-gas']);
  });

  it('volver a "Todas" las categorias quita tambien la subcategoria', () => {
    const f = withCategory({ categoryIds: ['coche'], subcategoryIds: ['coche-gas'] }, undefined, CATS);
    expect(f.categoryIds).toBeUndefined();
    expect(f.subcategoryIds).toBeUndefined();
  });

  it('elegir una subcategoria fija su categoria padre', () => {
    expect(withSubcategory({}, 'vac-comida', CATS)).toMatchObject({
      categoryIds: ['vac'],
      subcategoryIds: ['vac-comida'],
    });
    expect(withSubcategory({ categoryIds: ['vac'], subcategoryIds: ['vac-ocio'] }, undefined, CATS)).toMatchObject({
      categoryIds: ['vac'],
      subcategoryIds: undefined,
    });
  });
});

describe('atajos de fecha', () => {
  const today = '2026-12-09';
  it('calcula los rangos', () => {
    expect(datePresetRange('thisMonth', today)).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(datePresetRange('lastMonth', today)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(datePresetRange('last30', today)).toEqual({ from: '2026-11-10', to: today });
    expect(datePresetRange('thisYear', today)).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(datePresetRange('lastYear', today)).toEqual({ from: '2025-01-01', to: '2025-12-31' });
  });

  it('reconoce el atajo activo solo si coinciden ambas fechas', () => {
    expect(activeDatePreset({ dateFrom: '2026-11-01', dateTo: '2026-11-30' }, today)).toBe('lastMonth');
    expect(activeDatePreset({ dateFrom: '2026-11-01' }, today)).toBeUndefined();
  });
});

describe('describeActiveFilters', () => {
  const names = {
    accountNames: new Map([['ib', 'Ibercaja']]),
    categoryNames: new Map(CATS.map((c) => [c.id, c.name])),
    tagNames: new Map([['t1', 'viaje']]),
  };

  it('crea un chip por cada condicion activa y cada uno se quita solo', () => {
    const filter = {
      accountIds: ['ib'],
      categoryIds: ['coche'],
      subcategoryIds: ['coche-gas'],
      tagIds: ['t1'],
      direction: 'out' as const,
      absAmountMinCents: 5000,
      dateFrom: '2026-11-01',
      dateTo: '2026-11-30',
      search: 'texto',
      hideSplitChildren: true,
    };
    const chips = describeActiveFilters(filter, names, '2026-12-09');
    expect(chips.map((c) => c.label)).toEqual([
      'Cuenta: Ibercaja',
      'Categoría: Coche',
      'Subcategoría: Gasolina',
      '#viaje',
      'Mes pasado',
      'Solo salidas (−)',
      'Importe ≥ 50 €',
    ]);
    const catChip = chips.find((c) => c.key === 'cat-coche')!;
    const afterCat = catChip.remove(filter);
    expect(afterCat.categoryIds).toBeUndefined();
    expect(afterCat.subcategoryIds).toBeUndefined();
    expect(afterCat.accountIds).toEqual(['ib']);
    const dateChip = chips.find((c) => c.key === 'dates')!;
    expect(dateChip.remove(filter)).toMatchObject({ dateFrom: undefined, dateTo: undefined });
  });

  it('describe rangos de importe y fechas sueltas', () => {
    const chips = describeActiveFilters(
      { absAmountMinCents: 1000, absAmountMaxCents: 2550, dateFrom: '2026-03-05', onlyUncategorized: true },
      names,
      '2026-12-09',
    );
    expect(chips.map((c) => c.label)).toEqual(['Desde 05/03/2026', 'Importe 10 € a 25,50 €', 'Sin categoría']);
  });

  it('sin filtros no hay chips', () => {
    expect(describeActiveFilters({ hideSplitChildren: true }, names, '2026-12-09')).toEqual([]);
  });
});

describe('sentido del importe en filterTransactions', () => {
  it('salidas son importes negativos y entradas positivos, con rango sin signo', () => {
    const list = [
      { id: 'a', amountCents: -6000 },
      { id: 'b', amountCents: -2000 },
      { id: 'c', amountCents: 6000 },
    ].map((t) => ({ ...t, parentId: null, tagIds: [], date: '2026-01-01', concept: 'x', notes: null })) as never[];
    const ids = (f: object) => filterTransactions(list, f).map((t) => (t as { id: string }).id);
    expect(ids({ direction: 'out' })).toEqual(['a', 'b']);
    expect(ids({ direction: 'in' })).toEqual(['c']);
    expect(ids({ absAmountMinCents: 5000 })).toEqual(['a', 'c']);
    expect(ids({ direction: 'out', absAmountMinCents: 5000 })).toEqual(['a']);
  });
});

describe('summarizeAmounts', () => {
  it('suma salidas, entradas y neto en centimos', () => {
    expect(summarizeAmounts([{ amountCents: -1050 }, { amountCents: -200 }, { amountCents: 3000 }])).toEqual({
      count: 3,
      outCents: -1250,
      inCents: 3000,
      netCents: 1750,
    });
  });
});
