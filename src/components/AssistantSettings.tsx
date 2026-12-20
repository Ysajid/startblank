import { useEffect, useState, type KeyboardEvent } from "react";
import {
  addPrompt,
  BUILT_IN_PROMPTS,
  deletePrompt,
  listKeys,
  listModels,
  listPrompts,
  providerById,
  PROVIDERS,
  removeKey,
  saveKey,
  updatePrompt,
  switchProvider,
  type ProviderId,
  type SavedKey,
  type SavedPrompt,
} from "../lib/assistant";

const inputClass =
  "w-full border border-[var(--rule)] bg-transparent px-3 py-2 text-[14px] text-[var(--fg)] focus:border-[var(--accent)] focus:outline-none";
const smallButton =
  "font-write-mono text-[11px] uppercase tracking-wide text-[var(--fg-muted)] hover:text-[var(--fg)] disabled:opacity-40";
const labelClass = "font-write-mono text-[11px] uppercase tracking-wide text-[var(--fg-muted)]";

function KeyForm({ saved, onSaved }: { saved: SavedKey[]; onSaved: () => Promise<void> }) {
  const [providerId, setProviderId] = useState<ProviderId>(saved[0]?.provider ?? "anthropic");
  const provider = providerById(providerId)!;
  const existing = saved.find((k) => k.provider === providerId);
  const [key, setKey] = useState("");
  const [model, setModel] = useState(existing?.model ?? "");
  const [baseUrl, setBaseUrl] = useState(existing?.baseUrl ?? "");
  const [models, setModels] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsModel = providerId !== "anthropic";
  const valid = key.trim() !== "" && (!needsModel || model.trim() !== "") && (providerId !== "custom" || baseUrl.trim() !== "");

  function pick(id: ProviderId) {
    const prior = saved.find((k) => k.provider === id);
    setProviderId(id);
    setModel(prior?.model ?? "");
    setBaseUrl(prior?.baseUrl ?? "");
    setModels([]);
    setError(null);
  }

  // Suggestions from the platform, once there's a key to ask with.
  function suggest() {
    if (!needsModel || (!key.trim() && !existing) || (providerId === "custom" && !baseUrl.trim())) return;
    const asked = providerId;
    listModels({ provider: providerId, key: key.trim() || undefined, baseUrl: baseUrl.trim() || undefined }).then(
      (ids) => setModels((m) => (asked === providerId ? ids : m)),
      () => {}
    );
  }

  useEffect(suggest, [providerId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await saveKey({
        provider: providerId,
        key,
        model: needsModel ? model : undefined,
        baseUrl: providerId === "custom" ? baseUrl : undefined,
      });
      setKey("");
      await onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the key.");
    } finally {
      setBusy(false);
    }
  }

  const onEnter = (e: KeyboardEvent) => e.key === "Enter" && valid && !busy && save();

  return (
    <div className="flex flex-col gap-2">
      <select
        value={providerId}
        aria-label="AI platform"
        onChange={(e) => pick(e.target.value as ProviderId)}
        className={`${inputClass} bg-[var(--surface)]`}
      >
        {PROVIDERS.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
            {saved.some((k) => k.provider === p.id) ? " (saved)" : ""}
          </option>
        ))}
      </select>
      {providerId === "custom" ? (
        <input
          value={baseUrl}
          placeholder="Base URL, e.g. https://api.groq.com/openai/v1"
          aria-label="Base URL"
          onChange={(e) => setBaseUrl(e.target.value)}
          onBlur={suggest}
          onKeyDown={onEnter}
          className={inputClass}
        />
      ) : null}
      <input
        type="password"
        value={key}
        autoComplete="off"
        placeholder={existing ? `Replace ${existing.hint} with a new key` : provider.keyPlaceholder}
        aria-label={`${provider.name} API key`}
        onChange={(e) => setKey(e.target.value)}
        onBlur={suggest}
        onKeyDown={onEnter}
        className={inputClass}
      />
      {needsModel ? (
        <>
          <input
            value={model}
            list="assistant-models"
            maxLength={200}
            spellCheck={false}
            placeholder={`Model, e.g. ${provider.modelExample}`}
            aria-label="Model"
            onChange={(e) => setModel(e.target.value)}
            onKeyDown={onEnter}
            className={inputClass}
          />
          <datalist id="assistant-models">
            {models.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </>
      ) : null}
      <div className="flex items-center gap-4">
        <button type="button" className={smallButton} disabled={busy || !valid} onClick={save}>
          {busy ? "Checking…" : existing ? "Save and use" : "+ Add and use"}
        </button>
      </div>
      <p className="text-[12px] leading-relaxed text-[var(--fg-muted)]">
        {provider.note ? `${provider.note} ` : ""}
        {provider.keyUrl ? `Get a key at ${provider.keyUrl.replace(/^https:\/\//, "")}. ` : ""}
        It's checked with {provider.id === "custom" ? "the endpoint" : provider.name}, stored encrypted, and never shown
        again; usage is billed to your account there. Your notes are sent to it only when you ask Mirror something.
      </p>
      {error ? <p className="text-[13px] text-[var(--accent)]">{error}</p> : null}
    </div>
  );
}

function ApiKeys() {
  const [keys, setKeys] = useState<SavedKey[] | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = () => listKeys().then(setKeys);

  useEffect(() => {
    reload().catch((e) => {
      setKeys([]);
      setError(e.message);
    });
  }, []);

  async function act(fn: () => Promise<void>, failure: string) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : failure);
    } finally {
      setBusy(false);
    }
  }

  function remove(k: SavedKey) {
    const name = providerById(k.provider)!.name;
    const last = keys?.length === 1;
    if (!window.confirm(`Remove your ${name} key?${last ? " Mirror stops working until you add one again." : ""}`)) return;
    act(() => removeKey(k.provider), "Couldn't remove the key.");
  }

  return (
    <div className="flex flex-col gap-3">
      <span className={labelClass}>AI platform</span>
      {keys && keys.length > 0 ? (
        <ul className="flex flex-col divide-y divide-[var(--rule)] border-y border-[var(--rule)]">
          {keys.map((k) => (
            <li key={k.provider} className="flex items-center justify-between gap-4 py-3">
              <div className="min-w-0">
                <div className="truncate text-[14px] text-[var(--fg)]">
                  {providerById(k.provider)!.name}
                  {k.active ? <span className="ml-2 font-write-mono text-[11px] uppercase text-[var(--accent)]">In use</span> : null}
                </div>
                <div className="truncate font-write-mono text-[12px] text-[var(--fg-muted)]">
                  {[k.model, k.baseUrl, k.hint].filter(Boolean).join(" · ")}
                </div>
              </div>
              <div className="flex shrink-0 gap-3">
                {k.active ? null : (
                  <button
                    type="button"
                    className={smallButton}
                    disabled={busy}
                    onClick={() => act(() => switchProvider(k.provider), "Couldn't switch.")}
                  >
                    Use
                  </button>
                )}
                <button type="button" className={smallButton} disabled={busy} onClick={() => remove(k)}>
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {keys === undefined ? null : <KeyForm key={keys.length} saved={keys} onSaved={reload} />}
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
        Built in: {BUILT_IN_PROMPTS.map((p) => p.name).join(" · ")}. Add your own below. They appear as buttons in
        Mirror.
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
      <ApiKeys />
      <Prompts />
    </div>
  );
}
