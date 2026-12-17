import type { MobileDesign } from '@/schemas/mobile-draft';
import { mobileJsxText } from './mobile-jsx-text';

// Only composer-owned content goes here. Original storefront components retain
// their own document structure, typography, images and navigation.
export function mobileStory(
  title: string,
  design: MobileDesign | null,
  art: string
) {
  const centered = design?.layout === 'editorial';
  const accent = design?.accent ?? 'currentColor';
  const cover = !design
    ? `<div aria-hidden="true" style={{height:"clamp(144px,28vw,310px)",background:"radial-gradient(circle at 69% 39%,currentColor 0 12%,transparent 12.5%),radial-gradient(ellipse at 25% 126%,currentColor 0 41%,transparent 41.5%),radial-gradient(ellipse at 88% 110%,color-mix(in srgb,currentColor 54%,transparent) 0 48%,transparent 48.5%),linear-gradient(155deg,color-mix(in srgb,currentColor 22%,transparent),transparent)"}}/>`
    : '';
  const body = art
    .replace(
      '<div data-baci-banner="">',
      '<div data-baci-banner="" style={{display:"grid",gap:18,lineHeight:1.55}}>'
    )
    .replace('<strong>', '<strong style={{fontSize:16,fontWeight:500}}>');
  const top = design?.placement !== 'bottom';
  return `<article data-baci-story="" style={{fontFamily:"system-ui,sans-serif",borderRadius:22,overflow:"hidden",textAlign:"${centered ? 'center' : 'left'}"}}>${cover}<div style={{padding:"clamp(20px,4vw,54px)",display:"grid",gap:22}}>${top ? body : ''}<div><div aria-hidden="true" style={{margin:"${centered ? '0 auto 18px' : '0 0 18px'}",height:4,width:42,borderRadius:8,background:"${accent}"}}/><h1 style={{margin:0,fontSize:"clamp(36px,6vw,76px)",fontWeight:700,lineHeight:1.04,letterSpacing:"-0.045em",textWrap:"balance"}}>${mobileJsxText(title)}</h1></div>${top ? '' : body}</div></article>`;
}
