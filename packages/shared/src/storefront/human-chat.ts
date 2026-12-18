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
  send: (input: Command) => Promise<Response>;
};
const tenantHeader = 'x-baci-santa-merchant-slug';

// Keep the bearer capability separate from analytics, shopping state and AI prompts.
export function humanChat({ slug, load, save, uuid, send }: Options) {
  let token: string | undefined;
  let cursor = 0;
  let restore = false;
  let polling = false;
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
  async function exchange(command: Command) {
    // Only writes retry, using the same conversation key and message ID.
    let res: Response;
    try {
      res = await send(command);
    } catch (error) {
      if (command.op === 'poll') throw error;
      res = await send(command);
    }
    if (!res.ok || res.headers.get(tenantHeader) !== slug)
      throw new Error('Support unavailable');
    const data: Batch = await res.json();
    if (typeof data.closed !== 'boolean' || !Array.isArray(data.messages))
      throw new Error('Invalid support response');
    return data;
  }
  function notice(text: string) {
    return new Response(text, {
      headers: { [tenantHeader]: slug, 'content-type': 'text/plain' },
    });
  }
  return {
    async request(ai: () => Promise<Response>, history: Turn[]) {
      const existing = active();
      if (existing) {
        const data = await exchange({
          op: 'send',
          token: existing,
          messages: history.slice(-1),
          clientMessageId: uuid(),
        });
        if (data.closed) throw new Error('Support conversation closed');
        return notice('Sent to the team. Replies will appear here.');
      }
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
      const key = uuid() + uuid();
      const data = await exchange({
        op: 'start',
        token: key,
        messages: history.slice(-200),
      });
      if (data.closed) throw new Error('Support unavailable');
      token = key;
      cursor = 0;
      restore = false;
      try {
        save(key);
      } catch {
        /* Keep the active channel in memory if storage is blocked. */
      }
      return notice(
        'Our team has your conversation. A person can reply here, so you won’t need to repeat yourself.'
      );
    },
    async poll() {
      const key = active();
      if (!key || polling) return;
      polling = true;
      try {
        const data = await exchange({ op: 'poll', token: key, after: cursor });
        const messages = data.messages.filter(
          (m) => restore || m.sender === 'store'
        );
        cursor = data.messages[data.messages.length - 1]?.id ?? cursor;
        if (data.messages.length < 100) {
          restore = false;
          if (data.closed) {
            try {
              save('');
            } catch {
              /* Already closed on the server. */
            }
            token = '';
            cursor = 0;
          }
        }
        return { messages, closed: !token };
      } finally {
        polling = false;
      }
    },
  };
}
export type HumanChat = ReturnType<typeof humanChat>;
export function storefrontSupport(
  input: Omit<Options, 'send'> & { endpoint: string }
) {
  return humanChat({
    ...input,
    send: async (command) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        return await fetch(input.endpoint, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'x-baci-human-chat': command.op,
            'x-baci-storefront-slug': input.slug,
          },
          body: JSON.stringify(command),
        });
      } finally {
        clearTimeout(timer);
      }
    },
  });
}
