import type { Env } from './env.ts';
import { handle } from './router.ts';

export default {
  fetch: (request: Request, env: Env): Promise<Response> => handle(request, env),
};
