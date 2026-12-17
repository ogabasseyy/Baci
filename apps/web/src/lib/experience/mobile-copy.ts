import { parse } from '@babel/parser';
import { mobileJsxText } from './mobile-jsx-text';

// Only JSX text can be edited. Never interpolate generated code or replace strings in handlers.
export function mobileCopy(source: string) {
  if (source.length > 262144) return null;
  let tree: ReturnType<typeof parse>;
  try {
    tree = parse(source, {
      sourceType: 'module',
      plugins: ['jsx', 'typescript'],
    });
  } catch {
    return null;
  }
  const headings: Array<{ start: number; end: number; title: string } | null> =
    [];
  JSON.stringify(tree, (_, node) => {
    if (
      node?.type === 'JSXElement' &&
      node.openingElement.name.type === 'JSXIdentifier' &&
      node.openingElement.name.name === 'h1'
    ) {
      const [child] = node.children;
      headings.push(
        node.children.length === 1 &&
          child.type === 'JSXText' &&
          child.value.replace(/\s+/g, ' ').trim().length > 0 &&
          child.value.length <= 180
          ? {
              title: child.value.replace(/\s+/g, ' ').trim(),
              start: child.start,
              end: child.end,
            }
          : null
      );
    }
    return node;
  });
  const heading = headings[0];
  if (headings.length !== 1 || !heading) return null;
  return {
    title: heading.title,
    replace(title: string) {
      if (!title.trim() || title.length > 180 || /[<>{}\r\n]/.test(title))
        throw Error('INVALID_COPY');
      return (
        source.slice(0, heading.start) +
        mobileJsxText(title.trim()) +
        source.slice(heading.end)
      );
    },
  };
}
