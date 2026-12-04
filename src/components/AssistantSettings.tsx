import { useEffect, useState } from "react";
import {
  addPrompt,
  BUILT_IN_PROMPTS,
  deletePrompt,
  getKeyHint,
  listPrompts,
  removeKey,
  saveKey,
  updatePrompt,
  type SavedPrompt,
} from "../lib/assistant";

const inputClass =
  "w-full border border-[var(--rule)] bg-transparent px-3 py-2 text-[14px] text-[var(--fg)] focus:border-[var(--accent)] focus:outline-none";
const smallButton =
  "font-write-mono text-[11px] uppercase tracking-wide text-[var(--fg-muted)] hover:text-[var(--fg)] disabled:opacity-40";
const labelClass = "font-write-mono text-[11px] uppercase tracking-wide text-[var(--fg-muted)]";

function ApiKey() {
  const [hint, setHint] = useState<string | null | undefined>(undefined);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getKeyHint().then(setHint, (e) => {
      setHint(null);
      setError(e.message);
    });
  }, []);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      setHint(await saveKey(draft));
      setDraft("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the key.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm("Remove your API key? The assistant stops working until you add one again.")) return;
    setBusy(true);
    setError(null);
    try {
      await removeKey();
      setHint(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't remove the key.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <span className={labelClass}>Anthropic API key</span>
      {hint ? (
        <div className="flex items-center justify-between gap-4">
          <code className="font-write-mono text-[13px] text-[var(--fg)]">sk-ant-{hint}</code>
          <button type="button" className={smallButton} disabled={busy} onClick={remove}>
            Remove
          </button>
        </div>
      ) : null}
      {hint === undefined ? null : (
        <div className="flex items-center gap-3">
          <input
            type="password"
            value={draft}
            autoComplete="off"
            placeholder={hint ? "Replace with a new key" : "sk-ant-…"}
            aria-label="Anthropic API key"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && draft.trim() && !busy && save()}
            className={inputClass}
          />
          <button type="button" className={`${smallButton} shrink-0`} disabled={busy || !draft.trim()} onClick={save}>
            {busy ? "Checking…" : "Save"}
          </button>
        </div>
      )}
      <p className="text-[12px] leading-relaxed text-[var(--fg-muted)]">
        Get one at console.anthropic.com. It's checked with Anthropic, stored encrypted, and never shown again; usage is
        billed to your Anthropic account. Your notes are sent to Anthropic only when you ask the assistant something.
      </p>
      {error ? <p className="text-[13px] text-[var(--accent)]">{error}</p> : null}
    </div>
  );
}

function PromptEditor({
  initial,
  onSave,
  onCancel,
}: {
  initial: { name: string; prompt: string };
  onSave: (name: string, prompt: string) => Promise<void>;
  onCancel?: () => void;
}) {
  const [name, setName] = useState(initial.name);
  const [prompt, setPrompt] = useState(initial.prompt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = name.trim() !== "" && prompt.trim() !== "";

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await onSave(name, prompt);
      if (!onCancel) {
        setName("");
        setPrompt("");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the prompt.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <input
        value={name}
        maxLength={60}
        placeholder="Name, e.g. Devil's advocate"
        aria-label="Prompt name"
        onChange={(e) => setName(e.target.value)}
        className={inputClass}
      />
      <textarea
        value={prompt}
        maxLength={4000}
        rows={3}
        placeholder="What to ask, e.g. Argue against my main point, then ask me how I'd answer."
        aria-label="Prompt"
        onChange={(e) => setPrompt(e.target.value)}
        className={`${inputClass} resize-y`}
      />
      <div className="flex items-center gap-4">
        <button type="button" className={smallButton} disabled={busy || !valid} onClick={save}>
          {onCancel ? "Save" : "+ Add prompt"}
        </button>
        {onCancel ? (
          <button type="button" className={smallButton} onClick={onCancel}>
            Cancel
          </button>
        ) : null}
      </div>
      {error ? <p className="text-[13px] text-[var(--accent)]">{error}</p> : null}
    </div>
  );
}

function Prompts() {
  const [prompts, setPrompts] = useState<SavedPrompt[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listPrompts().then(setPrompts, (e) => setError(e.message));
  }, []);

  async function remove(p: SavedPrompt) {
    if (!window.confirm(`Delete the prompt “${p.name}”?`)) return;
    try {
      await deletePrompt(p.id);
      setPrompts((all) => all?.filter((x) => x.id !== p.id) ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't delete the prompt.");
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <span className={labelClass}>Prompts</span>
      <p className="text-[12px] leading-relaxed text-[var(--fg-muted)]">
        Built in: {BUILT_IN_PROMPTS.map((p) => p.name).join(" · ")}. Add your own below. They appear as buttons in the
        assistant.
      </p>
      {prompts && prompts.length > 0 ? (
        <ul className="flex flex-col divide-y divide-[var(--rule)] border-y border-[var(--rule)]">
          {prompts.map((p) => (
            <li key={p.id} className="py-3">
              {editing === p.id ? (
                <PromptEditor
                  initial={p}
                  onCancel={() => setEditing(null)}
                  onSave={async (name, prompt) => {
                    await updatePrompt(p.id, name, prompt);
                    setPrompts((all) => all?.map((x) => (x.id === p.id ? { ...x, name: name.trim(), prompt: prompt.trim() } : x)) ?? null);
                    setEditing(null);
                  }}
                />
              ) : (
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-[14px] text-[var(--fg)]">{p.name}</div>
                    <div className="line-clamp-2 text-[12px] text-[var(--fg-muted)]">{p.prompt}</div>
                  </div>
                  <div className="flex shrink-0 gap-3">
                    <button type="button" className={smallButton} onClick={() => setEditing(p.id)}>
                      Edit
                    </button>
                    <button type="button" className={smallButton} onClick={() => remove(p)}>
                      Delete
                    </button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      <PromptEditor
        initial={{ name: "", prompt: "" }}
        onSave={async (name, prompt) => {
          const p = await addPrompt(name, prompt);
          setPrompts((all) => [...(all ?? []), p]);
        }}
      />
      {error ? <p className="text-[13px] text-[var(--accent)]">{error}</p> : null}
    </div>
  );
}

export function AssistantSettings() {
  return (
    <div className="flex flex-col gap-8">
      <ApiKey />
      <Prompts />
    </div>
  );
}
