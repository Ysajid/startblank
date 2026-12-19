import type { ReactNode } from "react";

// The open note's options, as a row of labelled buttons under its title.

const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = mac ? "⌘" : "Ctrl+";

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      {children}
    </svg>
  );
}

const icons = {
  write: (
    <Icon>
      <path d="M4 20h4L19 9l-4-4L4 16v4z" />
      <path d="M13.5 6.5l4 4" />
    </Icon>
  ),
  read: (
    <Icon>
      <path d="M3 5.5C5.5 4.5 9 4.5 12 6.5c3-2 6.5-2 9-1V19c-2.5-1-6-1-9 1-3-2-6.5-2-9-1V5.5z" />
      <path d="M12 6.5V20" />
    </Icon>
  ),
  blank: (
    <Icon>
      {/* A four-point sparkle, with a small one beside it. */}
      <path d="M11 3c.5 4 2 5.5 6 6-4 .5-5.5 2-6 6-.5-4-2-5.5-6-6 4-.5 5.5-2 6-6z" />
      <path d="M18.5 14.5c.2 1.6.9 2.3 2.5 2.5-1.6.2-2.3.9-2.5 2.5-.2-1.6-.9-2.3-2.5-2.5 1.6-.2 2.3-.9 2.5-2.5z" />
    </Icon>
  ),
  link: (
    <Icon>
      <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
      <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
    </Icon>
  ),
  check: (
    <Icon>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </Icon>
  ),
  details: (
    <Icon>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
      <path d="M14.5 4.5v15M17 9h1M17 12h1" />
    </Icon>
  ),
};

const base =
  "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] leading-none transition-colors " +
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]";
const idle = "text-[var(--fg)] hover:bg-[var(--surface)]";
const active = "bg-[var(--surface)] text-[var(--accent)]";

function ToolButton({
  icon,
  label,
  title,
  pressed,
  expanded,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  title: string;
  pressed?: boolean;
  expanded?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={pressed}
      aria-expanded={expanded}
      className={`${base} ${pressed || expanded ? active : idle}`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

export function NoteToolbar({
  reading,
  onReading,
  onBlank,
  linkCopied,
  linkTitle,
  onCopyLink,
  detailsOpen,
  onDetails,
}: {
  reading: boolean;
  onReading: (reading: boolean) => void;
  onBlank: () => void;
  linkCopied: boolean;
  linkTitle: string;
  onCopyLink: () => void;
  detailsOpen: boolean;
  onDetails: () => void;
}) {
  return (
    <div role="toolbar" aria-label="Note options" className="flex flex-wrap items-center gap-x-2 gap-y-2">
      <div role="group" aria-label="View" className="flex items-center rounded-lg border border-[var(--rule)] p-0.5">
        <ToolButton
          icon={icons.write}
          label="Write"
          title={`Edit the note (${MOD}E switches)`}
          pressed={!reading}
          onClick={() => onReading(false)}
        />
        <ToolButton
          icon={icons.read}
          label="Read"
          title={`See the note as a page (${MOD}E switches)`}
          pressed={reading}
          onClick={() => onReading(true)}
        />
      </div>
      <ToolButton
        icon={icons.blank}
        label="Blank"
        title={`Blank mode: only the page, with background sounds if you like (${MOD}.)`}
        onClick={onBlank}
      />
      <div className="ml-auto flex items-center gap-1">
        <ToolButton
          icon={linkCopied ? icons.check : icons.link}
          label={linkCopied ? "Copied" : "Copy link"}
          title={linkTitle}
          onClick={onCopyLink}
        />
        <ToolButton
          icon={icons.details}
          label="Details"
          title="Stats, contents and publishing"
          expanded={detailsOpen}
          onClick={onDetails}
        />
      </div>
      <span className="sr-only" aria-live="polite">
        {linkCopied ? "Link copied" : ""}
      </span>
    </div>
  );
}
