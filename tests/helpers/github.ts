/** A scripted GitHub for the sync job's tests. */
import type { Net } from '../../src/sync/github.ts';

export const NOW = new Date('2026-11-28T05:17:00Z');

export interface Call {
  url: URL;
  method: string;
  headers: Headers;
  body: string;
}

export function fakeNet(respond: (call: Call, index: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const waits: number[] = [];
  const net: Net = {
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const call = { url: new URL(request.url), method: request.method, headers: request.headers, body: await request.text() };
      calls.push(call);
      return respond(call, calls.length - 1);
    },
    sleep: async (ms) => {
      waits.push(ms);
    },
    now: () => NOW,
  };
  return { net, calls, waits };
}

export const failure = (status: number, message: string, headers: Record<string, string> = {}) =>
  Response.json({ message }, { status, headers });

export const withNext = (body: unknown, next?: string) =>
  Response.json(body, { headers: next ? { link: `<${next}>; rel="next", <https://api.github.com/last>; rel="last"` } : {} });
