import type { z } from 'zod';
import { JumiaApiError } from './jumia-api-error';
import type { JumiaRetainedRequestMethod } from './jumia-retained-transport';

const REQUEST_TIMEOUT_MS = 30_000;

/** Historical unselected path, including its existing 401 handling. */
export async function requestLegacyJumiaJson(
  url: string,
  method: JumiaRetainedRequestMethod,
  token: string,
  schema: z.ZodType | undefined,
  body: unknown,
  send: (url: string, init: RequestInit) => Promise<Response>,
  refresh: () => Promise<string | null>
): Promise<unknown> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    let response = await send(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    // Auto-retry on 401 with refreshed token
    if (response.status === 401) {
      const freshToken = await refresh();
      if (!freshToken) {
        throw new JumiaApiError(
          401,
          'Access token is null after refresh — cannot retry request'
        );
      }
      const retryController = new AbortController();
      const retryTimeout = setTimeout(
        () => retryController.abort(),
        REQUEST_TIMEOUT_MS
      );
      try {
        response = await send(url, {
          method,
          headers: {
            ...headers,
            Authorization: `Bearer ${freshToken}`,
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: retryController.signal,
        });
      } finally {
        clearTimeout(retryTimeout);
      }
    }

    if (!response.ok) {
      const text = await response.text();
      throw new JumiaApiError(response.status, text, text);
    }

    let json: unknown;
    try {
      json = await response.json();
    } catch {
      throw new JumiaApiError(
        response.status,
        'Response body is not valid JSON'
      );
    }
    if (schema) {
      return schema.parse(json);
    }
    return json;
  } catch (error) {
    if (error instanceof JumiaApiError) throw error;
    if (
      (error instanceof Error || error instanceof DOMException) &&
      error.name === 'AbortError'
    ) {
      throw new JumiaApiError(408, 'Request timed out');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
