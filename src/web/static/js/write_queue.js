/* ---------- Write queue ----------
   At most `limit` writes (POST, PUT, PATCH, DELETE) are in flight at once; the others wait in
   arrival order. Reads never wait here. api() sends every write through `writeQueue`.
   The limit is read on each start, so CONFIG.MAX_PARALLEL_WRITES from /api/config applies even
   though the queue is made before the config arrives. */

/* getLimit: () => number. onWaitingChange(waiting, running) runs whenever either count changes. */
export function createWriteQueue(getLimit, onWaitingChange) {
  const waiting = [];
  let running = 0;
  const notify = () => { if (onWaitingChange) onWaitingChange(waiting.length, running); };
  const limit = () => Math.max(1, Math.floor(Number(getLimit()) || 1));

  function startNext() {
    while (running < limit() && waiting.length) {
      const job = waiting.shift();
      running++;
      let result;
      try { result = Promise.resolve(job.task()); } catch (err) { result = Promise.reject(err); }
      result.then(job.resolve, job.reject).finally(() => { running--; startNext(); notify(); });
    }
    notify();
  }

  /* task: () => Promise. Resolves or rejects like the task once it has run. */
  function run(task) {
    return new Promise((resolve, reject) => {
      waiting.push({ task, resolve, reject });
      startNext();
    });
  }

  return { run, counts: () => ({ waiting: waiting.length, running }) };
}

export const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
export const isWrite = method => WRITE_METHODS.has(String(method || 'GET').toUpperCase());
