import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAgentStore } from '@/stores/agent-store';

type FocusEvent = 'focus' | 'blur';

const listeners: Record<string, Map<FocusEvent, Set<() => void>>> = {};
let activeNavKey = 'tab';

function emitNav(key: string, event: FocusEvent) {
  const callbacks = listeners[key]?.get(event);
  if (!callbacks) return;
  for (const cb of callbacks) cb();
}

function makeNav(key: string) {
  let focused = true;
  listeners[key] = new Map([
    ['focus', new Set()],
    ['blur', new Set()],
  ]);
  return {
    isFocused: () => focused,
    setFocused: (v: boolean) => {
      focused = v;
    },
    addListener: (event: FocusEvent, cb: () => void) => {
      listeners[key]?.get(event)?.add(cb);
      return () => {
        listeners[key]?.get(event)?.delete(cb);
      };
    },
  };
}

const navByKey: Record<string, ReturnType<typeof makeNav>> = {};

vi.mock('expo-router', () => ({
  useNavigation: () => navByKey[activeNavKey],
}));

import { useRegisterAgentScreenContext } from './useRegisterAgentScreenContext';

function OrdersTabScreen() {
  useRegisterAgentScreenContext({ screen: 'orders' });
  return null;
}

function OrderDetailScreen({ orderId }: { orderId: string }) {
  useRegisterAgentScreenContext({
    screen: 'order_detail',
    entityId: orderId,
    entityLabel: 'ORD-100',
  });
  return null;
}

describe('useRegisterAgentScreenContext focus & unmount lifecycle', () => {
  beforeEach(() => {
    useAgentStore.getState().setScreenContext(null);
    navByKey.tab = makeNav('tab');
    navByKey.detail = makeNav('detail');
    activeNavKey = 'tab';
  });

  it('restores mounted tab context when stack screen blurs/unmounts and clears when blurring to non-registered screen', () => {
    activeNavKey = 'tab';
    const tabRender = render(<OrdersTabScreen />);
    expect(useAgentStore.getState().screenContext?.screen).toBe('orders');

    // Push detail screen while tab stays mounted
    act(() => {
      navByKey.tab.setFocused(false);
      emitNav('tab', 'blur');
    });
    expect(useAgentStore.getState().screenContext).toBeNull();

    activeNavKey = 'detail';
    const detailRender = render(
      <OrderDetailScreen orderId="11111111-1111-4111-8111-111111111111" />
    );
    expect(useAgentStore.getState().screenContext?.screen).toBe('order_detail');

    // Pop back to tab: tab regains focus BEFORE or AFTER detail unmounts
    act(() => {
      navByKey.tab.setFocused(true);
      emitNav('tab', 'focus');
    });
    expect(useAgentStore.getState().screenContext?.screen).toBe('orders');

    // Detail unmounting AFTER tab focused must NOT wipe tab's context (identity check!)
    detailRender.unmount();
    expect(useAgentStore.getState().screenContext?.screen).toBe('orders');

    // Unmounting tab clears its own context
    tabRender.unmount();
    expect(useAgentStore.getState().screenContext).toBeNull();
  });
});
