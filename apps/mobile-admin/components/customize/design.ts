import type { BuilderConfig } from '@/hooks/builder-ai-request';
export interface Design {
  sections?: { title: string; body: string }[];
  layout: 'original' | 'gallery' | 'editorial';
  accent: string | null;
  image: 'none' | 'waves' | 'sun' | 'upload';
  assetId?: string;
  url?: string;
  note: string;
  placement: 'top' | 'bottom';
}
export const defaults: Design = {
  layout: 'original',
  accent: null,
  image: 'none',
  note: '',
  placement: 'top',
};
export function validDesign(d: Design) {
  return (
    (d.accent === null || /^#[a-f0-9]{6}$/i.test(d.accent)) &&
    !/[<>{}\r\n]/.test(d.note) &&
    d.note.length <= 90 &&
    (d.sections ?? []).length <= 4 &&
    (d.sections ?? []).every(
      ({ title, body }) =>
        title.trim() &&
        body.trim() &&
        title.length <= 60 &&
        body.length <= 180 &&
        !/[<>{}\r\n]/.test(title + body)
    )
  );
}
const sectionId = 'Text-baci-mobile-section-';
const managed = (id: unknown) =>
  typeof id === 'string' && [0, 1, 2, 3].some((i) => id === sectionId + i);
const imageId = 'Image-baci-mobile-art';
const noteId = 'Text-baci-mobile-note';
function blockOrder(content: BuilderConfig['content']) {
  return JSON.stringify(content.map((b) => [b.type, b.props.id]));
}
export function templateDesign(base: BuilderConfig): Design {
  const art = base.content.find((b) => b.props.id === imageId);
  const note = base.content.find((b) => b.props.id === noteId);
  const src = art?.props.backgroundImage ?? art?.props.src;
  const pos = base.content.findIndex(
    (b) => b === art || b === note || managed(b.props.id)
  );
  return {
    ...defaults,
    layout:
      base.root.mobileLayoutOrder === blockOrder(base.content) &&
      (base.root.mobileLayout === 'gallery' ||
        base.root.mobileLayout === 'editorial')
        ? base.root.mobileLayout
        : 'original',
    sections: base.content
      .filter((b) => managed(b.props.id))
      .map(({ props }) => ({
        title: String(props.title),
        body: String(props.content),
      })),
    accent: base.theme?.colors?.primary ?? null,
    placement:
      pos > (base.content[0]?.type === 'Header' ? 1 : 0) ? 'bottom' : 'top',
    note: typeof note?.props.content === 'string' ? note.props.content : '',
    ...(typeof src === 'string' &&
    (src.startsWith('https://') ||
      (src.startsWith('/images/builder/') && src.endsWith('.webp')))
      ? { url: src }
      : {}),
    image:
      typeof src === 'string' &&
      (src.startsWith('https://') ||
        (src.startsWith('/images/builder/') && src.endsWith('.webp')))
        ? 'upload'
        : src === '/builder/waves.svg' || src === '/images/builder/waves.svg'
          ? 'waves'
          : src === '/builder/sun.svg' || src === '/images/builder/sun.svg'
            ? 'sun'
            : 'none',
  };
}
export function applyTemplateDesign(
  base: BuilderConfig,
  d: Design
): BuilderConfig {
  if (!validDesign(d)) throw Error('Use plain text and six-digit colours.');
  const blocks = base.content.filter(
    (b) =>
      !managed(b.props.id) && ![imageId, noteId].includes(String(b.props.id))
  );
  const start = blocks[0]?.type === 'Header' ? 1 : 0;
  const move = (type: string) => {
    const i = blocks.findIndex((b) => b.type === type);
    if (i >= start) blocks.splice(start, 0, ...blocks.splice(i, 1));
  };
  if (d.layout === 'gallery') {
    move('Hero');
    move('ProductGrid');
  }
  if (d.layout === 'editorial') {
    move('Text');
    move('Hero');
  }
  const inserted: BuilderConfig['content'] = [];
  if (d.image !== 'none')
    inserted.push({
      type: 'Hero',
      props: {
        id: imageId,
        backgroundImage:
          d.image === 'upload' ? d.url : `/images/builder/${d.image}.svg`,
        headingLevel: 'div',
        title: '',
        subtitle: '',
        ctaText: '',
        ctaLink: '/',
        align: 'center',
        padding: 'large',
      },
    });
  if (d.note.trim())
    inserted.push({
      type: 'Text',
      props: { id: noteId, title: '', content: d.note.trim(), align: 'center' },
    });
  d.sections?.forEach(
    ({ title, body }, i) =>
      void inserted.push({
        type: 'Text',
        props: {
          id: sectionId + i,
          title: title.trim(),
          content: body.trim(),
          align: 'center',
        },
      })
  );
  blocks.splice(
    d.placement === 'top'
      ? start
      : blocks.length - Number(blocks.at(-1)?.type === 'Footer'),
    0,
    ...inserted
  );
  const root = { ...base.root };
  if (d.layout === 'original') {
    delete root.mobileLayout;
    delete root.mobileLayoutOrder;
  } else {
    root.mobileLayout = d.layout;
    root.mobileLayoutOrder = blockOrder(blocks);
  }
  const result = { ...base, root, content: blocks };
  if (d.accent && d.accent !== base.theme?.colors?.primary)
    result.theme = {
      ...base.theme,
      colors: { ...base.theme?.colors, primary: d.accent, accent: d.accent },
    };
  return result;
}
