"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { PAGE_SIZE } from "./Pager";

/** One page of a `{ data, total }` list. A changed search or filter starts again at the first page. */
export function usePage<T>(path: string, filters: Record<string, string>) {
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString();
  const [at, setAt] = useState({ query, offset: 0 });
  const offset = at.query === query ? at.offset : 0;
  const [page, setPage] = useState<{ data: T[]; total: number }>();
  const [error, setError] = useState("");

  // Answers can arrive out of order; only the newest request may change the list.
  const latest = useRef(0);
  const load = useCallback(async () => {
    const request = ++latest.current;
    try {
      const next = await api<{ data: T[]; total: number }>(`${path}?${query}&limit=${PAGE_SIZE}&offset=${offset}`);
      if (request !== latest.current) return;
      setPage(next);
      setError("");
    } catch (e) {
      if (request === latest.current) setError((e as Error).message);
    }
  }, [path, query, offset]);
  const current = useRef(load);
  useEffect(() => {
    current.current = load;
    void load();
  }, [load]);
  // Reloads what is shown now, even when called from an action that began under another search.
  const reload = useCallback(() => current.current(), []);

  return { rows: page?.data, total: page?.total ?? 0, offset, setOffset: (next: number) => setAt({ query, offset: next }), error, reload };
}
