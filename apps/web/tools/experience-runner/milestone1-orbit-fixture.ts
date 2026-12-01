import { createHash, randomUUID } from 'node:crypto';
import type { ExperienceManifest } from '@baci/shared/experience';

const sha256Hex = (value: string | Uint8Array): string =>
  createHash('sha256').update(value).digest('hex');

export const ORBIT_STYLES_CSS = `@import "tailwindcss";
.orbit-shell {
  box-sizing: border-box;
  max-width: 100%;
  overflow-x: hidden;
}
`;

export function createOrbitInitialAppSource(): string {
  return `import './styles.css';
import { useState } from 'react';
import {
  createEdgeCartClient,
  defineSection,
  defineStorefront,
  type StorefrontViewProps,
} from '@baci/experience-sdk';

const OrbitHeroSection = defineSection({
  type: 'orbit-hero',
  label: 'Orbit Hero',
  defaultSettings: {},
  Component: ({ merchantSlug }) => (
    <section className="p-6 rounded-2xl border">
      <p className="text-xs font-bold uppercase tracking-wider">{merchantSlug}</p>
      <h1 className="text-2xl font-bold mt-1">Orbit Flagship Devices</h1>
      <p className="text-sm mt-2">Precision-engineered hardware with instant edge delivery.</p>
    </section>
  ),
});

function HomeView(props: StorefrontViewProps) {
  return (
    <main className="orbit-shell p-4 space-y-6">
      {OrbitHeroSection.render({}, props.merchantSlug, props.pathname)}
      <section aria-label="Featured catalog" className="grid gap-4">
        {props.products.map((product) => (
          <article key={product.id} className="p-4 rounded-xl border">
            <h2 className="text-lg font-semibold">{product.name}</h2>
            <p className="text-sm">NGN {product.price}</p>
            <a className="underline text-sm mt-2 inline-block" href={\`/products/\${product.slug}\`}>
              Inspect {product.name}
            </a>
          </article>
        ))}
      </section>
    </main>
  );
}

function ProductView({ productDetail, merchantSlug }: StorefrontViewProps) {
  const variants = productDetail?.variants ?? [];
  const [selectedVariantId, setSelectedVariantId] = useState(variants[0]?.id ?? '');
  const [quantity, setQuantity] = useState(1);
  const [handoffUrl, setHandoffUrl] = useState('');

  if (!productDetail) return <main className="p-6"><h1>Product Not Found</h1></main>;
  const activeVariantId = selectedVariantId || variants[0]?.id || '';

  async function handleCheckout() {
    const client = createEdgeCartClient({
      merchantSlug,
      navigate: (url) => setHandoffUrl(url),
    });
    const added = await client.add({
      productId: productDetail.id,
      variantId: activeVariantId || undefined,
      quantity,
    });
    if (added.status === 'ok') {
      await client.openCheckout();
    }
  }

  return (
    <main className="orbit-shell p-4 space-y-4">
      <h1 className="text-2xl font-bold">{productDetail.name}</h1>
      <p className="text-base font-medium">NGN {productDetail.price}</p>
      <div role="group" aria-label="Choose variant" className="flex flex-wrap gap-2">
        {variants.map((variant) => (
          <button
            key={variant.id}
            type="button"
            aria-pressed={activeVariantId === variant.id}
            className="px-3 py-2 rounded border text-sm"
            onClick={() => setSelectedVariantId(variant.id)}
          >
            {variant.label}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-label="Decrease quantity"
          className="px-3 py-1 rounded border"
          onClick={() => setQuantity((q) => Math.max(1, q - 1))}
        >
          -
        </button>
        <output aria-label="Selected quantity">{quantity}</output>
        <button
          type="button"
          aria-label="Increase quantity"
          className="px-3 py-1 rounded border"
          onClick={() => setQuantity((q) => q + 1)}
        >
          +
        </button>
      </div>
      <button
        type="button"
        className="px-4 py-2 rounded font-semibold border"
        onClick={() => void handleCheckout()}
      >
        Checkout on Baci
      </button>
      {handoffUrl ? <output data-testid="handoff-url">{handoffUrl}</output> : null}
    </main>
  );
}

export default defineStorefront({
  sections: [OrbitHeroSection],
  defaultHomeLayout: [{ id: 'hero-1', type: 'orbit-hero', settings: {} }],
  routes: [
    { path: '/', view: 'home' },
    { path: '/collections/[category]', view: 'collection' },
    { path: '/products/[productSlug]', view: 'product' },
  ],
  views: {
    home: HomeView,
    collection: HomeView,
    product: ProductView,
  },
});
`;
}

export function createOrbitPatchedAppSource(): string {
  const initial = createOrbitInitialAppSource();
  return initial
    .replace(
      'function HomeView(props: StorefrontViewProps) {',
      `function HomeView(props: StorefrontViewProps) {
  const [compareOpen, setCompareOpen] = useState(false);`
    )
    .replace(
      '{OrbitHeroSection.render({}, props.merchantSlug, props.pathname)}',
      `{OrbitHeroSection.render({}, props.merchantSlug, props.pathname)}
      <section aria-label="Quick compare interaction" className="p-4 rounded-xl border">
        <button
          type="button"
          aria-expanded={compareOpen}
          className="px-3 py-2 rounded border text-sm font-medium"
          onClick={() => setCompareOpen((open) => !open)}
        >
          Toggle Orbit Quick-Compare
        </button>
        {compareOpen ? (
          <p role="status" className="text-sm mt-2">
            Orbit Quick-Compare Drawer Active ({props.products.length} SKU ready)
          </p>
        ) : null}
      </section>`
    );
}

export function createOrbitExperienceManifest(
  appSource = createOrbitInitialAppSource()
): ExperienceManifest {
  return {
    format: 'baci.experience/v2',
    runtime: 'react-browser-sandbox/v1',
    sdkVersion: 'commerce-bridge/v1',
    entry: 'app.tsx',
    files: [
      { path: 'styles.css', content: ORBIT_STYLES_CSS },
      { path: 'app.tsx', content: appSource },
    ],
    packages: [
      { name: 'react', versionRef: 'platform-pinned' },
      { name: '@baci/experience-sdk', versionRef: 'platform-pinned' },
    ],
    routes: [
      { path: '/', view: 'home' },
      { path: '/collections/[category]', view: 'collection' },
      { path: '/products/[productSlug]', view: 'product' },
    ],
    assets: [],
    capabilities: [
      'catalog.read',
      'cart.read-public',
      'cart.mutate',
      'checkout.prepare',
      'checkout.open',
      'navigation',
    ],
  };
}

export async function uploadAndAdoptManifestViaMcp(params: {
  callMcpTool: (
    bearerToken: string,
    name: string,
    args: Record<string, unknown>
  ) => Promise<Record<string, unknown>>;
  bearerToken: string;
  storefrontId: string;
  manifest: ExperienceManifest;
}): Promise<{ artifactId: string; sourceDigest: string }> {
  const { callMcpTool, bearerToken, storefrontId, manifest } = params;
  const begun = await callMcpTool(bearerToken, 'begin_experience_upload', {
    storefrontId,
    manifest: {
      ...manifest,
      files: manifest.files.map((f) => ({ path: f.path, content: '' })),
    },
    files: {
      files: manifest.files.map((f) => ({
        path: f.path,
        bytes: Buffer.byteLength(f.content, 'utf8'),
        digest: sha256Hex(f.content),
      })),
    },
  });
  if (begun.status !== 'ok') {
    throw new Error(`begin_experience_upload failed: ${JSON.stringify(begun)}`);
  }
  const uploadId = (begun.value as { uploadId: string }).uploadId;

  for (const file of manifest.files) {
    const raw = Buffer.from(file.content, 'utf8');
    const wrote = await callMcpTool(bearerToken, 'write_experience_chunk', {
      storefrontId,
      uploadId,
      path: file.path,
      offset: 0,
      bytesBase64: raw.toString('base64'),
      chunkDigest: sha256Hex(raw),
    });
    if (wrote.status !== 'ok') {
      throw new Error(
        `write_experience_chunk failed: ${JSON.stringify(wrote)}`
      );
    }
  }

  const finalized = await callMcpTool(
    bearerToken,
    'finalize_experience_upload',
    { storefrontId, uploadId }
  );
  if (finalized.status !== 'ok') {
    throw new Error(
      `finalize_experience_upload failed: ${JSON.stringify(finalized)}`
    );
  }
  const artifact = finalized.value as {
    artifactId: string;
    sourceDigest: string;
  };
  const adopted = await callMcpTool(bearerToken, 'read_experience', {
    storefrontId,
    operation: 'adopt-upload',
    artifactId: artifact.artifactId,
    baseDigest: artifact.sourceDigest,
    expectedVersion: 0,
    idempotencyKey: randomUUID(),
  });
  if (adopted.status !== 'ok') {
    throw new Error(`adopt-upload failed: ${JSON.stringify(adopted)}`);
  }
  return artifact;
}
