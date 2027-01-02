// Leaflet extension — talking to the Leaflet app on this computer.
// Only the background script uses this, so the queue has a single writer.

import type { Highlight } from "../../src/model";

const PORTS = [47615, 47616, 47617];

export interface Saved {
  id: string;
  url: string;
  title: string;
  note: string;
  tags: string[];
  favorite: boolean;
  folderId: string | null;
  highlights: Highlight[];
  remindAt?: number | null;
}

export interface Info {
  collections: { id: string; label: string; depth: number }[];
  tags: string[];
  archive: boolean;
  exact?: boolean;
}

interface Stored {
  token?: string;
  queue?: { method: string; params: Record<string, unknown> }[];
  info?: Info;
  /** Show highlights and the saved mark on pages (needs site access). */
  onPages?: boolean;
  /** Save with one click on the toolbar button, without the form. */
  instant?: boolean;
}

/** Leaflet is closed, or its browser connection is switched off. */
export class Offline extends Error {}
/** This browser has not been connected yet, or was disconnected in Leaflet. */
export class NotConnected extends Error {}

export const load = (): Promise<Stored> => chrome.storage.local.get(null) as Promise<Stored>;
export const store = (v: Partial<Stored>): Promise<void> => chrome.storage.local.set(v);

let port: number | null = null;

async function findPort(): Promise<number> {
  for (const p of port ? [port, ...PORTS] : PORTS) {
    try {
      const r = await fetch(`http://127.0.0.1:${p}/v1/status`, { signal: AbortSignal.timeout(1500) });
      if (r.ok && (await r.json()).app === "Leaflet") return (port = p);
    } catch {
      /* try the next one */
    }
  }
  port = null;
  throw new Offline("Leaflet is not running");
}

async function post(path: string, body: unknown, token?: string, timeout = 35_000): Promise<any> {
  const p = await findPort();
  let r: Response;
  try {
    r = await fetch(`http://127.0.0.1:${p}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new Offline("Leaflet did not answer");
  }
  const data = await r.json().catch(() => ({}));
  if (r.status === 401) throw new NotConnected(data.error);
  if (r.status >= 500) throw new Offline(data.error ?? "Leaflet did not answer");
  if (!r.ok) throw new Error(data.error ?? `Leaflet answered with error ${r.status}`);
  return data;
}

export async function call<T = any>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const { token } = await load();
  if (!token) throw new NotConnected("Not connected");
  return post("/v1/call", { method, params }, token);
}

export async function pair(name: string, code: string): Promise<void> {
  const { token } = await post("/v1/pair", { name, code }, undefined, 125_000);
  await store({ token });
}

/** Run a change now, or keep it until Leaflet is running again. */
let chain: Promise<unknown> = Promise.resolve();
export function change(method: string, params: Record<string, unknown>): Promise<{ queued: boolean; result?: any }> {
  const job = chain.then(async () => {
    await flush();
    try {
      return { queued: false, result: await call(method, params) };
    } catch (e) {
      if (!(e instanceof Offline)) throw e;
      // The page itself is left out: Leaflet downloads it when it catches up.
      const { html: _html, ...rest } = params;
      const { queue = [] } = await load();
      await store({ queue: [...queue, { method, params: rest }] });
      chrome.alarms.create("flush", { periodInMinutes: 1 });
      return { queued: true };
    }
  });
  chain = job.catch(() => {});
  return job;
}

export function flushQueue(): Promise<void> {
  const job = chain.then(flush);
  chain = job.catch(() => {});
  return job;
}

async function flush(): Promise<void> {
  let { queue = [] } = await load();
  while (queue.length) {
    try {
      await call(queue[0].method, queue[0].params);
    } catch (e) {
      if (e instanceof Offline || e instanceof NotConnected) return;
      // Leaflet refused this one (for example its bookmark is gone). Drop it.
    }
    queue = queue.slice(1);
    await store({ queue });
  }
  await chrome.alarms.clear("flush");
}
