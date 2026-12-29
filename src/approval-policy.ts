import type { CapabilityManifest } from "@plaios/core/domain";

/** Resolve the policy on the host's immutable descriptor and detached tool input.
 * Older gates still see the resulting boolean. Other gate rules always apply.
 */
export function approvalManifest(manifest: CapabilityManifest, input: unknown): CapabilityManifest {
  const execution = manifest.execution;
  if (!execution || execution.requiresApproval || execution.approvalUnless === undefined) return manifest;

  const rule = execution.approvalUnless;
  const valid = rule && (rule.field === "action" || rule.field === "operation") &&
    Array.isArray(rule.values) && rule.values.every((name) => typeof name === "string" && name.trim() !== "");
  const value = valid && input && typeof input === "object" && !Array.isArray(input)
    ? Object.getOwnPropertyDescriptor(input, rule.field)?.value : undefined;
  const requiresApproval = typeof value !== "string" || !rule.values.includes(value);

  return Object.freeze({ ...manifest, execution: Object.freeze({ ...execution, requiresApproval }) });
}
