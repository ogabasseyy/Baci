import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { attAuthorizationGate } from './att-authorization-gate';

describe('attAuthorizationGate', () => {
  afterEach(() => {
    attAuthorizationGate.setPending(false);
  });

  it('notifies subscribers only when the pending state changes', () => {
    const listener = jest.fn();
    const unsubscribe = attAuthorizationGate.subscribe(listener);

    expect(attAuthorizationGate.isPending()).toBe(false);

    attAuthorizationGate.setPending(false);
    expect(listener).not.toHaveBeenCalled();

    attAuthorizationGate.setPending(true);
    expect(attAuthorizationGate.isPending()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    attAuthorizationGate.setPending(false);
    expect(attAuthorizationGate.isPending()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    attAuthorizationGate.setPending(true);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
