import { motion } from "framer-motion";
import { Plus } from "lucide-react";

import { kindLabels } from "../../shared/health.js";
import { rise, stagger } from "../../shared/motion.js";
import { CORE_KINDS, TOGGLE_KINDS, type InterfaceKind, type RuntimeComponentDto, type RuntimeSlotDto } from "../../shared/types.js";
import { ComponentBlock } from "./component-block.js";
import { ReplaceSelect } from "./replace-select.js";
import { TILE, type StageSpec } from "./stages.js";

export function Stage({ stage, index, components, slots }: { stage: StageSpec; index: number; components: RuntimeComponentDto[]; slots: RuntimeSlotDto[] }) {
  const blocks = components.filter((item) => stage.kinds.includes(item.kind));
  const coreKinds = stage.kinds.filter((kind) => CORE_KINDS.includes(kind));
  const addable = stage.kinds.filter((kind) => TOGGLE_KINDS.includes(kind));
  const replacements = (kind: RuntimeSlotDto["kind"]) => (slots.find((slot) => slot.kind === kind)?.options ?? [])
    .filter((option) => !blocks.some((item) => item.kind === kind && item.packageName === option.packageName));

  return <motion.li {...rise(stagger(index))} className="relative pb-10 last:pb-0">
    <span aria-hidden="true" className="absolute top-1.5 -left-[1.4rem] size-3 rounded-full border-2 border-background bg-foreground sm:-left-[2.4rem]" />
    <div className="mb-4 flex flex-wrap items-baseline gap-x-3">
      <h2 className="text-base font-medium">{stage.title}</h2>
      <p className="text-sm text-muted-foreground">{stage.hint}</p>
    </div>
    <div className="flex flex-wrap gap-3">
      {blocks.map((item) => (
        <ComponentBlock
          key={item.instanceId}
          component={item}
          duplicate={blocks.some((other) => other !== item && other.id === item.id)}
        />
      ))}
      {coreKinds.map((kind) => <ReplaceSelect key={kind} kind={kind} options={replacements(kind)} />)}
      {addable.map((kind) => <AddTile key={kind} kind={kind} />)}
    </div>
  </motion.li>;
}

function AddTile({ kind }: { kind: InterfaceKind }) {
  return <a href={`#store/${encodeURIComponent(kind)}`} className={`${TILE} group gap-1`}>
    <span className="flex items-center gap-1.5">
      <Plus aria-hidden="true" className="size-3.5 transition-transform duration-200 group-hover:rotate-90" />
      Aggiungi {kindLabels[kind].toLowerCase()}
    </span>
  </a>;
}
