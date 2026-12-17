import type { Element, ElementContent, Root } from 'hast';
import { fromHtml } from 'hast-util-from-html';
import { toHtml } from 'hast-util-to-html';

export interface DescriptionTarget {
  id: string;
  slug: string;
  name: string;
  href: string;
}
interface CurrentProduct {
  id: string | number;
  slug?: string;
  name: string;
}

const excluded = new Set([
  'a',
  'code',
  'pre',
  'script',
  'style',
  'textarea',
  'button',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
]);
const continuation =
  /^[\p{L}\p{N}_+/-]|^\s+(?:pro|max|plus|ultra|mini|lite|fe|se|air|edge|fold|flip)\b/iu;

export function linkDescription(
  html: string,
  current: CurrentProduct,
  rows: DescriptionTarget[]
) {
  if (!current.slug || !html || !rows.length) return html;
  const slug = current.slug.toLowerCase();
  const candidates = new Map<string, DescriptionTarget | null>();
  const lowerHtml = html.toLowerCase();
  for (const row of rows) {
    const name = row.name.trim().toLowerCase();
    if (name.length < 5 || !name.includes(' ') || !lowerHtml.includes(name))
      continue;
    // Keep rejected names as blockers so shorter models cannot match inside them.
    const reject =
      candidates.has(name) ||
      row.id === String(current.id) ||
      row.slug.toLowerCase() === slug ||
      name === current.name.trim().toLowerCase() ||
      !/^\/[a-z0-9-]+\/[a-z0-9-]+$/i.test(row.href) ||
      row.href.toLowerCase().endsWith('/' + slug);
    candidates.set(name, reject ? null : row);
  }
  if (!candidates.size) return html;
  const names = [...candidates.keys()].sort((a, b) => b.length - a.length);
  const tree = fromHtml(html, { fragment: true });
  const used = new Set<string>();
  function split(value: string): ElementContent[] {
    const text = value.toLowerCase();
    const parts: ElementContent[] = [];
    let start = 0,
      skip = 0;
    for (const match of text.matchAll(/(?<![\p{L}\p{N}_/+@-])[\p{L}\p{N}]/gu)) {
      const i = match.index;
      if (i < skip) continue;
      if (used.size >= 3) break;
      const name = names.find((n) => text.startsWith(n, i));
      if (!name) continue;
      skip = i + name.length;
      const target = candidates.get(name);
      if (
        !target ||
        used.has(target.href) ||
        continuation.test(value.slice(skip)) ||
        value.slice(i, skip).toLowerCase() !== name
      )
        continue;
      used.add(target.href);
      parts.push(
        { type: 'text', value: value.slice(start, i) },
        {
          type: 'element',
          tagName: 'a',
          properties: { href: target.href },
          children: [{ type: 'text', value: value.slice(i, skip) }],
        }
      );
      start = skip;
    }
    parts.push({ type: 'text', value: value.slice(start) });
    return parts;
  }
  function visit(node: Root | Element) {
    for (let i = 0; i < node.children.length && used.size < 3; i++) {
      const child = node.children[i];
      if (child.type === 'element' && !excluded.has(child.tagName))
        visit(child);
      if (child.type === 'text') {
        const parts = split(child.value);
        node.children.splice(i, 1, ...parts);
        i += parts.length - 1;
      }
    }
  }
  visit(tree);
  return used.size ? toHtml(tree) : html;
}
