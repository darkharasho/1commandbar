import { Search, Settings } from "lucide-react";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { useDebounce } from "../hooks/useDebounce";

interface Props {
  onQueryChange: (q: string) => void;
  onOpenSettings: () => void;
  /** When false, type-to-focus is disabled (e.g. the detail view owns the keyboard). */
  captureTyping?: boolean;
}

export interface SearchBarHandle {
  focus: () => void;
}

const SearchBar = forwardRef<SearchBarHandle, Props>(function SearchBar(
  { onQueryChange, onOpenSettings, captureTyping = true },
  ref,
) {
  const [value, setValue] = useState("");
  const debounced = useDebounce(value, 30);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { onQueryChange(debounced); }, [debounced, onQueryChange]);

  useImperativeHandle(ref, () => ({
    focus: () => {
      setTimeout(() => inputRef.current?.focus(), 50);
    },
  }), []);

  // Focus when Tauri fires Focused(true) — this maps 1:1 to GTK's focus-in-event
  // from wl_keyboard.enter, so document.hasFocus() is guaranteed true and
  // element.focus() will actually succeed (unlike timers or DOM window.focus
  // which fire before/without OS keyboard focus being granted).
  useEffect(() => {
    const unlisten = listen("window-focused", () => {
      console.log("[1cb] window-focused → focusing input");
      inputRef.current?.focus();
    }).catch(() => () => {});
    return () => { unlisten.then((f) => f()); };
  }, []);

  // Focus on show. The 150ms timeout is a fallback for compositors that don't
  // reliably fire the window focus event. The input value is preserved across
  // hide→show so the user resumes their last search.
  useEffect(() => {
    const onShown = () => {
      setTimeout(() => inputRef.current?.focus(), 150);
    };
    onShown();
    const unlisten = listen("window-shown", onShown).catch(() => () => {});
    return () => { unlisten.then((f) => f()); };
  }, []);

  // Type-to-focus recovery. The compositor can hand the window back without
  // DOM focus landing on the input (most often after 1Password's auth dialog
  // has taken and released focus), leaving the user typing into nothing.
  // Any printable key routes itself to the input rather than being dropped.
  // The character is applied manually: focusing mid-keydown does not reliably
  // deliver the in-flight keystroke to the newly focused element.
  useEffect(() => {
    if (!captureTyping) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const input = inputRef.current;
      if (!input || document.activeElement === input) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      const printable = e.key.length === 1;
      if (!printable && e.key !== "Backspace") return;
      e.preventDefault();
      input.focus();
      setValue((v) => (e.key === "Backspace" ? v.slice(0, -1) : v + e.key));
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [captureTyping]);

  // The window can regain OS focus without a Tauri Focused(true) event (e.g.
  // the user clicks the bar after dismissing another window). Re-assert the
  // input focus so the caret is always where typing goes.
  useEffect(() => {
    const onWindowFocus = () => { inputRef.current?.focus(); };
    window.addEventListener("focus", onWindowFocus);
    return () => window.removeEventListener("focus", onWindowFocus);
  }, []);

  return (
    <div className="p-3">
      <div className="flex items-center gap-2.5 h-11 pl-3 pr-1.5 rounded-lg bg-bar-surface border border-accent shadow-[0_0_0_3px_rgba(10,132,255,0.25)]">
        <Search size={18} className="stroke-ink-secondary shrink-0" aria-hidden />
        <input
          ref={inputRef}
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Search 1Password…"
          className="flex-1 min-w-0 bg-transparent outline-none text-[16px] text-ink-primary placeholder:text-ink-secondary"
        />
        <button
          type="button"
          aria-label="Settings"
          tabIndex={0}
          onMouseDown={(e) => e.preventDefault()}
          onClick={onOpenSettings}
          className="shrink-0 p-1.5 rounded-md hover:bg-bar-elevated transition-colors"
        >
          <Settings size={16} className="stroke-ink-secondary" aria-hidden />
        </button>
      </div>
    </div>
  );
});

export default SearchBar;
