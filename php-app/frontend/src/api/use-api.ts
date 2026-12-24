import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, onRefresh } from "./client";

export type ApiState<T> = { data: T | undefined; error: ApiError | null; loading: boolean; reload: () => void };

/**
 * Load JSON from a GET endpoint; reloads when `path` changes and after every
 * successful mutation (refresh bus). `null` path = do not load. ISO date
 * strings are revived to Date objects unless `revive: false`.
 */
export function useApi<T>(path: string | null, opts: { revive?: boolean } = {}): ApiState<T> {
  const revive = opts.revive ?? true;
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(path !== null);
  const [tick, setTick] = useState(0);
  const loadedPath = useRef<string | null>(null);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => onRefresh(reload), [reload]);

  useEffect(() => {
    if (path === null) return;
    const ctl = new AbortController();
    // Same path (refresh after an action): keep showing previous data, no
    // flicker. New path: drop the old page's data.
    if (loadedPath.current !== path) {
      setData(undefined);
      setError(null);
      setLoading(true);
    }
    api<T>("GET", path, undefined, { signal: ctl.signal, revive })
      .then((r) => {
        loadedPath.current = path;
        setData(r.data);
        setError(null);
      })
      .catch((e) => {
        if ((e as Error).name === "AbortError") return;
        setError(e instanceof ApiError ? e : new ApiError(0, { code: "ERROR", message: "Алдаа гарлаа." }));
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoading(false);
      });
    return () => ctl.abort();
  }, [path, tick, revive]);

  return { data, error, loading, reload };
}
