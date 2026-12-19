import { isStorefrontShoppingAcknowledgement } from './is-storefront-shopping-acknowledgement';

type Turn = { role: string; content: string };
type HumanMessage = {
  sender: 'customer' | 'assistant' | 'store';
  text: string;
  id: number;
};
type Batch = { closed: boolean; messages: HumanMessage[] };
type Command = {
  op: 'start' | 'send' | 'poll';
  token: string;
  messages?: Turn[];
  clientMessageId?: string;
  after?: number;
};
type Options = {
  slug: string;
  uuid: () => string;
  load: () => string;
  save: (key: string) => void;
  send: (input: Command, signal?: AbortSignal) => Promise<Response>;
};
const tenantHeader = 'x-baci-santa-merchant-slug';

// Keep the bearer capability separate from analytics, shopping state and AI prompts.
export function humanChat({ slug, load, save, uuid, send }: Options) {
  let token: string | undefined;
  let pendingStart: Command | undefined;
  let cursor = 0;
  let restore = false;
  let polling = false;
  let pending = Promise.resolve();
  const queued: HumanMessage[] = [];
  function serialize<T>(work: () => T | Promise<T>) {
    const task = pending.then(work);
    pending = task.then(
      () => undefined,
      () => undefined
    );
    return task;
  }
  function active() {
    if (token === undefined) {
      try {
        token = load();
      } catch {
        token = '';
      }
      restore = !!token;
    }
    return token;
  }
  async function dispatch(command: Command) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await send(command, controller.signal);
      // Read the complete body while the network timeout still applies.
      const data =
        response.ok || response.status === 404
          ? await response.json()
          : undefined;
      return { response, data };
    } finally {
      clearTimeout(timer);
    }
  }
  async function exchange(command: Command, replaying = false) {
    // Only writes retry, using the same conversation key and message ID.
    let ambiguous = false;
    let reply: Awaited<ReturnType<typeof dispatch>>;
    try {
      reply = await dispatch(command);
    } catch (error) {
      if (command.op === 'poll') throw error;
      ambiguous = true;
      reply = await dispatch(command);
    }
    const { response: res, data } = reply;
    if (
      res.status === 404 &&
      res.headers.get(tenantHeader) === slug &&
      data?.missing === true
    )
      return { closed: true, messages: [], missing: true };
    // A rejected retry says nothing about the first dispatch. Reconcile
    // via a tenant-attested poll before dropping any pending capability.
    if (
      !replaying &&
      !ambiguous &&
      command.op === 'start' &&
      ((res.status >= 400 && res.status < 500) ||
        (res.status === 503 &&
          res.headers.get(tenantHeader) === slug &&
          res.headers.get('x-baci-support-unavailable') === 'unconfigured'))
    )
      release();
    if (!res.ok || res.headers.get(tenantHeader) !== slug)
      throw new Error('Support unavailable');

    if (typeof data.closed !== 'boolean' || !Array.isArray(data.messages))
      throw new Error('Invalid support response');
    return { ...(data as Batch), missing: false };
  }
  function notice(text: string) {
    return new Response(text, {
      headers: { [tenantHeader]: slug, 'content-type': 'text/plain' },
    });
  }
  async function drainPage() {
    const key = active();
    if (!key) return;
    const data = await reconcile({ op: 'poll', token: key, after: cursor });
    queued.push(
      ...data.messages.filter((m) => restore || m.sender === 'store')
    );
    cursor = data.messages[data.messages.length - 1]?.id ?? cursor;
    if (data.messages.length < 100) {
      restore = false;
      if (data.closed) release();
    }
    return data.closed;
  }
  async function reconcile(command: Command) {
    const result = await exchange(command);
    if (
      result.missing &&
      pendingStart &&
      pendingStart.token === command.token
    ) {
      // The first transfer never landed. Replay it under the same idempotent
      // capability before delivering the next staff-only turn.
      const recovered = await exchange(pendingStart, true);
      if (recovered.missing) throw new Error('Transfer unavailable');
      pendingStart = undefined;
      return exchange(command);
    }
    pendingStart = undefined;
    return result;
  }
  function release() {
    pendingStart = undefined;
    token = '';
    cursor = 0;
    restore = false;
    try {
      save('');
    } catch {
      /* Session is closed on the server. */
    }
  }
  async function start(history: Turn[]) {
    const key = uuid() + uuid();
    // Persist the capability before dispatch. A lost acknowledgement can
    // then be reconciled by polling, even after a page reload.
    token = key;
    cursor = 0;
    restore = false;
    try {
      save(key);
    } catch {
      /* Keep the active channel in memory if storage is blocked. */
    }
    pendingStart = {
      op: 'start',
      token: key,
      messages: history.slice(-200),
    };
    const data = await exchange(pendingStart);
    pendingStart = undefined;
    if (data.closed) throw new Error('Support unavailable');
    return notice(
      'Our team has your conversation. A person can reply here, so you won’t need to repeat yourself.'
    );
  }
  return {
    active: () => !!active(),
    reset: () =>
      serialize(() => {
        queued.length = 0;
        release();
      }),
    request(
      ai: () => Promise<Response>,
      history: Turn[],
      destination?: 'staff'
    ) {
      // Capture the destination before an in-flight poll can close the session.
      const forStaff = !!active();
      return serialize(async () => {
        if (forStaff || active()) {
          const existing = active();
          if (existing) {
            const data = await reconcile({
              op: 'send',
              token: existing,
              messages: history.slice(-1),
              clientMessageId: uuid(),
            });
            if (!data.closed)
              return notice('Sent to the team. Replies will appear here.');
            if (data.missing) release();
            while (active()) {
              if (!(await drainPage()))
                throw new Error('Invalid session status');
            }
          }
          try {
            return await start(history.slice(-1));
          } catch (error) {
            // An ambiguous transfer still has a capability to reconcile.
            if (active()) throw error;
            return notice(
              'Human support ended. Your message was not sent. Your next message will go to the AI assistant.'
            );
          }
        }
        // An explicit support control already establishes consent. It
        // must work even when this store has no conversational provider.
        if (destination === 'staff') return start(history);
        let response: Response | undefined;
        try {
          response = await ai();
        } catch {
          /* A separate request can still reach the inbox. */
        }
        if (
          response &&
          (response.ok || response.status < 500) &&
          !(
            response.ok &&
            response.headers.get(tenantHeader) === slug &&
            ['static', 'catalog_unavailable', 'handoff'].includes(
              response.headers.get('x-baci-chat-fallback') ?? ''
            )
          )
        )
          return response;
        try {
          const acknowledgement = await start(history);
          // Only pass through a same-store, opaque checkpoint to the caller.
          // It never enters the staff transcript or support request.
          const checkpoint =
            response?.ok && response.headers.get(tenantHeader) === slug
              ? response.headers.get('x-baci-shopping-state')
              : null;
          if (
            checkpoint &&
            /^ek1\.[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(
              checkpoint
            )
          )
            acknowledgement.headers.set('x-baci-shopping-state', checkpoint);
          return acknowledgement;
        } catch (error) {
          if (response?.ok) return response;
          throw error;
        }
      });
    },
    poll() {
      if (polling || (!active() && !queued.length))
        return Promise.resolve(undefined);
      polling = true;
      return serialize(async () => {
        if (!queued.length) await drainPage();
        while (restore && active()) await drainPage();
        return { messages: queued.splice(0), closed: !active() };
      }).finally(() => {
        polling = false;
      });
    },
  };
}
export type HumanChat = ReturnType<typeof humanChat>;
export function storefrontSupport(
  input: Omit<Options, 'send'> & { endpoint: string }
) {
  return humanChat({
    ...input,
    send: (command, signal) =>
      fetch(input.endpoint, {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          'x-baci-human-chat': command.op,
          'x-baci-storefront-slug': input.slug,
        },
        body: JSON.stringify(command),
      }),
  });
}

// An attested handover response can carry a newer checkpoint. Keep its
// decision independent of the transcript sent to an AI or a new staff case.
export function storefrontConversation<
  T extends {
    role: string;
    text: string;
    endsService?: boolean;
    supportOnly?: boolean;
    shoppingState?: string;
  },
>(
  history: readonly T[],
  failed: (turn: T) => boolean,
  hasCards: (turn: T) => boolean
) {
  const transcript: T[] = [];
  let previous: T | undefined;
  for (const turn of history) {
    if (
      turn.role === 'model' &&
      turn.endsService &&
      !turn.supportOnly &&
      !failed(turn)
    ) {
      transcript.length = 0;
      previous = undefined;
      continue;
    }
    if (turn.role === 'model' && turn.shoppingState) previous = turn;
    if (turn.supportOnly) continue;
    const before = transcript[transcript.length - 1];
    if (
      turn.role === 'model' &&
      !failed(turn) &&
      (hasCards(turn) ||
        before?.role !== 'user' ||
        !isStorefrontShoppingAcknowledgement(before.text))
    )
      previous = turn;
    transcript.push(turn);
  }
  return { previous, transcript };
}
