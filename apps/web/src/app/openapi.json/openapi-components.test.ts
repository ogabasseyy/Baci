import { describe, expect, it } from 'vitest';
import {
  AGENTIC_API_VERSION,
  SUPPORTED_AGENTIC_API_VERSIONS,
} from '@/lib/agentic/request-integrity';
import {
  buildErrorResponseDefinition,
  buildOpenApiComponents,
  OPENAPI_CONTRACT_VERSION,
  RESOURCE_ERROR_RESPONSES,
  STANDARD_ERROR_RESPONSES,
} from './openapi-components';

describe('openapi-components', () => {
  it('exposes the required Api-Version header and supported versions', () => {
    const components = buildOpenApiComponents(false);

    expect(OPENAPI_CONTRACT_VERSION).toBe(AGENTIC_API_VERSION);
    expect(components.parameters.ApiVersion).toMatchObject({
      name: 'Api-Version',
      in: 'header',
      required: true,
      schema: {
        enum: [...SUPPORTED_AGENTIC_API_VERSIONS],
        default: AGENTIC_API_VERSION,
      },
    });
    expect(STANDARD_ERROR_RESPONSES['400']).toBeDefined();
    expect(RESOURCE_ERROR_RESPONSES['404']).toBeDefined();
    expect(buildErrorResponseDefinition('Bad input').description).toBe(
      'Bad input'
    );
  });

  it('enforces CatalogSearchRequest anyOf and required CheckoutSessionRequest item IDs', () => {
    const components = buildOpenApiComponents(true);

    expect(components.schemas.CatalogSearchRequest.anyOf).toHaveLength(2);
    expect(components.schemas.CatalogProductRequest.required).toEqual(['id']);
    expect(components.schemas.CheckoutSessionRequest.required).toEqual([
      'items',
    ]);
    expect(
      components.schemas.CheckoutSessionRequest.properties.items.items.required
    ).toEqual(['id', 'quantity']);
    expect(components.schemas.ErrorResponse.required).toEqual(['error']);
  });
});
