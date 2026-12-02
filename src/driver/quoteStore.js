// Deterministic key: a quote is only re-requested when one of these inputs changes.
export function quoteKey(parts) {
  return JSON.stringify(Object.keys(parts).sort().map((name) => [name, parts[name] ?? null]));
}

export const bucketMiles = (miles) => (Number.isFinite(miles) ? Math.round(miles * 10) / 10 : null);

export function createQuoteStore({ ttl = 600000, refreshAfter = 120000, limit = 50, now = Date.now } = {}) {
  const done = new Map();
  const pending = new Map();
  return {
    peek(key) {
      const hit = done.get(key);
      return hit && now() - hit.at < ttl ? { value: hit.value, stale: now() - hit.at >= refreshAfter } : null;
    },
    // One request per key: concurrent callers share the same promise.
    load(key, request) {
      if (pending.has(key)) return pending.get(key);
      const promise = Promise.resolve().then(request).then((value) => {
        done.set(key, { at: now(), value });
        if (done.size > limit) done.delete(done.keys().next().value);
        return value;
      }).finally(() => pending.delete(key));
      pending.set(key, promise);
      return promise;
    },
  };
}
