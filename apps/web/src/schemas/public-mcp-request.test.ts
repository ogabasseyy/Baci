// @vitest-environment node

import { describe, expect, it } from 'vitest';
import {
  publicMcpBrowseCategoriesArgsSchema,
  publicMcpGetProductArgsSchema,
  publicMcpGetStoreInfoArgsSchema,
  publicMcpInitializeParamsSchema,
  publicMcpJsonRpcRequestSchema,
  publicMcpSearchProductsArgsSchema,
  publicMcpToolCallParamsSchema,
} from './public-mcp-request';

describe('public-mcp-request schemas', () => {
  it('validates a well-formed JSON-RPC 2.0 request envelope', () => {
    const parsed = publicMcpJsonRpcRequestSchema.safeParse({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18' },
    });

    expect(parsed.success).toBe(true);
  });

  it('rejects non-2.0 JSON-RPC envelopes and null request ids while allowing id-less notifications', () => {
    expect(
      publicMcpJsonRpcRequestSchema.safeParse({
        jsonrpc: '1.0',
        id: 1,
        method: 'ping',
      }).success
    ).toBe(false);
    expect(
      publicMcpJsonRpcRequestSchema.safeParse({
        jsonrpc: '2.0',
        id: null,
        method: 'tools/call',
        params: { name: 'get_store_info' },
      }).success
    ).toBe(false);
    expect(
      publicMcpJsonRpcRequestSchema.safeParse({
        jsonrpc: '2.0',
        id: 1.5,
        method: 'ping',
      }).success
    ).toBe(false);
    expect(
      publicMcpJsonRpcRequestSchema.safeParse({
        jsonrpc: '2.0',
        id: '',
        method: 'ping',
      }).success
    ).toBe(false);
    expect(
      publicMcpJsonRpcRequestSchema.safeParse({
        jsonrpc: '2.0',
        method: 'notifications/initialized',
      }).success
    ).toBe(true);
    expect(
      publicMcpInitializeParamsSchema.safeParse({
        protocolVersion: '2024-11-05',
      }).success
    ).toBe(true);
    expect(
      publicMcpInitializeParamsSchema.safeParse({
        protocolVersion: 'not-a-version',
      }).success
    ).toBe(false);
  });

  it('rejects inverted price ranges in search_products', () => {
    const parsed = publicMcpSearchProductsArgsSchema.safeParse({
      query: 'iphone',
      min_price: 500_000,
      max_price: 100_000,
    });

    expect(parsed.success).toBe(false);
  });

  it('requires exactly one of a valid UUID product_id or slug in get_product', () => {
    expect(publicMcpGetProductArgsSchema.safeParse({}).success).toBe(false);
    expect(
      publicMcpGetProductArgsSchema.safeParse({ product_id: 'not-a-uuid' })
        .success
    ).toBe(false);
    expect(
      publicMcpGetProductArgsSchema.safeParse({
        product_id: '11111111-1111-4111-8111-111111111111',
        slug: 'iphone-16-pro',
      }).success
    ).toBe(false);
    expect(
      publicMcpGetProductArgsSchema.safeParse({ slug: 'iphone-16-pro' }).success
    ).toBe(true);
    expect(
      publicMcpGetProductArgsSchema.safeParse({
        product_id: '11111111-1111-4111-8111-111111111111',
      }).success
    ).toBe(true);
  });

  it('applies bounded defaults for browse_categories, get_store_info, and tools/call', () => {
    expect(publicMcpBrowseCategoriesArgsSchema.parse({})).toEqual({
      limit: 30,
    });
    expect(
      publicMcpGetStoreInfoArgsSchema.parse({ topic: 'shipping' })
    ).toEqual({ topic: 'shipping' });
    expect(
      publicMcpToolCallParamsSchema.safeParse({
        name: 'unknown_tool',
      }).success
    ).toBe(false);
  });
});
