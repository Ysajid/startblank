import { useEffect, useState } from "react";
import { AGENT_NAME, createAgentToken, listAgentTokens, mcpUrl, revokeAgentToken, type AgentToken } from "../lib/agentTokens";

const inputClass =
  "w-full border border-[var(--rule)] bg-transparent px-3 py-2 text-[14px] text-[var(--fg)] focus:border-[var(--accent)] focus:outline-none";
const smallButton =
  "font-write-mono text-[11px] uppercase tracking-wide text-[var(--fg-muted)] hover:text-[var(--fg)] disabled:opacity-40";
const labelClass = "font-write-mono text-[11px] uppercase tracking-wide text-[var(--fg-muted)]";

function when(iso: string | null) {
  return iso ? new Date(iso).toLocaleString() : "never";
}

function Copyable({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-1">
      <span className={labelClass}>{label}</span>
      <div className="flex items-center gap-3">
        <code className="min-w-0 flex-1 break-all border border-[var(--rule)] px-3 py-2 font-write-mono text-[12px] text-[var(--fg)]">
          {value}
        </code>
        <button
          type="button"
          className={smallButton}
          onClick={() =>
            navigator.clipboard.writeText(value).then(
              () => setCopied(true),
              () => setCopied(false)
            )
          }
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

// Tokens for agents (Claude, other AI tools) to reach this vault over MCP.
export function AgentAccess() {
  const [tokens, setTokens] = useState<AgentToken[] | null>(null);
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<{ name: string; token: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listAgentTokens().then(setTokens, (e) => setError(e.message));
  }, []);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const { token, row } = await createAgentToken(name);
      setTokens((t) => [row, ...(t ?? [])]);
      setFresh({ name: row.name, token });
      setName("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't make the token.");
    } finally {
      setBusy(false);
    }
  }

  async function revoke(token: AgentToken) {
    if (!window.confirm(`Revoke “${token.name}”? Anything using it loses access to your vault.`)) return;
    setError(null);
    try {
      await revokeAgentToken(token.id);
      setTokens((t) => t?.filter((x) => x.id !== token.id) ?? null);
      if (fresh?.name === token.name) setFresh(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't revoke the token.");
    }
  }

  return (
    <>
      <Copyable label="MCP server URL" value={mcpUrl()} />

      {fresh ? (
        <div className="flex flex-col gap-3 border border-[var(--accent)] p-4">
          <p className="text-[13px] leading-relaxed text-[var(--fg)]">
            Token for “{fresh.name}”. Copy it now — it won't be shown again. Give it to your agent as a bearer token
            (header <code className="font-write-mono">Authorization: Bearer …</code>).
          </p>
          <Copyable label="Token" value={fresh.token} />
          <button type="button" className={`${smallButton} self-start`} onClick={() => setFresh(null)}>
            Done
          </button>
        </div>
      ) : null}

      <div className="flex items-center gap-3">
        <input
          value={name}
          maxLength={40}
          placeholder="Agent name, e.g. Claude"
          aria-label="Agent name"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && AGENT_NAME.test(name.trim()) && !busy && create()}
          className={inputClass}
        />
        <button type="button" className={`${smallButton} shrink-0`} disabled={busy || !AGENT_NAME.test(name.trim())} onClick={create}>
          + Make token
        </button>
      </div>

      {error ? <p className="text-[13px] text-[var(--fg-muted)]">{error}</p> : null}

      {tokens === null ? null : tokens.length === 0 ? (
        <p className="text-[13px] text-[var(--fg-muted)]">No agents have access.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-[var(--rule)] border-y border-[var(--rule)]">
          {tokens.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-4 py-3">
              <div className="min-w-0">
                <div className="truncate text-[14px] text-[var(--fg)]">{t.name}</div>
                <div className="text-[12px] text-[var(--fg-muted)]">
                  Made {when(t.created_at)} · last used {when(t.last_used_at)}
                </div>
              </div>
              <button type="button" className={smallButton} onClick={() => revoke(t)}>
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
