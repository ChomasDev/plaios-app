import { cn } from "@plaios/microfrontend";
import { motion } from "framer-motion";
import { useLayoutEffect, useRef, useState } from "react";

import { SPRING } from "../../shared/motion.js";
import { Markdown } from "./markdown.js";

/** What the owner asked. A long request is folded, so the answer below it stays in view. */
export function UserBubble({ text }: { text: string }) {
  const body = useRef<HTMLDivElement>(null);
  const [isLong, setLong] = useState(false);
  const [isOpen, setOpen] = useState(false);

  useLayoutEffect(() => {
    const element = body.current;
    if (element && !isOpen) setLong(element.scrollHeight > element.clientHeight + 1);
  }, [text, isOpen]);

  return <motion.div
    initial={{ opacity: 0, y: 12, scale: 0.98 }}
    animate={{ opacity: 1, y: 0, scale: 1 }}
    transition={SPRING}
    style={{ originX: 1, originY: 1 }}
    className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-foreground/[.06] px-4 py-2.5 text-[15px] leading-6"
  >
    <div ref={body} className={cn("[overflow-wrap:anywhere]", !isOpen && "max-h-48 overflow-hidden", isLong && !isOpen && "[mask-image:linear-gradient(to_bottom,black_60%,transparent)]")}>
      <Markdown text={text} />
    </div>
    {isLong ? <button type="button" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)} className="mt-1 text-sm font-[550] text-primary hover:underline hover:underline-offset-[3px]">
      {isOpen ? "Mostra meno" : "Mostra tutto"}
    </button> : null}
  </motion.div>;
}
