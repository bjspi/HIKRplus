export function createRouteLimiter(limit: number) {
  const queue: Array<() => void> = [];
  let active = 0;
  return async function schedule<T>(work: () => Promise<T>): Promise<T> {
    if (active >= limit) await new Promise<void>((resume) => queue.push(resume));
    else active++;
    try {
      return await work();
    } finally {
      const resume = queue.shift();
      if (resume) resume();
      else active--;
    }
  };
}
