import type { UIComponentSpec } from "@plaios/core/domain";
import { z } from "zod";

const name = z.string().regex(/^[A-Za-z_]\w{0,99}$/);
const declaration = z.object({
  name,
  description: z.string().max(2048),
  props: z.array(z.object({
    name,
    type: z.enum(["string", "string[]", "number", "boolean"]),
    optional: z.boolean().optional(),
    description: z.string().max(1024).optional(),
  })).max(32),
});

/** Only public data is needed to describe a chat renderer to the model and browser. */
export function chatComponents(instance: unknown): UIComponentSpec[] | undefined {
  const component = instance as { uiComponents?(): readonly UIComponentSpec[] } | undefined;

  try {
    const declarations = component?.uiComponents?.();
    if (!Array.isArray(declarations) || !declarations.length) return;

    return declarations.slice(0, 64).flatMap((spec) => {
      const result = declaration.safeParse(spec);
      if (!result.success) return [];

      const names = result.data.props.map((prop) => prop.name);
      if (new Set(names).size !== names.length || names.includes("__proto__")) return [];

      return [result.data];
    });
  } catch {
    // An optional renderer cannot block a conversation or the rest of the runtime.
    return;
  }
}
