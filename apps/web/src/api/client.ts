/**
 * Talking to the openHomeCycling server, when there is one. The app is served by the server
 * at home; on GitHub Pages there is none, and everything stays in the browser.
 */
import type { ApiErrorBody, InstanceInfo } from '@ohc/server/api';

export const API_BASE = `${import.meta.env.BASE_URL}api/v1`;

export class ApiError extends Error {
  override name = 'ApiError';
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Call the API. Throws an ApiError with the server's message if the answer is not 2xx. */
export async function api<T = void>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(API_BASE + path, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'The server cannot be reached. Check your connection.');
  }
  if (!response.ok) {
    let message = `The server answered ${response.status}.`;
    try {
      message = ((await response.json()) as ApiErrorBody).error ?? message;
    } catch {
      // Not JSON: keep the status message.
    }
    throw new ApiError(response.status, message);
  }
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/**
 * Ask whether a server is there. Null on a static host: GitHub Pages answers 404, and a
 * development server without the API answers with the app's HTML.
 */
export async function findServer(): Promise<InstanceInfo | null> {
  try {
    const response = await fetch(`${API_BASE}/instance`, { credentials: 'same-origin' });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
      return null;
    }
    const body = (await response.json()) as Partial<InstanceInfo>;
    return typeof body.signup === 'string' ? (body as InstanceInfo) : null;
  } catch {
    return null;
  }
}
