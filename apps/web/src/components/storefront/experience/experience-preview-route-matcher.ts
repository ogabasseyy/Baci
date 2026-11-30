import type { ExperienceFrameLaunch } from './experience-frame-types';

const SAFE_PREVIEW_SEG = /^[a-zA-Z0-9_-]+$/;

function isDynSeg(seg: string): boolean {
  return (
    /^\[[a-zA-Z_][a-zA-Z0-9_]*\]$/.test(seg) ||
    /^:[a-zA-Z_][a-zA-Z0-9_]*$/.test(seg)
  );
}

function extractTokenName(token: string): string {
  return token.startsWith(':') ? token.slice(1) : token.slice(1, -1);
}

export function matchPreviewRoute(
  routes: ExperienceFrameLaunch['routes'],
  pathname: string
) {
  if (!pathname.startsWith('/')) return null;
  const cleanPath = pathname.split(/[?#]/)[0] ?? pathname;
  const reqSegs = cleanPath === '/' ? [] : cleanPath.slice(1).split('/');
  if (reqSegs.some((s) => !SAFE_PREVIEW_SEG.test(s))) return null;
  const ranked = routes
    .map((route, idx) => {
      const segs = route.path === '/' ? [] : route.path.slice(1).split('/');
      const dynFlags = segs.map(isDynSeg);
      const staticCount = dynFlags.filter((d) => !d).length;
      return { route, idx, segs, dynFlags, staticCount };
    })
    .sort((a, b) => {
      if (b.staticCount !== a.staticCount) return b.staticCount - a.staticCount;
      const minLen = Math.min(a.dynFlags.length, b.dynFlags.length);
      for (let i = 0; i < minLen; i++) {
        if (a.dynFlags[i] !== b.dynFlags[i]) return a.dynFlags[i] ? 1 : -1;
      }
      return a.idx - b.idx;
    });
  for (const { route, segs, dynFlags } of ranked) {
    if (segs.length !== reqSegs.length) continue;
    const params: Record<string, string> = {};
    const ok = segs.every((part, idx) => {
      const seg = reqSegs[idx] ?? '';
      if (dynFlags[idx]) {
        params[extractTokenName(part)] = seg;
        return true;
      }
      return part === seg;
    });
    if (ok) return { path: route.path, view: route.view, params };
  }
  return null;
}
