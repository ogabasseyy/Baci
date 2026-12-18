import type { BuilderConfig } from '@/hooks/builder-ai-request';
import { apiClient } from '@/lib/api-client';
import type { Design } from './design';
export interface SourceDraft {
  canCreateCollection?: boolean;
  paths?: string[];
  pages?: Record<string, { title: string; design: Design | null }>;
  design?: Design | null;
  version: number;
  title: string | null;
}
export function headingInput(title: string) {
  return {
    root: { title: 'Home' },
    content: [{ type: 'Hero', props: { id: 'hero', title } }],
  };
}
export function readHeading(config: BuilderConfig, previous: string) {
  const [hero] = config.content;
  const title = hero?.props.title;
  if (
    config.content.length !== 1 ||
    hero?.type !== 'Hero' ||
    hero.props.id !== 'hero' ||
    typeof title !== 'string' ||
    !title.trim() ||
    title.trim() === previous ||
    title.length > 180 ||
    /[<>{}\r\n]/.test(title)
  )
    throw Error('No usable headline change. Try a different headline.');
  return title.trim();
}
export function draftRequest<T>(
  input: { page?: string; merchantId: string; design?: Design | null } & (
    | { action: 'inspect' }
    | { action: 'preview'; version: number; title?: string }
    | {
        action: 'save';
        version: number;
        title?: string;
        requestId: string;
        baseDigest?: string;
      }
  )
) {
  return apiClient<T>('/api/builder/mobile-draft', {
    method: 'POST',
    body: JSON.stringify(input),
    timeout: input.action === 'preview' ? 120000 : 30000,
  });
}

interface TemplateState {
  authoringMode?: string;
  isDefault?: boolean;
  canEdit?: boolean;
  degraded?: boolean;
}
export function resolveEditor(
  draft: SourceDraft | null,
  template?: TemplateState
) {
  if (!draft) return 'template';
  if (template?.authoringMode === 'full-code') return 'custom';
  if (template?.degraded || typeof template?.isDefault !== 'boolean')
    throw Error('Template status unavailable');
  return !template.isDefault && template.canEdit === true ? 'choose' : 'custom';
}
export async function inspectDesigns(merchantId: string) {
  const { draft } = await draftRequest<{ draft: SourceDraft | null }>({
    action: 'inspect',
    merchantId,
  });
  const template = draft
    ? await apiClient<TemplateState>(
        `/api/builder?slug=home&merchantId=${encodeURIComponent(merchantId)}`
      )
    : undefined;
  return {
    draft,
    canOpenStarter: template?.isDefault === true && template.canEdit === true,
    editor: resolveEditor(draft, template),
  };
}

export function templateHeadline(config: BuilderConfig | null) {
  if (!config) return null;
  const heroes = config.content.filter(
    (block) =>
      block.type === 'Hero' && block.props.id !== 'Image-baci-mobile-art'
  );
  const hero = heroes[0];
  if (heroes.length !== 1 || typeof hero?.props.title !== 'string') return null;
  return {
    title: hero.props.title,
    replace(value: string): BuilderConfig {
      const title = value.trim();
      if (!title || title.length > 180 || /[<>{}\r\n]/.test(title))
        throw Error('Enter a plain text headline.');
      return {
        ...config,
        content: config.content.map((block) =>
          block === hero
            ? { ...block, props: { ...block.props, title } }
            : block
        ),
      };
    },
  };
}

export function pageDraft(initial: SourceDraft, page: string): SourceDraft {
  return page === '/'
    ? initial
    : {
        version: initial.version,
        title:
          initial.pages?.[page]?.title ??
          (page.split('/')[1] === 'pages'
            ? page
                .slice(7)
                .replaceAll('-', ' ')
                .replace(/^./, (letter) => letter.toUpperCase())
            : page.split('/')[1]),
        design: initial.pages?.[page]?.design ?? null,
      };
}

// Keep native product ownership and omit manifest routes outside mobileDraftInput.
export function editablePages(
  paths: string[] | undefined,
  active: string,
  canCreateCollection = false
) {
  const product = '/products/[handle]';
  const pages = new Set([
    '/',
    ...(paths ?? []),
    ...(canCreateCollection ? ['/collections/[handle]'] : []),
    active,
  ]);
  return Array.from(pages).filter(
    (path) =>
      path === '/' ||
      (path === '/collections/[handle]' &&
        (canCreateCollection || paths?.includes(path))) ||
      (path === product && paths?.includes(product)) ||
      /^\/pages\/[a-z0-9-]{1,55}$/.test(path)
  );
}
export interface PreviewResult {
  png: string;
  version: number;
  baseDigest?: string;
}
export interface Snapshot extends Omit<PreviewResult, 'version'> {
  key: string;
  requestId: string;
}
