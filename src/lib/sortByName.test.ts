import { describe, it, expect } from 'vitest';
import { compareNames, sortByName } from './sortByName';

describe('sortByName', () => {
  it('ordena sin distinguir mayusculas ni acentos y con la enie en su sitio', () => {
    const list = [{ name: 'Ocio' }, { name: 'ahorro' }, { name: 'Ñoquis' }, { name: 'Ágora' }, { name: 'Niños' }];
    expect(sortByName(list).map((x) => x.name)).toEqual(['Ágora', 'ahorro', 'Niños', 'Ñoquis', 'Ocio']);
  });

  it('ordena los numeros por valor y no muta la entrada', () => {
    const list = [{ name: 'Cuenta 10' }, { name: 'Cuenta 2' }];
    const sorted = sortByName(list);
    expect(sorted.map((x) => x.name)).toEqual(['Cuenta 2', 'Cuenta 10']);
    expect(list[0]!.name).toBe('Cuenta 10');
  });

  it('acepta un selector de nombre', () => {
    const list = [{ canonicalName: 'Zara' }, { canonicalName: 'bonÀrea' }];
    expect(sortByName(list, (m) => m.canonicalName).map((m) => m.canonicalName)).toEqual(['bonÀrea', 'Zara']);
  });

  it('compareNames ignora espacios sobrantes', () => {
    expect(compareNames(' coche', 'Coche')).toBe(0);
  });
});
