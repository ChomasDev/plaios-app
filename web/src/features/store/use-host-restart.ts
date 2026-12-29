import { useMutation } from "@tanstack/react-query";

import { postJson, reloadWhenBack } from "../../shared/api.js";

/** A request after which PLAIOS starts again. It stays pending until the new process answers and the page reloads. */
export function useHostRestart<Body>(url: string) {
  return useMutation({
    mutationFn: async (body: Body) => {
      await postJson(url, body);
      await reloadWhenBack();
    },
  });
}
