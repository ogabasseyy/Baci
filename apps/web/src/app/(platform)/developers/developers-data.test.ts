import { expect, it } from 'vitest';
import {
  DEVELOPERS_JSON_LD,
  DEVELOPERS_PAGE_DESCRIPTION,
} from './developers-data';

it('describes partner and agent integration consistently for discovery', () => {
  expect(DEVELOPERS_PAGE_DESCRIPTION).toContain('partner OpenAPI');
  expect(DEVELOPERS_PAGE_DESCRIPTION).toContain('MCP');
  expect(DEVELOPERS_JSON_LD.description).toBe(DEVELOPERS_PAGE_DESCRIPTION);
});
