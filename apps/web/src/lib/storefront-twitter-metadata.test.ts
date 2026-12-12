import { createRequire } from 'node:module';
import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildStorefrontTwitterMetadata } from './storefront-twitter-metadata';

describe('buildStorefrontTwitterMetadata', () => {
  it('emits summary_large_image with merchant brand-matched site and creator handles', () => {
    expect(
      buildStorefrontTwitterMetadata({
        baseUrl: 'https://ogabassey.com',
        businessName: 'Ogabassey',
        title: 'About Ogabassey',
        description: 'Shop phones and laptops.',
        images: ['https://cdn.ogabassey.com/logo.png'],
        socialMedia: { twitter: 'https://x.com/ogabasseyy' },
      })
    ).toEqual({
      card: 'summary_large_image',
      title: 'About Ogabassey',
      description: 'Shop phones and laptops.',
      images: ['https://cdn.ogabassey.com/logo.png'],
      site: '@ogabasseyy',
      creator: '@ogabasseyy',
    });
  });

  it('omits site and creator when no brand-matched handle exists so @usebaci never leaks', () => {
    const twitter = buildStorefrontTwitterMetadata({
      baseUrl: 'https://ada-fashion.example.com',
      businessName: 'Ada Fashion',
      title: 'Ada Fashion',
      description: 'Contemporary fashion store.',
      images: [null],
      socialMedia: { twitter: '@usebaci' },
    });

    expect(twitter).toEqual({
      card: 'summary_large_image',
      title: 'Ada Fashion',
      description: 'Contemporary fashion store.',
      images: ['https://ada-fashion.example.com/opengraph-image'],
    });
    expect(twitter).not.toHaveProperty('site');
    expect(twitter).not.toHaveProperty('creator');
  });

  it('clears parent root layout @usebaci creator/site through installed Next.js mergeMetadata when no handle matches', async () => {
    const nodeRequire = createRequire(import.meta.url);
    const serverOnlyPath = nodeRequire.resolve('server-only');
    const previousServerOnly = nodeRequire.cache[serverOnlyPath];
    nodeRequire.cache[serverOnlyPath] = {
      id: serverOnlyPath,
      filename: serverOnlyPath,
      loaded: true,
      exports: {},
    } as NodeModule;

    try {
      const { createDefaultMetadata } = nodeRequire(
        'next/dist/lib/metadata/default-metadata'
      ) as typeof import('next/dist/lib/metadata/default-metadata');
      const { createSelectedMetadata, mergeMetadata } = nodeRequire(
        'next/dist/lib/metadata/metadata-resolution-primitives'
      ) as typeof import('next/dist/lib/metadata/metadata-resolution-primitives');
      const { createMetadataElements } = nodeRequire(
        'next/dist/lib/metadata/metadata-elements'
      ) as typeof import('next/dist/lib/metadata/metadata-elements');

      const titleTemplates = { title: null, twitter: null, openGraph: null };
      const metadataContext = {
        trailingSlash: false,
        isStaticMetadataRouteFile: false,
      };
      const buildState = { warnings: new Set<string>() };
      const leafSegmentStaticIcons = { icon: [], apple: [] };

      // 1. Merge root layout metadata carrying `@usebaci` creator/site.
      const rootResolved = await mergeMetadata('/', Promise.resolve('/'), {
        metadata: {
          metadataBase: new URL('https://usebaci.com'),
          twitter: {
            card: 'summary_large_image',
            title: 'Baci - AI Ecommerce Store Builder',
            description: 'Build your online store with AI.',
            site: '@usebaci',
            creator: '@usebaci',
            images: ['/opengraph-image'],
          },
        },
        resolvedMetadata: createDefaultMetadata(),
        staticFilesMetadata: null,
        titleTemplates,
        metadataContext,
        buildState,
        leafSegmentStaticIcons,
      });

      expect(rootResolved.twitter?.site).toBe('@usebaci');
      expect(rootResolved.twitter?.creator).toBe('@usebaci');

      // 2. Merge handle-less merchant segment metadata built by
      //    `buildStorefrontTwitterMetadata` on top of the root layout.
      const childTwitter = buildStorefrontTwitterMetadata({
        baseUrl: 'https://ada-fashion.example.com',
        businessName: 'Ada Fashion',
        title: 'Ada Fashion Blog',
        description: 'Style updates from Ada Fashion.',
        images: [null],
        socialMedia: { twitter: null },
      });

      const merged = await mergeMetadata(
        '/ada-fashion/blog',
        Promise.resolve('/blog'),
        {
          metadata: {
            metadataBase: new URL('https://ada-fashion.example.com'),
            twitter: childTwitter,
          },
          resolvedMetadata: rootResolved,
          staticFilesMetadata: null,
          titleTemplates,
          metadataContext,
          buildState,
          leafSegmentStaticIcons,
        }
      );

      expect(merged.twitter?.card).toBe('summary_large_image');
      expect(merged.twitter?.title?.absolute).toBe('Ada Fashion Blog');
      expect(merged.twitter?.site).toBeNull();
      expect(merged.twitter?.creator).toBeNull();

      // 3. Render the emitted Next.js `<meta>` head tags and verify neither
      //    `twitter:site`, `twitter:creator`, nor `@usebaci` is emitted.
      const renderedHtml = renderToStaticMarkup(
        createElement(
          Fragment,
          null,
          ...createMetadataElements(createSelectedMetadata(merged))
        )
      );
      expect(renderedHtml).toContain(
        '<meta name="twitter:card" content="summary_large_image"/>'
      );
      expect(renderedHtml).toContain(
        '<meta name="twitter:title" content="Ada Fashion Blog"/>'
      );
      expect(renderedHtml).not.toContain('name="twitter:site"');
      expect(renderedHtml).not.toContain('name="twitter:creator"');
      expect(renderedHtml).not.toContain('@usebaci');
    } finally {
      if (previousServerOnly) {
        nodeRequire.cache[serverOnlyPath] = previousServerOnly;
      } else {
        delete nodeRequire.cache[serverOnlyPath];
      }
    }
  });
});
