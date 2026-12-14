import { afterEach, beforeEach, vi } from 'vitest';
import { fetchSharedCartProducts } from './shared-cart-client';
import {
  mockAdopted,
  resetCartSessionHintForTests,
} from './shared-cart-provisioning.test-support';

export function setupCartActions() {
  afterEach(() => {
    resetCartSessionHintForTests();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    resetCartSessionHintForTests();
    vi.mocked(fetchSharedCartProducts).mockResolvedValue(new Map());
    mockAdopted();
  });
}
