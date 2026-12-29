import { defineComponent } from "@openuidev/react-lang";
import { openuiLibrary } from "@openuidev/react-ui/genui-lib";
import { createElement, useMemo } from "react";
import { z } from "zod";

import type { OpenUIPropSpec, RuntimeComponentDto } from "../../../shared/types.js";
import { PluginComponent } from "./plugin-component.js";

export type Library = typeof openuiLibrary;
type PluginDefinitions = NonNullable<NonNullable<Parameters<NonNullable<Library["extend"]>>[0]["components"]>["add"]>;

/** Declaring a renderer does not import its module or read its data. */
export function useOpenUILibrary(components: RuntimeComponentDto[]): Library {
  return useMemo(() => extend(firstByName(components.flatMap(pluginComponents))), [components]);
}

function pluginComponents(component: RuntimeComponentDto) {
  if (!component.web || !component.enabled) return [];

  return (component.chatComponents ?? []).map((spec) => defineComponent({
    name: spec.name,
    description: spec.description,
    props: z.object(Object.fromEntries(spec.props.map((prop) => [prop.name, zodFor(prop)]))),
    component: ({ props }) => createElement(PluginComponent, { component, name: spec.name, args: props as Record<string, unknown> }),
  }));
}

/** Two instances of one package export the same components; extend() throws on duplicates, so the first one wins. */
function firstByName<T extends { name: string }>(definitions: T[]): T[] {
  return definitions.filter((definition, index) => definitions.findIndex((other) => other.name === definition.name) === index);
}

function zodFor(prop: OpenUIPropSpec) {
  const base = zodBase(prop.type);
  return prop.optional ? base.optional() : base;
}

function zodBase(type: OpenUIPropSpec["type"]) {
  if (type === "string[]") return z.array(z.string());
  if (type === "number") return z.number();
  if (type === "boolean") return z.boolean();
  return z.string();
}

// No slot hints: Stack and Card accept any component as children, and naming them makes extend() throw.
function extend(add: PluginDefinitions): Library {
  if (!add.length) return openuiLibrary;
  try {
    return openuiLibrary.extend!({ components: { add } }) as Library;
  } catch (error) {
    console.error("[openui] plugin components not added", error);
    return openuiLibrary;
  }
}
