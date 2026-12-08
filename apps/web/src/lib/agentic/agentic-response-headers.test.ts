// @vitest-environment node

import { NextResponse } from 'next/server';
import { describe, expect, it } from 'vitest';
import {
  AGENTIC_API_VERSION,
  PREVIOUS_AGENTIC_API_VERSION,
} from '@/lib/agentic/api-versions';
import {
  AGENTIC_DEPRECATION_MINIMUM_NOTICE_DAYS,
  AGENTIC_DEPRECATION_POLICY_URL,
  buildAgenticDiscoveryHeaders,
  buildAgenticRestHeaders,
  resolveNegotiatedAgenticApiVersion,
  withAgenticRestHeaders,
} from './agentic-response-headers';

describe('agentic-response-headers', () => {
  it('builds IETF rate-limit and Api-Version headers for agentic routes', () => {
    const headers = buildAgenticRestHeaders('/api/agentic/catalog/search');

    expect(headers).toEqual({
      'RateLimit-Limit': '50',
      'RateLimit-Policy': '50;w=60',
      'Api-Version': AGENTIC_API_VERSION,
    });
    expect(AGENTIC_DEPRECATION_MINIMUM_NOTICE_DAYS).toBe(90);
    expect(AGENTIC_DEPRECATION_POLICY_URL).toBe(
      'https://usebaci.com/developers#versioning-and-deprecation'
    );
  });

  it('builds no-store discovery headers paired with RFC rate-limit headers', () => {
    const headers = buildAgenticDiscoveryHeaders('/openapi.json', {
      'Api-Version': AGENTIC_API_VERSION,
    });

    expect(headers['Cache-Control']).toBe(
      'no-store, max-age=0, must-revalidate'
    );
    expect(headers['CDN-Cache-Control']).toBe('no-store');
    expect(headers['Vercel-CDN-Cache-Control']).toBe('no-store');
    expect(headers['RateLimit-Limit']).toBe('50');
    expect(headers['RateLimit-Policy']).toBe('50;w=60');
    expect(headers['Api-Version']).toBe(AGENTIC_API_VERSION);
  });

  it('echoes a supported Api-Version header, defaults when omitted, and omits unsupported versions', () => {
    const supportedReq = new Request(
      'https://ogabassey.com/api/agentic/catalog/search',
      {
        headers: { 'Api-Version': PREVIOUS_AGENTIC_API_VERSION },
      }
    );
    const missingReq = new Request(
      'https://ogabassey.com/api/agentic/catalog/search'
    );
    const unsupportedReq = new Request(
      'https://ogabassey.com/api/agentic/catalog/search',
      {
        headers: { 'Api-Version': '1999-01-01' },
      }
    );

    expect(resolveNegotiatedAgenticApiVersion(supportedReq)).toBe(
      PREVIOUS_AGENTIC_API_VERSION
    );
    expect(resolveNegotiatedAgenticApiVersion(missingReq)).toBe(
      AGENTIC_API_VERSION
    );
    expect(resolveNegotiatedAgenticApiVersion(unsupportedReq)).toBeNull();

    const unsupportedRes = withAgenticRestHeaders(
      NextResponse.json({ error: 'Unsupported Api-Version' }, { status: 400 }),
      unsupportedReq
    );
    expect(unsupportedRes.headers.get('RateLimit-Limit')).toBe('50');
    expect(unsupportedRes.headers.get('RateLimit-Policy')).toBe('50;w=60');
    expect(unsupportedRes.headers.get('Api-Version')).toBeNull();
  });

  it('decorates responses without overwriting existing headers', () => {
    const req = new Request(
      'https://ogabassey.com/api/agentic/catalog/search',
      {
        headers: { 'Api-Version': PREVIOUS_AGENTIC_API_VERSION },
      }
    );
    const response = withAgenticRestHeaders(
      NextResponse.json(
        { error: 'Unauthorized' },
        {
          status: 401,
          headers: { 'RateLimit-Limit': '12' },
        }
      ),
      req
    );

    expect(response.status).toBe(401);
    expect(response.headers.get('RateLimit-Limit')).toBe('12');
    expect(response.headers.get('RateLimit-Policy')).toBe('50;w=60');
    expect(response.headers.get('Api-Version')).toBe(
      PREVIOUS_AGENTIC_API_VERSION
    );
  });
});
