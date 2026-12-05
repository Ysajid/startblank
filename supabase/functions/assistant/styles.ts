// Writing styles everyone has, besides the ones they add on their Profile
// page. Shared by the app (the panel's Style list) and the assistant (which
// looks a chosen style up by name). A style of the writer's own with the
// same name takes its place.
//
// No imports, so both the app and the Edge Function can load it.

export interface DefaultStyle {
  name: string;
  description: string;
}

export const DEFAULT_STYLES: DefaultStyle[] = [
  {
    name: "Storyteller",
    description:
      "Narrative and vivid. Open in a scene, not a summary; show through concrete detail, action and dialogue rather than telling. Keep a clear point of view and a sense of what's at stake, vary sentence length for rhythm, and let the ending land rather than explain itself.",
  },
  {
    name: "Document writer",
    description:
      "Clear, structured and complete, for readers who will act on it or come back to it. State the purpose up front, use headings and lists where they help, define terms once and keep them consistent. Neutral tone, precise wording, no filler; each section answers one question.",
  },
  {
    name: "Note taker",
    description:
      "Brief and scannable, written for future me. Bullets and fragments are fine; capture key points, decisions, open questions and next steps. Keep names, numbers and sources; drop the connective prose. Group related points under short headings.",
  },
  {
    name: "Reporter",
    description:
      "Factual and direct, most important first (inverted pyramid). Answer who, what, when, where, why and how early; attribute claims to their sources; keep opinion out. Short paragraphs, active voice, plain words, and specific facts over adjectives.",
  },
  {
    name: "Essayist",
    description:
      "Reflective and argued, in the first person. Build one central idea through reasoning and examples, acknowledge the strongest objection, and move from point to point with clear transitions. Personal but not rambling; every paragraph earns its place.",
  },
  {
    name: "Letter writer",
    description:
      "Warm and personal, addressed to one reader. Conversational but considered: say why you're writing early, speak to their situation, and close with what you hope for or ask of them. Natural phrasing, no formality for its own sake.",
  },
];
