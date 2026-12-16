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
    'Hero',
    'Text',
    'ProductGrid',
    'Hero',
    'Text',
    'Footer',
  ]);
  expect(result.content[1].props.padding).toBe('large');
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
it('round trips an uploaded banner without replacing the original template', () => {
  const url = 'https://media.example.org/store/banner.webp';
  const updated = applyTemplateDesign(base, {
    ...templateDesign(base),
    image: 'upload',
    url,
  });
  expect(templateDesign(updated)).toMatchObject({ image: 'upload', url });
  expect(updated.content[1].props.backgroundImage).toBe(url);
  expect(base.content).toHaveLength(5);
});
it('keeps the banner visible through both passes of the web preview contract', async () => {
  const { builderPreviewMessageSchema, builderDesignCapabilities: c } =
    await import('@baci/shared/contracts');
  const url =
    '/images/builder/11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222.webp';
  const data = applyTemplateDesign(
    { root: { props: { title: 'Home' } }, content: [], zones: {} },
    { ...templateDesign(base), image: 'upload', url }
  );
  expect(templateDesign(data).url).toBe(url);
  const message = {
    candidateConfig: data,
    capabilityHash: c.capabilityHash,
    capabilityVersion: c.capabilityVersion,
    merchant: { id: 'qa', slug: 'orbit' },
    type: 'baci.builder-preview.render',
    version: 1,
    revision: 1,
  };
  const native = builderPreviewMessageSchema.parse(message);
  const web = builderPreviewMessageSchema.parse(
    JSON.parse(JSON.stringify(native))
  );
  expect(web.candidateConfig.content[0].props.backgroundImage).toBe(url);
});
it('remembers an editorial preset only while the saved order matches', () => {
  const result = applyTemplateDesign(base, {
    layout: 'editorial',
    accent: null,
    image: 'none',
    note: '',
    placement: 'top',
  });
  expect(templateDesign(result).layout).toBe('editorial');
  expect(
    templateDesign({ ...result, content: [...result.content].reverse() }).layout
  ).toBe('original');
});
it('supplies complete link props for a decorative template hero', () => {
  const result = applyTemplateDesign(base, {
    layout: 'original',
    accent: null,
    image: 'waves',
    note: '',
    placement: 'top',
  });
  expect(result.content[1].props).toMatchObject({
    ctaText: '',
    ctaLink: '/',
    align: 'center',
  });
});
it('keeps a bottom banner below the only block without a header', () => {
  const config = { root: {}, content: [base.content[1]] };
  const next = applyTemplateDesign(config, {
    placement: 'bottom',
    image: 'sun',
    note: '',
    layout: 'original',
    accent: null,
  });
  expect(templateDesign(next).placement).toBe('bottom');
});
