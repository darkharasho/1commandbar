import { useEffect, useRef } from "react";
import type { SearchResult } from "../types";
import ItemRow from "./ItemRow";

const SECTION_NAMES: Record<string, string> = {
  LOGIN: "Logins",
  PASSWORD: "Passwords",
  SECURE_NOTE: "Secure Notes",
  CREDIT_CARD: "Credit Cards",
  IDENTITY: "Identities",
  API_CREDENTIAL: "API Credentials",
  SSH_KEY: "SSH Keys",
};

export function sectionName(category: string): string {
  const c = category.toUpperCase();
  if (SECTION_NAMES[c]) return SECTION_NAMES[c];
  const words = c.toLowerCase().split("_").map((w) => w.charAt(0).toUpperCase() + w.slice(1));
  return words.join(" ") + "s";
}

/** Group results by category, keeping the score order inside each group and
 *  ordering groups by their best match. */
export function groupByCategory(items: SearchResult[]): SearchResult[] {
  const groups = new Map<string, SearchResult[]>();
  for (const item of items) {
    const key = item.category.toUpperCase();
    const g = groups.get(key);
    if (g) g.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.values()].flat();
}

interface Props {
  items: SearchResult[];
  selectedIndex: number;
  onSelectedChange: (idx: number) => void;
  onItemClick?: (id: string) => void;
  onCopy?: (field: "username" | "password") => void;
  opError?: string | null;
  opWaiting?: boolean;
  onRetry?: () => void;
  query?: string;
}

export default function ResultsList({ items, selectedIndex, onSelectedChange, onItemClick, onCopy, opError, opWaiting, onRetry, query }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    selectedRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [selectedIndex]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (items.length === 0) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        onSelectedChange((selectedIndex + 1) % items.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        onSelectedChange((selectedIndex - 1 + items.length) % items.length);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [items, selectedIndex, onSelectedChange]);

  if (opWaiting) {
    return (
      <div className="flex flex-col items-center justify-center h-full px-6 py-8 gap-2 text-center">
        <span className="text-sm font-medium text-ink-primary">Waiting for 1Password approval…</span>
        <span className="text-xs text-ink-tertiary">Approve the request in the 1Password window.</span>
      </div>
    );
  }

  if (opError) {
    return (
      <div className="flex flex-col items-center justify-center h-full px-6 py-8 gap-2 text-center">
        <span className="text-sm text-red-400 leading-snug">{opError}</span>
        <span className="text-xs text-ink-tertiary">Make sure 1Password is unlocked and CLI integration is enabled under Settings → Developer.</span>
        {onRetry && (
          <button
            type="button"
            className="mt-2 text-xs font-medium text-white bg-accent rounded-md px-3 py-1.5 hover:opacity-90 transition-opacity"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onRetry}
          >
            Try again
          </button>
        )}
      </div>
    );
  }

  if (items.length === 0 && query) {
    return (
      <div className="flex items-center justify-center h-full px-6 py-8">
        <span className="text-sm text-ink-secondary">No items match "{query}"</span>
      </div>
    );
  }

  return (
    <div
      ref={ref}
      tabIndex={0}
      role="listbox"
      className="h-full overflow-y-auto outline-none pb-2"
    >
      {items.map((item, i) => {
        const section = sectionName(item.category);
        const newSection = i === 0 || sectionName(items[i - 1].category) !== section;
        return (
          <div key={item.id}>
            {newSection && (
              <div className={"px-5 pb-1 text-[12px] font-semibold text-ink-secondary " + (i === 0 ? "pt-0.5" : "pt-2.5")}>
                {section}
              </div>
            )}
            <div
              ref={i === selectedIndex ? selectedRef : null}
              role="option"
              aria-selected={i === selectedIndex}
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => { if (i !== selectedIndex) onSelectedChange(i); }}
              onClick={() => onItemClick?.(item.id)}
            >
              <ItemRow item={item} selected={i === selectedIndex} onCopy={onCopy} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
