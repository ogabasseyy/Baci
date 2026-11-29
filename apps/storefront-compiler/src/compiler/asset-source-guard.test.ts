import { describe, expect, it } from 'vitest';
import { assertValidMerchantAssetLiterals } from './asset-source-guard';
import { StorefrontCompilerError } from './closed-graph-plugin';

describe('asset-source-guard', () => {
  it('allows declared /assets/* references and external product URLs', () => {
    expect(() =>
      assertValidMerchantAssetLiterals(
        'src/App.tsx',
        `export default function App() {
          return <img src="/assets/hero-banner" alt="Hero" />;
        }`,
        'tsx',
        new Set(['hero-banner'])
      )
    ).not.toThrow();
  });

  it('rejects undeclared /assets/* literals, query suffixes, and dynamic /assets/* templates', () => {
    const declared = new Set(['hero-banner']);
    expect(() =>
      assertValidMerchantAssetLiterals(
        'src/App.tsx',
        `export default () => <img src="/assets/missing" alt="Missing" />;`,
        'tsx',
        declared
      )
    ).toThrow(StorefrontCompilerError);

    expect(() =>
      assertValidMerchantAssetLiterals(
        'src/App.tsx',
        `export default (id: string) => <img src={\`/assets/\${id}\`} alt="Dyn" />;`,
        'tsx',
        declared
      )
    ).toThrow(StorefrontCompilerError);

    expect(() =>
      assertValidMerchantAssetLiterals(
        'src/App.tsx',
        `export default () => fetch('/api/storefront/customer/wallet?merchant=ogabassey');`,
        'tsx',
        declared
      )
    ).toThrow(/Same-origin credentialed "\/api\/\*"/);
  });
});
