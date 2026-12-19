// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { type OptimisticInboxMessage, useInboxOutbox } from './useInboxOutbox';

function open(client: QueryClient, merchant = 'store-a', id = 42) {
  return renderHook(() => useInboxOutbox(merchant, id), {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client }, children),
  });
}
const reply: OptimisticInboxMessage = {
  id: -1,
  clientMessageId: 'm_one',
  lastKnownId: 10,
  deliveryStatus: 'sending',
  kind: 'text',
  sender: 'store',
  text: 'Hello',
  createdAt: '2026-12-19T00:00:00Z',
};

describe('useInboxOutbox', () => {
  it('drains in order across a remount and recovers after a refused send', async () => {
    const client = new QueryClient();
    const first = open(client);
    const events: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const request = first.result.current.outbox.enqueue(async () => {
      events.push('send');
      await held;
      throw new Error('refused');
    });
    first.unmount();
    const second = open(client);
    const next = second.result.current.outbox.enqueue(async () => {
      events.push('next');
    });
    const done = second.result.current.outbox
      .drain()
      .then(() => events.push('done'));
    await Promise.resolve();
    expect(events).toEqual(['send']);
    release();
    await expect(request).rejects.toThrow('refused');
    await Promise.all([next, done]);
    expect(events).toEqual(['send', 'next', 'done']);
    second.unmount();
    client.clear();
  });
  it('shares pending replies and the close barrier only within the same store and chat', () => {
    const client = new QueryClient();
    const screen = open(client);
    const peer = open(client);
    const otherStore = open(client, 'store-b');
    const otherChat = open(client, 'store-a', 43);
    act(() => {
      screen.result.current.outbox.publish([reply]);
      screen.result.current.outbox.setClosing(true);
    });
    expect(peer.result.current.messages).toEqual([reply]);
    expect(peer.result.current.closing).toBe(true);
    for (const separate of [otherStore, otherChat]) {
      expect(separate.result.current.messages).toEqual([]);
      expect(separate.result.current.closing).toBe(false);
    }
    screen.unmount();
    act(() => peer.result.current.outbox.setClosing(false));
    expect(peer.result.current.closing).toBe(false);
    for (const item of [peer, otherStore, otherChat]) item.unmount();
    client.clear();
  });
  it('invalidates a late receipt on logout even after the same thread is opened again', () => {
    const client = new QueryClient();
    const screen = open(client);
    const previous = screen.result.current;
    act(() => previous.outbox.publish([reply]));
    screen.unmount();
    expect(previous.isCurrent()).toBe(true);
    client.clear();
    const next = open(client);
    expect(previous.isCurrent()).toBe(false);
    expect(next.result.current.isCurrent()).toBe(true);
    act(() =>
      previous.outbox.publish([{ ...reply, deliveryStatus: 'unconfirmed' }])
    );
    expect(next.result.current.messages).toEqual([]);
    next.unmount();
    client.clear();
  });
});
