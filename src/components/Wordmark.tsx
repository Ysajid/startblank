import { useEffect, useState } from "react";
import { fetchPublishedCount } from "../lib/documentsApi";
import { Logo } from "./Logo";

export function Wordmark() {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchPublishedCount().then((n) => {
      if (!cancelled) setCount(n);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="flex flex-col items-center gap-1 text-center">
      <span className="flex items-baseline gap-1.5 text-[var(--fg)]">
        <Logo className="h-[14px] w-auto shrink-0" />
        <span className="font-write-typewriter text-[15px]">startblank</span>
      </span>
      <span className="font-write-serif text-[12px] text-[var(--fg-muted)]">
        it takes a human to think
        {count !== null ? (
          <span className="font-write-mono text-[10px] uppercase tracking-wide"> · {count.toLocaleString()} published</span>
        ) : null}
      </span>
    </div>
  );
}
