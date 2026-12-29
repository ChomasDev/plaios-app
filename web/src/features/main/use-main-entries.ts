import type { MainEntry } from "@plaios/core/domain";
import { useQuery } from "@tanstack/react-query";

import { requestJson } from "../../shared/api.js";

/** Voce only needs the titles and icons. Reuse Main's cache without polling every summary while speaking. */
export function useMainEntries(poll = true) {
  return useQuery({
    queryKey: ["main"],
    queryFn: ({ signal }) => requestJson<MainEntry[]>("/api/main", { signal }),
    refetchInterval: poll ? 15_000 : false,
    staleTime: 3_000,
    retry: 1,
  });
}
