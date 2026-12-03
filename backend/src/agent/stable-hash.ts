import { createHash } from 'node:crypto';

export function stableHash(value: unknown): string {
  function sorted(item: unknown): unknown {
    if (Array.isArray(item)) return item.map(sorted);
    if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).sort(([a],[b]) => a.localeCompare(b)).map(([key,val]) => [key,sorted(val)]));
    return item;
  }
  return createHash('sha256').update(JSON.stringify(sorted(value))).digest('hex');
}
