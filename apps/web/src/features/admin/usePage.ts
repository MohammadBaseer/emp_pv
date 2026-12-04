"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { PAGE_SIZE } from "./Pager";

/** One page of a `{ data, total }` list. A changed search or filter starts again at the first page. */
export function usePage<T>(path: string, filters: Record<string, string>) {
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString();
  const [at, setAt] = useState({ query, offset: 0 });
  const offset = at.query === query ? at.offset : 0;
  const [page, setPage] = useState<{ data: T[]; total: number }>();
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setPage(await api<{ data: T[]; total: number }>(`${path}?${query}&limit=${PAGE_SIZE}&offset=${offset}`));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, [path, query, offset]);
  useEffect(() => { void load(); }, [load]);

  return { rows: page?.data, total: page?.total ?? 0, offset, setOffset: (next: number) => setAt({ query, offset: next }), error, reload: load };
}
