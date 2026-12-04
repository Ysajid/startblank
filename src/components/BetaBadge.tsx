// Marks a feature that's still settling (the assistant), wherever it shows.
export function BetaBadge({ className = "" }: { className?: string }) {
  return (
    <span
      title="Beta: still being shaped, and may change"
      className={`inline-block rounded-sm border border-[var(--accent)] px-1 py-px align-middle font-write-mono text-[9px] uppercase leading-none tracking-wide text-[var(--accent)] ${className}`}
    >
      Beta
    </span>
  );
}
