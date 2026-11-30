import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { buildRuntimeDomPrimitivesSnippet } from './runtime-dom-primitives';

describe('runtime-dom-primitives', () => {
  it('forces open shadow roots while reading each ShadowRootInit option at most once', () => {
    const receivedShadowInits: Record<string, unknown>[] = [];
    let delegatesReads = 0;

    class FakeElement {
      attachShadow(init: Record<string, unknown>) {
        receivedShadowInits.push({ ...init });
        return { mode: init.mode };
      }
    }

    const ctx: { lockShadow?: () => void; [key: string]: unknown } = {
      Element: FakeElement,
      URL,
      MessageChannel,
      MessagePort,
    };

    vm.runInNewContext(
      `${buildRuntimeDomPrimitivesSnippet()}\nglobalThis.lockShadow = lockOpenShadowIntrinsic;`,
      ctx
    );
    if (typeof ctx.lockShadow !== 'function') {
      throw new Error('Expected lockOpenShadowIntrinsic');
    }
    ctx.lockShadow();

    const el = new FakeElement();
    const statefulInit: Record<string, unknown> = {
      mode: 'closed',
      slotAssignment: 'manual',
      serializable: true,
    };
    let clonableReadBeforeDelegates = false;
    Object.defineProperty(statefulInit, 'clonable', {
      get: () => {
        clonableReadBeforeDelegates = delegatesReads === 0;
        return true;
      },
    });
    Object.defineProperty(statefulInit, 'delegatesFocus', {
      get: () => {
        delegatesReads += 1;
        return clonableReadBeforeDelegates && delegatesReads === 1;
      },
    });
    el.attachShadow(statefulInit);

    expect(delegatesReads).toBe(1);
    expect(receivedShadowInits).toEqual([
      {
        mode: 'open',
        delegatesFocus: true,
        slotAssignment: 'manual',
        clonable: true,
        serializable: true,
      },
    ]);
  });
});
