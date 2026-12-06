'use client';

import { List } from 'lucide-react';
import { useEffect, useState } from 'react';

export interface TocItem {
  id: string;
  text: string;
  level: number;
}

interface TableOfContentsProps {
  /**
   * Optional server-extracted headings. Supplying `items` from SSR renders the
   * Table of Contents in the initial HTML payload so hydration causes zero CLS.
   */
  items?: TocItem[];
}

function collectHeadings(setHeadings: (items: TocItem[]) => void): void {
  const container = document.querySelector('.blog-content-renderer');
  if (!container) return;

  const elements = container.querySelectorAll('h2[id], h3[id], h4[id]');
  const collected: TocItem[] = Array.from(elements).map((el) => ({
    id: el.id,
    text: el.textContent || '',
    level: Number(el.tagName[1]),
  }));
  setHeadings(collected);
}

function getHeadingIndentClass(level: number): string {
  if (level >= 4) {
    return 'pl-8';
  }

  if (level === 3) {
    return 'pl-4';
  }

  return '';
}

export function TableOfContents({ items }: TableOfContentsProps = {}) {
  const [domHeadings, setDomHeadings] = useState<TocItem[]>([]);
  const [activeId, setActiveId] = useState('');
  const headings = items ?? domHeadings;
  const hasServerItems = items !== undefined;

  useEffect(() => {
    if (hasServerItems) return;
    collectHeadings(setDomHeadings);
  }, [hasServerItems]);

  useEffect(() => {
    if (headings.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActiveId(entry.target.id);
          }
        }
      },
      { rootMargin: '-80px 0px -60% 0px' }
    );

    for (const { id } of headings) {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    }

    return () => observer.disconnect();
  }, [headings]);

  if (headings.length < 3) return null;

  return (
    <nav
      aria-label="Table of contents"
      className="mb-8 rounded-lg border border-border/50 bg-muted/50 p-4"
    >
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-foreground">
          <span className="flex items-center gap-2">
            <List className="size-4" />
            In this article ({headings.length} sections)
          </span>
          <span
            aria-hidden="true"
            className="text-xs text-muted-foreground transition-transform group-open:rotate-180"
          >
            ▾
          </span>
        </summary>
        <ul className="mt-3 space-y-1.5 border-t border-border/40 pt-3">
          {headings.map((heading) => (
            <li key={heading.id}>
              <a
                href={`#${heading.id}`}
                className={`block text-sm transition-colors hover:text-foreground ${getHeadingIndentClass(
                  heading.level
                )} ${
                  activeId === heading.id
                    ? 'font-medium text-primary'
                    : 'text-muted-foreground'
                }`}
              >
                {heading.text}
              </a>
            </li>
          ))}
        </ul>
      </details>
    </nav>
  );
}
