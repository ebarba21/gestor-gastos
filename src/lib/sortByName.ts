// Orden alfabetico para desplegables y listas de eleccion (diciembre 2026). Funciones PURAS.
// Usa el orden del espanol: sin distinguir mayusculas ni acentos ("Ágora" junto a "agua"), la
// enie en su sitio y los numeros por valor ("Cuenta 2" antes que "Cuenta 10").
const collator = new Intl.Collator('es', { sensitivity: 'base', numeric: true });

export function compareNames(a: string, b: string): number {
  return collator.compare(a.trim(), b.trim());
}

// Devuelve una copia ordenada por nombre (no muta la entrada). Por defecto usa `name`; para
// entidades con otro campo de nombre (comercios: canonicalName) se pasa el selector.
export function sortByName<T extends { name: string }>(items: readonly T[]): T[];
export function sortByName<T>(items: readonly T[], getName: (item: T) => string): T[];
export function sortByName<T>(items: readonly T[], getName?: (item: T) => string): T[] {
  const nameOf = getName ?? ((item: T) => (item as unknown as { name: string }).name);
  return [...items].sort((a, b) => compareNames(nameOf(a), nameOf(b)));
}
