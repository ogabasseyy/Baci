import { expect, it, vi } from 'vitest';
import {
  generateObject,
  generateObjectWithChain,
  provider,
  respondByModel,
  schema,
} from './generate-object-with-chain.test-support';

it('binds instructions and validation to the actual responding provider', async () => {
  respondByModel({
    first: { name: 'first', price: 100 },
    second: { name: 'second', price: 100 },
  });
  const result = await generateObjectWithChain({
    chain: [provider('first'), provider('second')],
    schema,
    prompt: 'closed data',
    systemForProvider: (name) => `${name} schema`,
    validate: (parsed, _raw, name) =>
      name === 'second' && parsed.name === name ? null : 'unsupported action',
  });
  expect(result.providerName).toBe('second');
  expect(
    vi.mocked(generateObject).mock.calls.map(([args]) => args.system)
  ).toEqual(['first schema', 'second schema']);
});
