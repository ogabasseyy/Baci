import { parse } from '@babel/parser';
import { type MobileDesign, mobileDesign } from '@/schemas/mobile-draft';
import { mobileJsxText } from './mobile-jsx-text';

const marker = ' data-baci-design="';
function locate(source: string) {
  const tree = parse(source, {
    sourceType: 'module',
    plugins: ['jsx', 'typescript'],
  });
  const mains: { start: number; top: number; bottom: number }[] = [];
  JSON.stringify(tree, (_, node) => {
    if (
      node?.type === 'JSXElement' &&
      node.openingElement.name.name === 'main' &&
      node.closingElement
    ) {
      const children = node.children.filter(
        (child: { type: string }) => child.type === 'JSXElement'
      );
      const first = children[0];
      const last = children.at(-1);
      mains.push({
        start: node.openingElement.name.end,
        top:
          first?.openingElement.name.name === 'header'
            ? first.end
            : node.openingElement.end,
        bottom:
          last?.openingElement.name.name === 'footer'
            ? last.start
            : node.closingElement.start,
      });
    }
    return node;
  });
  if (mains.length !== 1) throw Error('Unsupported page');
  return mains[0];
}
export const imageComponent = `import {useAssetUrl as useBaciMobileImage} from "@baci/experience-sdk";
function BaciMobileBanner({id}){const url=useBaciMobileImage(id);return url?<img src={url} alt="Store banner" style={{width:'100%',height:'auto'}}/>:null;}
`;
export function banner(d: MobileDesign) {
  if (d.image === 'upload' && !d.assetId) throw Error('Missing image');
  const art =
    d.image === 'upload'
      ? `<BaciMobileBanner id="${d.assetId}"/>`
      : d.image === 'none'
        ? ''
        : artwork[d.image];
  const text = mobileJsxText(d.note);
  const sections = (d.sections ?? [])
    .map(
      ({ title, body }) =>
        `<div><h2>${mobileJsxText(title)}</h2><p>${mobileJsxText(body)}</p></div>`
    )
    .join('');
  return art || text || sections
    ? `<div data-baci-banner="">${art}${text ? `<strong>${text}</strong>` : ''}${sections}</div>`
    : '';
}
export function readDesign(source: string) {
  const { start } = locate(source);
  if (!source.startsWith(marker, start)) return null;
  const encoded = source.slice(start + marker.length).split('"', 1)[0];
  return mobileDesign.parse(JSON.parse(decodeURIComponent(encoded)));
}
export function applyDesign(original: string, next: MobileDesign | null) {
  let source = original;
  const previous = readDesign(source);
  if (previous) {
    if (previous.image === 'upload') {
      if (!source.startsWith(imageComponent))
        throw Error('Modified image component');
      source = source.slice(imageComponent.length);
    }
    const p = locate(source);
    const block = banner(previous);
    const from = previous.placement === 'top' ? p.top : p.bottom - block.length;
    if (!source.startsWith(block, from)) throw Error('Modified banner');
    source = source.slice(0, from) + source.slice(from + block.length);
    const end = source.indexOf('"', p.start + marker.length);
    source = source.slice(0, p.start) + source.slice(end + 1);
  }
  if (!next) return source;
  const d = mobileDesign.parse(next);
  const pos = locate(source);
  const at = d.placement === 'top' ? pos.top : pos.bottom;
  return (
    (d.image === 'upload' ? imageComponent : '') +
    source.slice(0, pos.start) +
    marker +
    encodeURIComponent(JSON.stringify(d)) +
    '"' +
    source.slice(pos.start, at) +
    banner(d) +
    source.slice(at)
  );
}
const prefix = '\n/* baci-design-v1 */\n';
function rules(d: MobileDesign) {
  const root = 'main[data-baci-design]';
  return (
    prefix +
    `${root}>[data-baci-banner]{max-width:1280px;margin:auto;text-align:center;padding:12px 0;font-weight:700} ${root}>[data-baci-banner] svg{display:block;width:100%;height:auto;border-radius:16px;margin-bottom:10px} ` +
    (d.accent
      ? `${root}:not(.night){--accent:${d.accent};--hero:${d.accent};--store-primary:${d.accent}} ${root}:not(.night) h1{color:${d.accent}} `
      : '') +
    (d.layout === 'editorial'
      ? `${root}>section{display:grid;grid-template-columns:1fr;text-align:center;max-width:820px} ${root}>section>*{margin-inline:auto} ${root} h1{margin-inline:auto}`
      : d.layout === 'gallery'
        ? `${root}>section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(360px,100%),1fr))} ${root}>section>aside{order:-1}`
        : '')
  );
}
export function updateDesignCss(
  originalCss: string,
  previous: MobileDesign | null,
  next: MobileDesign | null
) {
  let css = originalCss;
  if (previous) {
    const old = rules(previous);
    if (!css.endsWith(old)) throw Error('Modified layout');
    css = css.slice(0, -old.length);
  }
  return css + (next ? rules(next) : '');
}
const artwork = {
  waves:
    '<svg aria-hidden="true" viewBox="0 0 720 240" width="720" height="240"><rect width="720" height="240" fill="#142654"/><path d="M0 190 Q160 -120 360 76 T720 4 V240 H0Z" fill="#4466fa"/><path d="M0 224 Q160 -80 360 120 T720 44 V240 H0Z" fill="#99d5ff"/><path d="M0 260 Q160 -40 360 160 T720 84 V240 H0Z" fill="#e8f3ff"/></svg>',
  sun: '<svg aria-hidden="true" viewBox="0 0 720 240" width="720" height="240"><rect width="720" height="240" fill="#ffae74"/><circle cx="510" cy="132" r="107" fill="#ffefb8"/><path d="M0 100 Q220 40 398 167 T720 90 V240 H0Z" fill="#e05b39"/><path d="M0 219 Q210 88 400 193 T720 135 V240 H0Z" fill="#76274b"/></svg>',
};

// Remove only a displaced editor banner. Never delete stored assets or
// drop references shared by another page or a merchant-authored file.
export function pruneMobileBanner<
  T extends { assetId: string; alt?: string | null },
>(
  assets: T[],
  previous: string | undefined,
  files: readonly { content: string }[]
) {
  if (!previous || files.some((file) => file.content.includes(previous)))
    return assets;
  return assets.filter(
    (a) => a.assetId !== previous || a.alt !== 'Store banner'
  );
}
