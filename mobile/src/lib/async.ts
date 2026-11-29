/** Rejects with Error('timeout') if the promise hasn't settled in time. */
export function withTimeout<T>(promise: PromiseLike<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    Promise.resolve(promise).then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/** Development-only log line in the Expo terminal, e.g. "[auth] session present". Never logs tokens. */
export function devLog(area: string, message: string, detail?: unknown) {
  if (!__DEV__) return;
  if (detail === undefined) console.log(`[${area}] ${message}`);
  else console.log(`[${area}] ${message}`, detail instanceof Error ? detail.message : detail);
}
