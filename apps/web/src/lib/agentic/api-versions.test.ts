import { describe, expect, it } from 'vitest';
import {
  ACP_STABLE_AGENTIC_API_VERSION,
  AGENTIC_API_VERSION,
  PREVIOUS_AGENTIC_API_VERSION,
  SUPPORTED_AGENTIC_API_VERSIONS,
} from './api-versions';

describe('agentic api-versions', () => {
  it('exports the supported API versions in descending order', () => {
    expect(SUPPORTED_AGENTIC_API_VERSIONS).toEqual([
      AGENTIC_API_VERSION,
      ACP_STABLE_AGENTIC_API_VERSION,
      PREVIOUS_AGENTIC_API_VERSION,
    ]);
  });
});
