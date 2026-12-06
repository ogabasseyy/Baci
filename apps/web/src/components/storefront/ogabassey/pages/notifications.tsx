'use client';

import {
  ArrowLeft,
  Bell,
  Check,
  CheckCheck,
  EyeOff,
  PiggyBank,
} from 'lucide-react';
import type { Route } from 'next';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import { fetchWithCsrf } from '@/lib/api-client';
import {
  type customerSavingsNotificationSchema,
  customerSavingsNotificationsApiResponseSchema,
} from '@/schemas/customer-savings-notifications';

type InboxItem = z.infer<typeof customerSavingsNotificationSchema>;

const inboxEndpoint = '/api/storefront/customer/savings/notifications';
const dateLabel = new Intl.DateTimeFormat('en-NG', { dateStyle: 'long' });
const timeLabel = new Intl.DateTimeFormat('en-NG', { timeStyle: 'short' });

export function OgabasseyV2Notifications({
  merchantId,
  accountHref,
}: {
  merchantId: string;
  accountHref: Route;
}) {
  const [items, setItems] = useState<InboxItem[]>([]);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>(
    'loading'
  );
  const [readError, setReadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const mutation = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ merchantId });

    async function loadInbox() {
      try {
        const response = await fetch(`${inboxEndpoint}?${query}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('Unable to load inbox');
        const inbox = customerSavingsNotificationsApiResponseSchema.parse(
          await response.json()
        );
        if (!controller.signal.aborted) {
          setItems(inbox.notifications);
          setLoadState('ready');
        }
      } catch {
        if (!controller.signal.aborted) setLoadState('error');
      }
    }

    void loadInbox();
    return () => {
      controller.abort();
      mutation.current?.abort();
    };
  }, [merchantId, loadAttempt]);

  const unreadItems = items.filter((item) => !item.readAt);
  const visibleItems = filter === 'all' ? items : unreadItems;
  const groups = new Map<string, InboxItem[]>();
  for (const item of visibleItems) {
    const date = dateLabel.format(new Date(item.createdAt));
    const group = groups.get(date);
    if (group) group.push(item);
    else groups.set(date, [item]);
  }

  async function markRead(selected: InboxItem[]) {
    if (mutation.current) return;
    const controller = new AbortController();
    mutation.current = controller;
    setSaving(true);
    setReadError(false);

    const readIds = new Set<string>();
    try {
      for (
        let offset = 0;
        offset < selected.length && !controller.signal.aborted;
        offset += 4
      ) {
        const batch = selected.slice(offset, offset + 4);
        await Promise.allSettled(
          batch.map(async ({ id }) => {
            const result = await fetchWithCsrf(inboxEndpoint, {
              method: 'PATCH',
              body: JSON.stringify({ merchantId, readNotificationId: id }),
              signal: controller.signal,
            });
            if (result.ok && (await result.json()).success === true)
              readIds.add(id);
          })
        );
      }
      if (!controller.signal.aborted) {
        const timestamp = new Date().toISOString();
        setItems((current) =>
          current.map((item) =>
            readIds.has(item.id) ? { ...item, readAt: timestamp } : item
          )
        );
        setReadError(readIds.size !== selected.length);
      }
    } finally {
      if (mutation.current === controller) mutation.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  return (
    <div className="oga-inbox">
      <header className="oga-inbox-heading">
        <Link className="oga-inbox-back" href={accountHref}>
          <ArrowLeft size={16} aria-hidden="true" /> Back to account
        </Link>
        <h1>Notifications</h1>
        <p>Updates about your device savings.</p>
      </header>

      {loadState === 'loading' && (
        <p className="oga-inbox-message" role="status">
          Loading notifications…
        </p>
      )}
      {loadState === 'error' && (
        <div className="oga-inbox-message">
          <p role="alert">Couldn’t load notifications.</p>
          <button
            type="button"
            className="oga-inbox-action"
            onClick={() => {
              setLoadState('loading');
              setLoadAttempt((attempt) => attempt + 1);
            }}
          >
            Try again
          </button>
        </div>
      )}

      {loadState === 'ready' && (
        <>
          <div className="oga-inbox-controls">
            <div
              className="oga-inbox-filters"
              role="group"
              aria-label="Show notifications"
            >
              <button
                type="button"
                aria-pressed={filter === 'all'}
                onClick={() => setFilter('all')}
              >
                All
              </button>
              <button
                type="button"
                aria-pressed={filter === 'unread'}
                onClick={() => setFilter('unread')}
              >
                Unread ({unreadItems.length})
              </button>
            </div>
            {unreadItems.length > 0 && (
              <button
                type="button"
                className="oga-inbox-action"
                disabled={saving}
                onClick={() => void markRead(unreadItems)}
              >
                <CheckCheck size={18} aria-hidden="true" />{' '}
                {saving ? 'Updating…' : 'Mark all as read'}
              </button>
            )}
          </div>
          {readError && (
            <p role="alert" className="oga-inbox-error">
              Some notifications couldn’t be marked as read. Try again.
            </p>
          )}
          {visibleItems.length === 0 && (
            <div className="oga-inbox-message">
              <Bell size={24} aria-hidden="true" />
              <h2>
                {filter === 'unread' ? 'All caught up' : 'No notifications yet'}
              </h2>
              <p>
                {filter === 'unread'
                  ? 'You have no unread notifications.'
                  : 'Updates about your savings will appear here.'}
              </p>
            </div>
          )}
          {[...groups].map(([date, notifications]) => (
            <section key={date} className="oga-inbox-date">
              <h2>{date}</h2>
              <ul>
                {notifications.map((item) => (
                  <li
                    key={item.id}
                    className="oga-inbox-item"
                    data-unread={!item.readAt}
                  >
                    <span className="oga-inbox-icon">
                      <PiggyBank size={21} aria-hidden="true" />
                    </span>
                    <div className="oga-inbox-content">
                      <div className="oga-inbox-item-heading">
                        <h3>{item.title}</h3>
                        {!item.readAt && (
                          <span className="oga-inbox-unread">Unread</span>
                        )}
                      </div>
                      <p>{item.body}</p>
                      <time dateTime={item.createdAt}>
                        {timeLabel.format(new Date(item.createdAt))}
                      </time>
                    </div>
                    <div className="oga-inbox-item-actions">
                      {!item.readAt && (
                        <button
                          type="button"
                          className="oga-inbox-action"
                          disabled={saving}
                          aria-label={`Mark as read: ${item.title}`}
                          onClick={() => void markRead([item])}
                        >
                          <Check size={16} aria-hidden="true" /> Mark as read
                        </button>
                      )}
                      <button
                        type="button"
                        className="oga-inbox-action"
                        disabled={saving}
                        title="Hide for this visit"
                        aria-label={`Hide for this visit: ${item.title}`}
                        onClick={() =>
                          setItems((current) =>
                            current.filter(({ id }) => id !== item.id)
                          )
                        }
                      >
                        <EyeOff size={16} aria-hidden="true" /> Hide
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </div>
  );
}
