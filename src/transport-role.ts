import type { DynamicManifestInterface as Role } from "./types.js";

export interface TransportRole {
  paired: boolean;
  capability?: "component" | "transport";
}

export function sameImplementation(left: Role, right: Role): boolean {
  const name = left.className ?? left.export;

  return Boolean(name && name !== "." && left.entry === right.entry && name === (right.className ?? right.export));
}

/**
 * Only one role owns the tool. A declared action remains authoritative even if
 * the operator disables it or removes its instance from the configuration.
 */
export function transportRole(role: Role, interfaces: readonly Role[]): TransportRole {
  if (!["input", "output", "action"].includes(role.kind)) {
    return { paired: false, capability: "component" };
  }

  const related = interfaces.filter((item) => sameImplementation(role, item));
  const input = related.some((item) => item.kind === "input");
  const output = related.some((item) => item.kind === "output" && item.required?.includes("input"));
  const action = related.some((item) => item.kind === "action");
  const wantsInput = role.required?.includes("input") === true;

  if (role.kind === "output" && wantsInput) return { paired: true };

  if (role.kind === "input") {
    if (action) return { paired: false };

    return { paired: false, capability: output ? "transport" : "component" };
  }

  // Legacy three-role adapters declared only the output's input dependency.
  const legacy = input && output && !role.required?.length && !role.optional?.length;
  if (role.kind === "action" && (wantsInput || legacy)) {
    return { paired: true, capability: "transport" };
  }

  return { paired: false, capability: "component" };
}
