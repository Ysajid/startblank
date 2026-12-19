import { useEffect, useRef, useState } from "react";
import type { FontName, ThemeName } from "../types";
import { FontSwitch } from "./FontSwitch";
import { ThemeSwitch } from "./ThemeSwitch";

// Font and theme, tucked behind one header button: chosen once in a while,
// so they needn't sit on the page all the time.
export function DisplayMenu({
  font,
  onFont,
  theme,
  onTheme,
  buttonClassName,
}: {
  font: FontName;
  onFont: (font: FontName) => void;
  theme: ThemeName;
  onTheme: (theme: ThemeName) => void;
  buttonClassName: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="true"
        className={buttonClassName}
      >
        Display ▾
      </button>
      {open ? (
        <div className="absolute right-0 top-full z-30 mt-2 flex w-max flex-col gap-4 rounded-sm border border-[var(--rule)] bg-[var(--surface)] p-4 shadow-md">
          <div className="flex flex-col gap-2">
            <span className="font-write-mono text-[10px] uppercase tracking-wide text-[var(--fg-muted)]">Font</span>
            <FontSwitch value={font} onChange={onFont} />
          </div>
          <div className="flex flex-col gap-2">
            <span className="font-write-mono text-[10px] uppercase tracking-wide text-[var(--fg-muted)]">Theme</span>
            <ThemeSwitch value={theme} onChange={onTheme} />
          </div>
        </div>
      ) : null}
    </div>
  );
}
