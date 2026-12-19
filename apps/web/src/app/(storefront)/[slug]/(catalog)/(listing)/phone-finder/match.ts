export type Phone = {
  id: string;
  model: string;
  name: string;
  price: number;
  storage: number;
  ram: number;
  condition: string;
  image: string;
  href: string;
  battery: number;
  refresh: number;
  camera: number;
  network: string;
  chip: string;
  screen: string;
  charging: number;
};
export function parseGB(value: unknown) {
  const m = String(value ?? '')
    .trim()
    .match(/^(\d+(?:\.\d+)?)\s*(GB|TB|G|T)?(?:\s*\+.*)?$/i);
  return m ? Number(m[1]) * (/^t/i.test(m[2] || '') ? 1024 : 1) : 0;
}
export const scores: Record<string, (p: Phone) => number> = {
  'Battery capacity': (p) => Math.min(p.battery, 8000) / 8000,
  '5G': (p) => Number(p.network === '5G'),
  'More RAM': (p) => Math.min(p.ram, 16) / 16,
  Storage: (p) => Math.min(p.storage, 512) / 512,
  'Smooth display': (p) => Math.min(p.refresh, 144) / 144,
  'Fast charging': (p) => Math.min(p.charging, 120) / 120,
};
export function shortlist(
  phones: Phone[],
  budget: number,
  min: number,
  condition: string,
  picks: string[]
) {
  const eligible = phones.filter(
    (p) =>
      p.price > 0 &&
      p.price <= budget &&
      p.storage >= min &&
      (condition === 'any' || p.condition === condition)
  );
  const score = (p: Phone) =>
    picks.reduce(
      (s, k, i) => s + (scores[k]?.(p) ?? 0) * (i === 0 ? 1.5 : 1),
      0
    );
  const models = new Set<string>();
  return eligible
    .sort(
      (a, b) =>
        score(b) - score(a) || a.price - b.price || a.name.localeCompare(b.name)
    )
    .filter((p) => {
      if (models.has(p.model)) return false;
      models.add(p.model);
      return true;
    });
}

export function resolvePair(
  phones: Phone[],
  value: string | string[] | undefined
): Phone[] {
  if (typeof value !== 'string') return [];
  const ids = value.split(',');
  if (ids.length !== 2 || ids[0] === ids[1]) return [];
  const first = phones.find((p) => p.id === ids[0]);
  const second = phones.find((p) => p.id === ids[1]);
  return first && second ? [first, second] : [];
}
