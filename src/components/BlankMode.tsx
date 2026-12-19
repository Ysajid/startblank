import { useEffect, useRef, useState } from "react";
import { AMBIENT_SOUNDS, ambience, keyClick, warmUpKeys, type AmbientSound, type KeyKind } from "../lib/ambient";

const IDLE_MS = 2500;

const pill = "font-write-mono text-[11px] uppercase tracking-wide pb-0.5 border-b transition-colors";
const on = "border-[var(--accent)] text-[var(--accent)]";
const off = "border-transparent text-[var(--fg-muted)] hover:text-[var(--fg)]";

function keyKind(event: KeyboardEvent): KeyKind | null {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return null;
  if (event.key === "Enter") return "enter";
  if (event.key === " ") return "space";
  if (event.key === "Backspace" || event.key === "Delete") return "delete";
  if (event.key.length === 1) return "key";
  return null;
}

function inEditor(target: EventTarget | null) {
  return target instanceof Element && target.closest(".cm-content") !== null;
}

// Blank mode's only chrome: a small bar at the bottom for sound, which
// fades away while you type and comes back when the mouse moves. It also
// plays the chosen sound while it's mounted, and the key clicks.
export function BlankControls({
  sound,
  onSound,
  volume,
  onVolume,
  typingSound,
  onTypingSound,
  typingVolume,
  onTypingVolume,
  words,
  onExit,
}: {
  sound: AmbientSound;
  onSound: (sound: AmbientSound) => void;
  volume: number;
  onVolume: (volume: number) => void;
  typingSound: boolean;
  onTypingSound: (on: boolean) => void;
  typingVolume: number;
  onTypingVolume: (volume: number) => void;
  words: number;
  onExit: () => void;
}) {
  const [visible, setVisible] = useState(true);
  const [fullscreen, setFullscreen] = useState(() => document.fullscreenElement !== null);
  const barRef = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  const latest = useRef({ typingSound, typingVolume, onExit });
  latest.current = { typingSound, typingVolume, onExit };

  // Get the key sounds ready now (Blank mode opens from a click or key
  // press, which lets audio start), so the first key isn't late.
  useEffect(() => {
    if (typingSound) warmUpKeys();
  }, [typingSound]);

  // The sound plays only while Blank mode is open.
  useEffect(() => {
    ambience.play(sound, volume);
  }, [sound]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    ambience.setVolume(volume);
  }, [volume]);
  useEffect(() => () => ambience.stop(), []);

  useEffect(() => {
    const hideSoon = () => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        // Stay while the mouse is over the bar or a control has focus.
        const bar = barRef.current;
        if (bar && (bar.matches(":hover") || bar.contains(document.activeElement))) hideSoon();
        else setVisible(false);
      }, IDLE_MS);
    };
    const show = () => {
      setVisible(true);
      hideSoon();
    };
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        latest.current.onExit();
        return;
      }
      if (!inEditor(event.target)) return;
      window.clearTimeout(timer.current);
      setVisible(false);
      if (latest.current.typingSound) {
        const kind = keyKind(event);
        if (kind) keyClick(kind, latest.current.typingVolume);
      }
    }
    const onFullscreen = () => setFullscreen(document.fullscreenElement !== null);
    hideSoon();
    window.addEventListener("mousemove", show);
    window.addEventListener("touchstart", show);
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("fullscreenchange", onFullscreen);
    return () => {
      window.clearTimeout(timer.current);
      window.removeEventListener("mousemove", show);
      window.removeEventListener("touchstart", show);
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("fullscreenchange", onFullscreen);
    };
  }, []);

  // Leaving Blank mode leaves full screen too, if it was ours.
  useEffect(
    () => () => {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    },
    []
  );

  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  }

  return (
    <div
      ref={barRef}
      onFocus={() => setVisible(true)}
      className={`fixed inset-x-0 bottom-5 z-20 flex justify-center px-4 transition-opacity duration-500 ${
        visible ? "opacity-100" : "pointer-events-none opacity-0"
      }`}
    >
      <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 rounded-full border border-[var(--rule)] bg-[var(--surface)] px-5 py-2 shadow-sm">
        <div className="flex items-center gap-3" role="group" aria-label="Background sound">
          {AMBIENT_SOUNDS.map((s) => (
            <button
              key={s.value}
              type="button"
              title={s.title}
              aria-pressed={sound === s.value}
              onClick={() => onSound(s.value)}
              className={`${pill} ${sound === s.value ? on : off}`}
            >
              {s.label}
            </button>
          ))}
        </div>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={volume}
          disabled={sound === "off"}
          onChange={(e) => onVolume(Number(e.currentTarget.value))}
          aria-label="Sound volume"
          className="blank-volume w-20 disabled:opacity-40"
        />
        <div className="h-4 w-px bg-[var(--rule)]" />
        <button
          type="button"
          aria-pressed={typingSound}
          onClick={() => onTypingSound(!typingSound)}
          title="A soft click as you type"
          className={`${pill} ${typingSound ? on : off}`}
        >
          Keys
        </button>
        {typingSound ? (
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={typingVolume}
            onChange={(e) => onTypingVolume(Number(e.currentTarget.value))}
            onPointerUp={() => keyClick("key", typingVolume)}
            aria-label="Key sound volume"
            className="blank-volume w-16"
          />
        ) : null}
        <div className="h-4 w-px bg-[var(--rule)]" />
        <span className="font-write-mono text-[11px] tabular-nums text-[var(--fg-muted)]">
          {words} {words === 1 ? "word" : "words"}
        </span>
        {document.fullscreenEnabled ? (
          <button type="button" onClick={toggleFullscreen} className={`${pill} ${off}`}>
            {fullscreen ? "Window" : "Full screen"}
          </button>
        ) : null}
        <button type="button" onClick={onExit} title="Leave Blank mode (Esc)" className={`${pill} ${off}`}>
          Exit
        </button>
      </div>
    </div>
  );
}
