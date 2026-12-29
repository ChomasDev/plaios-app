import { useEffect, useRef, useState } from "react";

import { attachmentIssue } from "../../../../src/attachment-limits.js";
import { uploadFile } from "../../shared/api.js";
import { IMAGE_TYPES, type PendingFile } from "./attachments.js";

/** The files of the next message. They upload as soon as they are picked, pasted or dropped anywhere on the page. */
export function useAttachments() {
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [limit, setLimit] = useState<string>();
  const [dragging, setDragging] = useState(false);

  const add = (list: FileList | File[]) => {
    const selected = Array.from(list);
    const issue = attachmentIssue([...files, ...selected]);
    setLimit(issue);
    if (issue) return;

    for (const file of selected) {
      const key = `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`;
      const preview = IMAGE_TYPES.has(file.type) ? URL.createObjectURL(file) : undefined;
      const patch = (fields: Partial<PendingFile>) => setFiles((current) => current.map((item) => item.key === key ? { ...item, ...fields } : item));
      setFiles((current) => [...current, { key, name: file.name, size: file.size, type: file.type, preview }]);
      uploadFile(file)
        .then((attachment) => patch({ attachment }))
        .catch((error: unknown) => patch({ error: error instanceof Error ? error.message : String(error) }));
    }
  };

  const remove = (key: string) => {
    setLimit(undefined);
    setFiles((current) => {
      const gone = current.find((file) => file.key === key);
      if (gone?.preview) URL.revokeObjectURL(gone.preview);

      return current.filter((file) => file.key !== key);
    });
  };

  const clear = () => {
    for (const { preview } of files) if (preview) URL.revokeObjectURL(preview);
    setFiles([]);
    setLimit(undefined);
  };

  const latest = useRef(add);
  latest.current = add;
  useEffect(() => {
    let depth = 0;
    const on = (type: "dragenter" | "dragover" | "dragleave" | "drop", handle: (event: DragEvent) => void) => {
      const listener = (event: DragEvent) => {
        if (event.dataTransfer?.types.includes("Files")) handle(event);
      };
      window.addEventListener(type, listener);

      return () => window.removeEventListener(type, listener);
    };
    const stops = [
      on("dragenter", (event) => { event.preventDefault(); depth += 1; setDragging(true); }),
      on("dragover", (event) => event.preventDefault()),
      on("dragleave", () => { depth = Math.max(0, depth - 1); if (!depth) setDragging(false); }),
      on("drop", (event) => {
        event.preventDefault();
        depth = 0;
        setDragging(false);
        if (event.dataTransfer?.files.length) latest.current(event.dataTransfer.files);
      }),
    ];

    return () => stops.forEach((stop) => stop());
  }, []);

  return {
    files,
    dragging,
    add,
    remove,
    clear,
    issue: limit ?? (files.some(({ error }) => error) ? `Non sono riuscito a caricare ${files.find(({ error }) => error)!.name}. Toglilo e riprova.` : undefined),
    isUploading: files.some(({ attachment, error }) => !attachment && !error),
    ready: files.flatMap(({ attachment }) => attachment ? [attachment] : []),
  };
}
