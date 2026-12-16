import { expect, it } from 'vitest';
import { applyTemplateDesign, templateDesign } from './design';

const base = {
  root: {},
  content: ['Header', 'Hero', 'Text', 'ProductGrid', 'Footer'].map((type) => ({
    type,
    props: { id: type, title: type },
  })),
};
it('reorders the entire template without losing navigation, products or original content', () => {
  const design = {
    layout: 'gallery',
    accent: '#084936',
    image: 'waves',
    note: 'Summer',
    placement: 'top',
  } as const;
  const result = applyTemplateDesign(base, design);
  expect(result.content.map((b) => b.type)).toEqual([
    'Header',
    'Image',
    'Text',
    'ProductGrid',
    'Hero',
    'Text',
    'Footer',
  ]);
  expect(result.content[1].props.aspectRatio).toBe('16/9');
  expect(result.theme?.colors?.primary).toBe(design.accent);
  expect(applyTemplateDesign(result, design)).toEqual(result);
  expect(base.content).toHaveLength(5);
});
it('round trips added sections and keeps an independent accent when only editing content', () => {
  const original = {
    ...base,
    theme: { colors: { primary: '#333333', accent: '#000000' } },
  };
  const sections = [{ title: 'Details', body: 'Hand finished' }];
  const result = applyTemplateDesign(original, {
    ...templateDesign(original),
    sections,
  });
  expect(templateDesign(result).sections).toEqual(sections);
  expect(result.theme).toEqual(original.theme);
  expect(
    applyTemplateDesign(result, { ...templateDesign(result), sections: [] })
  ).toEqual(original);
});
