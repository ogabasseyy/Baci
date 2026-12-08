import { XMLParser, XMLValidator } from 'fast-xml-parser';

const ALLOWED_SVG_ELEMENTS = new Set([
  'svg',
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'defs',
  'lineargradient',
  'radialgradient',
  'stop',
  'clippath',
  'mask',
  'pattern',
  'symbol',
  'title',
  'desc',
  'text',
  'tspan',
]);

const ALLOWED_SVG_ATTRIBUTES = new Set([
  'xmlns',
  'viewbox',
  'width',
  'height',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'fx',
  'fy',
  'd',
  'points',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'stroke-opacity',
  'opacity',
  'transform',
  'gradientunits',
  'gradienttransform',
  'spreadmethod',
  'clippathunits',
  'maskunits',
  'maskcontentunits',
  'patternunits',
  'patterncontentunits',
  'patterntransform',
  'offset',
  'stop-color',
  'stop-opacity',
  'id',
  'class',
  'clip-path',
  'mask',
  'text-anchor',
  'dominant-baseline',
  'font-family',
  'font-size',
  'font-weight',
  'letter-spacing',
  'preserveaspectratio',
  'version',
  'role',
  'aria-label',
  'aria-hidden',
  'focusable',
]);

const SAFE_LOCAL_URL_REF_RE = /^url\(\s*#[A-Za-z0-9_-]{1,64}\s*\)$/i;

function assertSafeAttributeValue(attrLower: string, value: string): void {
  if (/[\0]/.test(value) || value.length > 16_384) {
    throw new Error('WFP_UNSAFE_SVG_ASSET_CONTENT');
  }
  const trimmed = value.trim();
  if (attrLower === 'xmlns') {
    if (trimmed !== 'http://www.w3.org/2000/svg') {
      throw new Error('WFP_UNSAFE_SVG_ASSET_CONTENT');
    }
    return;
  }
  if (
    /(?:javascript|vbscript|data|file|http|https|ftp)\s*:/i.test(trimmed) ||
    trimmed.startsWith('//')
  ) {
    throw new Error('WFP_UNSAFE_SVG_ASSET_CONTENT');
  }
  if (/\burl\s*\(/i.test(trimmed) && !SAFE_LOCAL_URL_REF_RE.test(trimmed)) {
    throw new Error('WFP_UNSAFE_SVG_ASSET_CONTENT');
  }
}

function walkSvgAstNodes(nodes: unknown, depth: number): boolean {
  if (depth > 64 || !Array.isArray(nodes)) {
    throw new Error('WFP_UNSAFE_SVG_ASSET_CONTENT');
  }
  let sawRootSvg = false;
  for (const rawNode of nodes) {
    if (!rawNode || typeof rawNode !== 'object') continue;
    const rec = rawNode as Record<string, unknown>;
    const rawAttrs = rec[':@'];
    if (rawAttrs && typeof rawAttrs === 'object') {
      for (const [rawAttrKey, rawAttrVal] of Object.entries(
        rawAttrs as Record<string, unknown>
      )) {
        if (!rawAttrKey.startsWith('@_')) {
          throw new Error('WFP_UNSAFE_SVG_ASSET_CONTENT');
        }
        const attrName = rawAttrKey.slice(2).trim().toLowerCase();
        if (attrName.includes(':') || !ALLOWED_SVG_ATTRIBUTES.has(attrName)) {
          throw new Error('WFP_UNSAFE_SVG_ASSET_CONTENT');
        }
        assertSafeAttributeValue(attrName, String(rawAttrVal ?? ''));
      }
    }
    for (const [key, childVal] of Object.entries(rec)) {
      if (key === ':@' || key === '#text') continue;
      if (key.startsWith('?')) {
        if (key.toLowerCase() !== '?xml') {
          throw new Error('WFP_UNSAFE_SVG_ASSET_CONTENT');
        }
        continue;
      }
      const elemLower = key.trim().toLowerCase();
      if (!ALLOWED_SVG_ELEMENTS.has(elemLower)) {
        throw new Error('WFP_UNSAFE_SVG_ASSET_CONTENT');
      }
      if (elemLower === 'svg') sawRootSvg = true;
      walkSvgAstNodes(childVal, depth + 1);
    }
  }
  return sawRootSvg;
}

export function assertSafeDeclaredSvgBytes(bytes: Uint8Array): void {
  if (bytes.byteLength === 0 || bytes.byteLength > 1_048_576) {
    throw new Error('WFP_UNSAFE_SVG_ASSET_CONTENT');
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('WFP_UNSAFE_SVG_ASSET_CONTENT');
  }
  if (/<!(?:doctype|entity)\b/i.test(text) || /<!\[cdata\[/i.test(text)) {
    throw new Error('WFP_UNSAFE_SVG_ASSET_CONTENT');
  }
  if (XMLValidator.validate(text) !== true) {
    throw new Error('WFP_UNSAFE_SVG_ASSET_CONTENT');
  }
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    preserveOrder: true,
    processEntities: false,
  });
  let ast: unknown;
  try {
    ast = parser.parse(text);
  } catch {
    throw new Error('WFP_UNSAFE_SVG_ASSET_CONTENT');
  }
  if (!walkSvgAstNodes(ast, 0)) {
    throw new Error('WFP_UNSAFE_SVG_ASSET_CONTENT');
  }
}
