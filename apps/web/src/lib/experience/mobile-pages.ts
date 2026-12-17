import type { ExperienceManifest } from '@baci/shared/experience';
import { type MobileDesign, mobilePages } from '@/schemas/mobile-draft';
import { banner, imageComponent } from './mobile-design';
import { mobileJsxText } from './mobile-jsx-text';
import { mobileStory } from './mobile-story';
import { validateExperienceRoutes } from './route-ownership';

const wrapper = 'baci-mobile-pages.tsx';
type Pages = ReturnType<typeof mobilePages.parse>;
export function homePath(state: Pages) {
  return state.separateHome
    ? `${state.original.slice(0, state.original.lastIndexOf('/') + 1)}baci-mobile-home.tsx`
    : state.original;
}

export function isolateHome(
  m: ExperienceManifest,
  state: Pages,
  original: ExperienceManifest['files'][number]
) {
  const shared = m.routes?.some(
    (r) => r.view !== 'home' && state.pages[r.path]?.existing !== false
  );
  if (state.separateHome || !shared) return;
  const next = { ...state, separateHome: true as const };
  const path = homePath(next);
  if (
    m.files.some(
      (f) => f.path === path || (m.entry !== wrapper && f.path === wrapper)
    )
  )
    throw Error('File conflict');
  const home = { path, content: original.content };
  const content = generate(
    mobilePages.parse(next),
    m.capabilities?.includes('navigation') ?? false
  );
  const file = m.files.find((f) => f.path === wrapper) ?? {
    path: wrapper,
    content,
  };
  if (m.entry !== wrapper) m.files.push(file);
  file.content = content;
  m.entry = wrapper;
  m.files.push(home);
  return { home, file };
}
function generate(state: Pages, links: boolean, legacy = false) {
  const catalog = Object.keys(state.pages).some(
    (path) => !path.startsWith('/pages/') && !state.pages[path].existing
  );
  const listing = `function Listing({catalog,route}){
 const single=route.routeId==='product';
 const products=catalog.products.filter(item=>!single||item.slug===route.params.handle||item.canonicalPath===route.canonicalPath);
 if(!products.length)return <p>There are no products to show.</p>;
 return <section style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(250px,100%),1fr))',gap:18}}>{products.map(item=><article style={{padding:22,border:'1px solid currentColor',borderRadius:18,textAlign:'left'}} key={item.id}>
 <h2>{item.name}</h2>
 <strong>{new Intl.NumberFormat('en-NG',{style:'currency',currency:item.currency}).format(item.price)}</strong>
 {item.available===false?<p>Sold out</p>:null}
 {single?<ul>{item.variants.map(option=><li key={option.id}>{option.label}{option.available?'':' · Sold out'}</li>)}</ul>:null}
 ${links ? '{!single?<p><Link path={item.canonicalPath||"/products/"+item.slug}>View product</Link></p>:null}' : ''}
 </article>)}</section>
}`;

  const lines = [
    `// ${JSON.stringify(state).replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029')}`,
    `import Original from "./${state.original}";`,
    ...(state.separateHome
      ? [`import MobileHome from "./${homePath(state)}";`]
      : []),
    ...(Object.values(state.pages).some((p) => p.design?.image === 'upload')
      ? [imageComponent]
      : []),
    ...(catalog && links ? ['import {Link} from "@baci/experience-sdk";'] : []),
    ...(catalog ? [listing] : []),
    'export default function MobilePage(props){',
    ...(state.separateHome
      ? ['if(props.route.routeId==="home")return <MobileHome {...props}/>;']
      : []),
  ];
  for (const [path, page] of Object.entries(state.pages)) {
    const d = page.design;
    const art = d
      ? banner(d).replace(
          'width="720" height="240"',
          'width="100%" height="auto"'
        )
      : '';
    const condition = path.startsWith('/pages/')
      ? `props.route.canonicalPath===${JSON.stringify(path)}`
      : 'props.route.routeId==="' +
        (path.startsWith('/products/') ? 'product' : 'collection') +
        '"';
    const title = mobileJsxText(page.title);
    const body = page.existing
      ? '<Original {...props}/>'
      : path.startsWith('/pages/')
        ? ''
        : '<Listing {...props}/>';
    const style = {
      padding: 20,
      color: d?.accent ?? (legacy ? '#182038' : undefined),
      display: 'grid',
      gridTemplateColumns: 'minmax(0,1fr)',
      overflowWrap: 'anywhere',
      gap: 20,
      maxWidth: d?.layout === 'editorial' ? 780 : 1280,
      margin: 'auto',
      textAlign: d?.layout === 'editorial' ? 'center' : 'left',
    };
    if (
      page.story &&
      !page.existing &&
      path.startsWith('/pages/') &&
      !page.hideHeading
    ) {
      lines.push(
        'if(' +
          condition +
          ')return <div style={' +
          JSON.stringify(style) +
          '}>' +
          mobileStory(page.title, d, art) +
          '</div>;'
      );
      continue;
    }
    const top = d?.placement !== 'bottom';
    const heading = page.hideHeading ? '' : `<h1>${title}</h1>`;
    lines.push(
      'if(' +
        condition +
        ')return <div style={' +
        JSON.stringify(style) +
        '}>' +
        (top ? art : '') +
        (d?.layout === 'gallery' ? body + heading : heading + body) +
        (top ? '' : art) +
        '</div>;'
    );
  }
  return `${lines.join('\n')}\nreturn <Original {...props}/>;}`;
}
export function readPages(m: ExperienceManifest): Pages {
  if (m.entry !== wrapper) return { original: m.entry, pages: {} };
  const source = m.files.find((f) => f.path === wrapper)?.content;
  if (!source?.startsWith('// ')) throw Error('Custom wrapper');
  const state = mobilePages.parse(
    JSON.parse(source.split('\n', 1)[0].slice(3))
  );
  if (
    (generate(state, !!m.capabilities?.includes('navigation')) !== source &&
      generate(state, !!m.capabilities?.includes('navigation'), true) !==
        source) ||
    state.original === wrapper ||
    (state.separateHome &&
      (state.original === homePath(state) ||
        !m.files.some((f) => f.path === homePath(state)))) ||
    !m.files.some((f) => f.path === state.original)
  )
    throw Error('Modified page');
  return state;
}
export function editPage(
  m: ExperienceManifest,
  path: string,
  title: string | undefined,
  design: MobileDesign | null | undefined
) {
  const state = readPages(m);
  if (m.entry !== wrapper && m.files.some((f) => f.path === wrapper))
    throw Error('File conflict');
  const prev = state.pages[path];
  const route = m.routes.find((r) => r.path === path);
  if (path === '/products/[handle]' && (!route || prev?.existing === false))
    throw Error('Native product page');
  if (
    path === '/collections/[handle]' &&
    (!route || prev?.existing === false) &&
    !m.capabilities?.includes('navigation')
  )
    throw Error('Native collection');
  const view =
    path === '/products/[handle]'
      ? 'product'
      : path === '/collections/[handle]'
        ? 'collection'
        : 'editorial';
  const routes = validateExperienceRoutes(
    route ? m.routes : [...m.routes, { path, view }]
  );
  const story = prev?.story || (!route && !prev && path.startsWith('/pages/'));
  const label = path.slice(7).replaceAll('-', ' ').trim();
  state.pages[path] = {
    ...(story ? { story: true as const } : {}),
    title:
      title ??
      prev?.title ??
      (path.startsWith('/pages/')
        ? (story
            ? label.replace(/^./, (letter) => letter.toUpperCase())
            : label) || 'Page'
        : path.split('/')[1]),
    ...(!title && (prev ? prev.hideHeading : route)
      ? { hideHeading: true as const }
      : {}),
    design: design === undefined ? (prev?.design ?? null) : design,
    existing: prev?.existing ?? !!route,
  };
  const links = m.capabilities?.includes('navigation') ?? false;
  if (links && !m.packages.some((p) => p.name === '@baci/experience-sdk'))
    m.packages.push({
      name: '@baci/experience-sdk',
      versionRef: 'platform-pinned',
    });
  const content = generate(mobilePages.parse(state), links);
  m.routes = routes;
  m.entry = wrapper;
  return { path: wrapper, content };
}
