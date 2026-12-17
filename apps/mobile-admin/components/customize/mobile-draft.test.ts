import { expect, it, vi } from 'vitest';

vi.mock('@/lib/api-client', () => ({ apiClient: vi.fn() }));

import { headingInput, readHeading } from './mobile-draft';

it('sends only the editable heading and accepts a replacement for that exact block', () => {
  const config = headingInput('Before');
  const after = headingInput('After');
  expect(readHeading(after, 'Before')).toBe('After');
  expect(() => readHeading(config, 'Before')).toThrow();
  expect(() => readHeading({ ...after, content: [] }, 'Before')).toThrow();
  expect(() => readHeading(headingInput('{x}'), 'Before')).toThrow();
});

import { resolveEditor } from './mobile-draft';

it('only asks for a choice when there are two editable designs', () => {
  expect(resolveEditor(null)).toBe('template');
  const draft = { version: 9, title: 'Orbit' };
  expect(resolveEditor(draft, { isDefault: true, canEdit: true })).toBe(
    'custom'
  );
  expect(resolveEditor(draft, { isDefault: false, canEdit: true })).toBe(
    'choose'
  );
  expect(resolveEditor(draft, { isDefault: false, canEdit: false })).toBe(
    'custom'
  );
  expect(() => resolveEditor(draft, { degraded: true })).toThrow();
});
it('respects a full-code store when the server suppresses legacy settings', () => {
  expect(
    resolveEditor(
      { version: 3, title: null },
      { authoringMode: 'full-code', canEdit: false }
    )
  ).toBe('custom');
});

import { templateHeadline } from './mobile-draft';

it('changes only the selected template title and preserves layout and settings', () => {
  const before = headingInput('Original');
  const other = { type: 'Footer', props: { id: 'footer' } };

  const config = {
    ...before,
    content: [before.content[0], other],
    zones: { items: [] },
  };
  const updated = templateHeadline(config)?.replace('New');
  expect(updated?.content[0].props.title).toBe('New');
  expect(updated?.content[1]).toBe(other);
  expect(updated?.zones).toBe(config.zones);
  expect(before.content[0].props.title).toBe('Original');
  expect(
    templateHeadline({
      ...config,
      content: [config.content[0], config.content[0]],
    })
  ).toBeNull();
});

import { pageDraft } from './mobile-draft';

it('selects saved subpage content or a new page label without mutating home', () => {
  const source = {
    title: 'Home',
    version: 3,
    pages: { '/pages/team': { title: 'Meet us', design: null } },
  };
  expect(pageDraft(source, '/')).toBe(source);
  expect(pageDraft(source, '/pages/team').title).toBe('Meet us');
  expect(pageDraft(source, '/pages/our-story').title).toBe('Our story');
});

import { editablePages } from './mobile-draft';

it('lists only mobile-editable routes, including existing product pages and a new valid page', () => {
  const product = '/products/[handle]';
  const paths = [
    '/',
    '/pages/story/one',
    `/pages/${'a'.repeat(56)}`,
    product,
    '/pages/hello',
    '/pages/hello',
  ];
  expect(editablePages(paths, '/pages/new', true)).toEqual([
    '/',
    product,
    '/pages/hello',
    '/collections/[handle]',
    '/pages/new',
  ]);
  expect(editablePages(undefined, product)).not.toContain(product);
  expect(editablePages([], '/')).not.toContain('/collections/[handle]');
});
it('uses sentence case for new page slugs without rewriting saved titles', () => {
  const draft = { version: 1, title: 'Studio', design: null };
  expect(pageDraft(draft, '/pages/listening-room').title).toBe(
    'Listening room'
  );
  expect(
    pageDraft(
      { ...draft, pages: { '/pages/music': { title: 'iPod', design: null } } },
      '/pages/music'
    ).title
  ).toBe('iPod');
});
