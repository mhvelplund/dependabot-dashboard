import type { Env } from './env.ts';
import { handle } from './router.ts';

export default {
  /** The deployed entry point. Local development uses src/dev.ts, which serves plain HTTP on localhost. */
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.protocol === 'http:') {
      url.protocol = 'https:';
      return new Response(null, { status: 308, headers: { location: url.toString() } });
    }
    return handle(request, env);
  },
};
