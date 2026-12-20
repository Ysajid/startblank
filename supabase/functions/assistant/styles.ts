// Writing styles everyone has, besides the ones they add on their Profile
// page. Shared by the app (the panel's Style list) and the assistant (which
// looks a chosen style up by name). A style of the writer's own with the
// same name takes its place.
//
// No imports, so both the app and the Edge Function can load it.

export interface RolePrompt {
  name: string;
  prompt: string;
}

export interface DefaultStyle {
  name: string;
  description: string;
  // One-click prompts for writing in this role, shown in the panel when
  // the note's style is this one (or a style of the writer's own by the
  // same name). Like the other prompts, they ask and point; they never
  // write the piece.
  prompts: RolePrompt[];
}

export const DEFAULT_STYLES: DefaultStyle[] = [
  {
    name: "Storyteller",
    description:
      "Narrative and vivid. Open in a scene, not a summary; show through concrete detail, action and dialogue rather than telling. Keep a clear point of view and a sense of what's at stake, vary sentence length for rhythm, and let the ending land rather than explain itself.",
    prompts: [
      {
        name: "Character consistency",
        prompt:
          "Check my characters for consistency: names, ages and looks, how each one talks, what each knows, wants and fears, and what they've done so far. If this story continues in other notes, search them too. Leave a margin question at each place where a character contradicts what was established earlier, naming the earlier detail. Don't fix anything for me.",
      },
      {
        name: "Story arc",
        prompt:
          "Map where this story is on its arc: setup, the moment that sets it going, rising stakes, the turn, and the resolution. Tell me briefly which of these are there, which are thin and which are missing, then ask me two or three questions about where it's heading. Don't write any of it.",
      },
      {
        name: "Show, don't tell",
        prompt:
          "Find passages that summarise events or name feelings instead of showing them through action, detail or dialogue. Point at each with a suggestion that describes what could be shown instead; don't write the scene for me.",
      },
      {
        name: "Pacing",
        prompt:
          "Where does the story drag or rush? Point at passages that linger longer than they earn and at moments skipped over that deserved a scene, and say why for each.",
      },
      {
        name: "Stakes & point of view",
        prompt:
          "Is it clear whose story this is and what they stand to lose? Ask me questions at the places where the point of view slips or the stakes go vague.",
      },
    ],
  },
  {
    name: "Document writer",
    description:
      "Clear, structured and complete, for readers who will act on it or come back to it. State the purpose up front, use headings and lists where they help, define terms once and keep them consistent. Neutral tone, precise wording, no filler; each section answers one question.",
    prompts: [
      {
        name: "Purpose up front",
        prompt:
          "Can a reader tell from the first few lines what this document is for, who it's for and what they should do with it? Say what's missing, and ask me the questions that would fill it in.",
      },
      {
        name: "Consistent terms",
        prompt:
          "Find terms that mean the same thing but are worded differently, terms used before they're defined, and terms defined twice. Point at each.",
      },
      {
        name: "Gaps for the reader",
        prompt:
          "Read this as someone who has to act on it. Ask me about missing steps, owners, dates, limits and edge cases, pointing at where each question arises.",
      },
      {
        name: "Structure",
        prompt:
          "Does each section answer one question, in an order a reader would expect? Point at sections that mix topics or sit in the wrong place, and say where they'd fit.",
      },
    ],
  },
  {
    name: "Note taker",
    description:
      "Brief and scannable, written for future me. Bullets and fragments are fine; capture key points, decisions, open questions and next steps. Keep names, numbers and sources; drop the connective prose. Group related points under short headings.",
    prompts: [
      {
        name: "Decisions & next steps",
        prompt:
          "List the decisions, open questions and next steps in this note, each with a margin comment on where it is. Ask me about any next step with no owner or date. Don't rewrite the note.",
      },
      {
        name: "Future me",
        prompt:
          "Read this as me six months from now. Point at names, acronyms, numbers and references that would no longer make sense without context, and ask what's missing.",
      },
    ],
  },
  {
    name: "Reporter",
    description:
      "Factual and direct, most important first (inverted pyramid). Answer who, what, when, where, why and how early; attribute claims to their sources; keep opinion out. Short paragraphs, active voice, plain words, and specific facts over adjectives.",
    prompts: [
      {
        name: "Sources & attribution",
        prompt:
          "Find every fact, figure and quote that isn't attributed to a source. Point at each and ask: who says so, and how do they know? Flag anonymous or single-source claims, and don't supply sources yourself.",
      },
      {
        name: "Five Ws",
        prompt:
          "Check the opening against who, what, when, where, why and how. Tell me which are missing and which come later than they should.",
      },
      {
        name: "Lead",
        prompt:
          "Is the most important and newest fact in the first sentence? If not, point at where it actually is and ask me what the story is in one line.",
      },
      {
        name: "Neutral tone",
        prompt:
          "Point at words and phrases that carry opinion or loaded language, and say for each why it reads as taking a side.",
      },
    ],
  },
  {
    name: "Essayist",
    description:
      "Reflective and argued, in the first person. Build one central idea through reasoning and examples, acknowledge the strongest objection, and move from point to point with clear transitions. Personal but not rambling; every paragraph earns its place.",
    prompts: [
      {
        name: "Back it with facts",
        prompt:
          "Find the claims in this essay that a sceptical reader would want backed: numbers, causes and effects, generalisations, anything stated as common knowledge. Leave a margin question at each one asking what supports it, and say what kind of evidence or source would convince (a study, data, a primary source, an expert). Don't invent sources, figures or quotes, and don't supply the facts yourself. Also point out any citations I've given that don't actually support the sentence they're attached to.",
      },
      {
        name: "Central claim",
        prompt:
          "In one sentence, what do you take my central claim to be? If you can't say, tell me why. Then point at the paragraphs that don't serve that claim.",
      },
      {
        name: "Strongest objection",
        prompt:
          "Make the strongest case against my argument, the way a thoughtful opponent would. Then ask me whether and where the essay answers it.",
      },
      {
        name: "Line of reasoning",
        prompt:
          "Follow my reasoning paragraph by paragraph. Point where a step is missing, where a conclusion comes before its grounds, or where a transition jumps, and ask what connects them.",
      },
      {
        name: "Make it concrete",
        prompt:
          "Where is the essay abstract enough that a reader would lose hold of it? Point at those passages and ask me what example or experience of my own would ground each one.",
      },
    ],
  },
  {
    name: "Letter writer",
    description:
      "Warm and personal, addressed to one reader. Conversational but considered: say why you're writing early, speak to their situation, and close with what you hope for or ask of them. Natural phrasing, no formality for its own sake.",
    prompts: [
      {
        name: "Why I'm writing",
        prompt:
          "Is it clear early on why I'm writing? Point at where the reason first comes through, and ask me what I most want this reader to take away.",
      },
      {
        name: "Their side",
        prompt:
          "Read it as the person it's addressed to. Where might they feel unheard, confused, pressured or talked down to? Point at those passages and say why.",
      },
      {
        name: "The ask",
        prompt:
          "Is what I hope for or ask of them clear, specific and easy to answer? Point at it, or say that it's missing.",
      },
    ],
  },
];

// A role's own prompts, by style name ("" or an unknown name: none).
export function rolePrompts(style: string): RolePrompt[] {
  return DEFAULT_STYLES.find((s) => s.name === style)?.prompts ?? [];
}
