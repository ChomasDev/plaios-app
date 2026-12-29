export const maxAttachments = 10;
export const maxAttachmentBytes = 50 * 1024 * 1024;
export const maxSingleUpload = 25 * 1024 * 1024;

export function attachmentIssue(files: readonly { size: number }[]): string | undefined {
  if (files.length > maxAttachments) return "Puoi allegare fino a 10 file per messaggio.";
  if (files.some((file) => file.size > maxSingleUpload)) return "Ogni file può pesare fino a 25 MB.";
  if (files.reduce((sum, file) => sum + file.size, 0) > maxAttachmentBytes) {
    return "Gli allegati di un messaggio possono pesare fino a 50 MB in totale.";
  }
}
