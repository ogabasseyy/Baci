import {
  generateObject as generateObjectImpl,
  generateText as generateTextImpl,
  Output as OutputImpl,
} from 'ai';
import { beforeEach, vi } from 'vitest';
import { z as zImpl } from 'zod';
import {
  ALL_OBJECT_PROVIDERS_FAILED_ERROR_NAME as ALL_OBJECT_PROVIDERS_FAILED_ERROR_NAMEImpl,
  generateObjectWithChain as generateObjectWithChainImpl,
} from './generate-object-with-chain';
import { resetProviderCooldowns as resetProviderCooldownsImpl } from './provider-cooldown';
import type { TextProvider } from './text-provider-chain';
export const ALL_OBJECT_PROVIDERS_FAILED_ERROR_NAME =
  ALL_OBJECT_PROVIDERS_FAILED_ERROR_NAMEImpl;
export const generateObject = generateObjectImpl;
export const generateObjectWithChain = generateObjectWithChainImpl;
export const generateText = generateTextImpl;
export const Output = OutputImpl;
export const resetProviderCooldowns = resetProviderCooldownsImpl;
export const z = zImpl;

vi.mock('ai', () => ({
  generateObject: vi.fn(),
  generateText: vi.fn(),
  Output: { json: vi.fn(() => ({ name: 'json' })) },
}));

const schema = z.object({
  name: z.string().min(1),
  price: z.number(),
});

function provider(name: string, opportunistic = false): TextProvider {
  return {
    name,
    model: { id: name } as unknown as TextProvider['model'],
    opportunistic,
  };
}

type Behavior = unknown | Error;

function respondByModel(map: Record<string, Behavior>) {
  vi.mocked(generateObject).mockImplementation(((opts: {
    model: { id: string };
  }) => {
    const behavior = map[opts.model.id];
    if (behavior instanceof Error) {
      return Promise.reject(behavior);
    }
    return Promise.resolve({ object: behavior });
  }) as unknown as typeof generateObject);
}

beforeEach(() => {
  vi.mocked(generateObject).mockReset();
  vi.mocked(generateText).mockReset();
  resetProviderCooldowns();
});

export { provider, respondByModel, schema };
