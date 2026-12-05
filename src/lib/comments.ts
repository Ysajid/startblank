// Mirror's suggestions and questions about a passage, shown as comments in
// the note's margin beside it. Kept per note for the session, like the
// chats they came from; nothing is written into the note.

export interface MirrorComment {
  id: string;
  kind: "suggestion" | "question";
  // The passage, as Mirror quoted it; "" for the whole note.
  quote: string;
  text: string;
  reason?: string;
}

let next = 0;
export const commentId = () => `c${Date.now().toString(36)}${(next++).toString(36)}`;

// A short form of a passage or comment, for one-line references.
export function shorten(text: string, max = 80): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}
