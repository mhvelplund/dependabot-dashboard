/** An error whose message was written to be shown in public workflow logs: it holds no names, content or secrets. */
export class SafeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SafeError';
  }
}
