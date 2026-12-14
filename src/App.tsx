import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import SearchBar, { type SearchBarHandle } from "./components/SearchBar";
import ResultsList, { groupByCategory } from "./components/ResultsList";
import ActionMenu, { type ActionKey } from "./components/ActionMenu";
import Toast from "./components/Toast";
import Onboarding from "./components/Onboarding";
import SettingsPanel from "./components/SettingsPanel";
import ItemDetailView from "./components/ItemDetailView";
import { api } from "./hooks/useTauri";
import type { AppConfig, SearchResult } from "./types";

const COLLAPSED_HEIGHT = 68;
const EXPANDED_HEIGHT = 400;

type View =
  | { kind: "search" }
  | { kind: "list" }
  | { kind: "detail"; id: string; title: string; vault: string; category: string };


export default function App() {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<SearchResult[]>([]);
  const [selected, setSelected] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [toast, setToast] = useState<{ msg: string } | null>(null);
  const [opError, setOpError] = useState<string | null>(null);
  // True while an op call is blocked on 1Password's approval dialog.
  const [opWaiting, setOpWaiting] = useState(false);
  // Bumped when the vault reloads in the background, to re-run the search.
  const [vaultVersion, setVaultVersion] = useState(0);
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [view, setView] = useState<View>({ kind: "search" });
  const searchBarRef = useRef<SearchBarHandle>(null);

  useEffect(() => {
    if (config && !config.onboarded) {
      setShowOnboarding(true);
    }
  }, [config]);

  useEffect(() => { api.getConfig().then(setConfig).catch(() => {}); }, []);

  // Surface a one-time warning when the XDG portal returns 0 shortcuts —
  // the user needs to confirm the binding in System Settings → Keyboard → Shortcuts.
  useEffect(() => {
    const unlisten = listen("hotkey-unbound", () => {
      setToast({ msg: "Hotkey not configured — open System Settings → Keyboard → Shortcuts to set it up" });
    });
    return () => { unlisten.then((f) => f()); };
  }, []);

  useEffect(() => {
    const unlisten = listen("window-shown", () => {
      console.log("[1cb] window-shown");
      // Preserve query/items/selected/view across hide→show so the user lands
      // back where they left off. Only transient UI state is reset.
      setMenuOpen(false);
      setToast(null);
      searchBarRef.current?.focus();
      // No op call here: every op call can raise a 1Password approval
      // prompt, so we only talk to op when a search needs data.
    });
    return () => { unlisten.then((f) => f()); };
  }, []);

  useEffect(() => {
    const unWaiting = listen<boolean>("op-waiting", (e) => setOpWaiting(e.payload));
    const unRefreshed = listen("vault-refreshed", () => setVaultVersion((v) => v + 1));
    return () => {
      unWaiting.then((f) => f());
      unRefreshed.then((f) => f());
    };
  }, []);


  useEffect(() => {
    if (query === "") {
      setItems([]);
      setSelected(0);
      return;
    }
    let cancelled = false;
    api.search(query)
      .then((r) => {
        if (cancelled) return;
        // A background refresh re-runs the search; keep the selection then.
        const grouped = groupByCategory(r);
        setItems(grouped);
        setSelected((s) => (s < grouped.length ? s : 0));
        setOpError(null);
      })
      .catch((e) => { if (!cancelled) setOpError(String(e)); });
    return () => { cancelled = true; };
  }, [query, vaultVersion]);

  // Reset the selection when the query changes (not on background refreshes).
  useEffect(() => { setSelected(0); }, [query]);

  const retryOp = useCallback(() => {
    setOpError(null);
    api.refreshCache()
      .then(() => setVaultVersion((v) => v + 1))
      .catch((e) => setOpError(String(e)));
  }, []);

  // Auto-transition between search and list based on items, but never leave detail.
  useEffect(() => {
    setView((v) => {
      if (v.kind === "detail") return v;
      if (items.length > 0) return { kind: "list" };
      if (query === "") return { kind: "search" };
      return { kind: "list" };
    });
  }, [items.length, query]);

  // The window is opaque and resized to fit the card (68px collapsed, 400px
  // open), without animation. WebKitGTK doesn't repaint transparent X11
  // windows reliably: a card shrinking inside a fixed transparent window
  // left ghost borders, and after a show or resize the bar could be blank
  // apart from the caret.
  const isCollapsed = !settingsOpen && view.kind !== "detail" && items.length === 0 && query === "" && !opError && !opWaiting;

  useLayoutEffect(() => {
    api.resizeWindow(isCollapsed ? COLLAPSED_HEIGHT : EXPANDED_HEIGHT).catch(() => {});
  }, [isCollapsed]);

  const targetItem = useMemo<{ id: string; url: string | null } | null>(() => {
    if (view.kind === "detail") {
      const found = items.find((i) => i.id === view.id);
      return { id: view.id, url: found?.url ?? null };
    }
    const item = items[selected];
    return item ? { id: item.id, url: item.url } : null;
  }, [view, items, selected]);

  const runAction = useCallback(async (key: ActionKey) => {
    const t = targetItem;
    if (!t) return;
    try {
      if (key === "copy-password") {
        await api.copyField(t.id, "password");
        setToast({ msg: "Password copied" });
      } else if (key === "copy-username") {
        await api.copyField(t.id, "username");
        setToast({ msg: "Username copied" });
      } else if (key === "copy-totp") {
        await api.copyField(t.id, "totp");
        setToast({ msg: "TOTP copied" });
      } else if (key === "open-in-1p") {
        await api.openIn1Password(t.id);
      } else if (key === "open-url" && t.url) {
        await api.openUrl(t.url);
      }
      setTimeout(() => api.hideWindow().catch(() => {}), 800);
    } catch (e) {
      setToast({ msg: `Error: ${String(e)}` });
    }
  }, [targetItem]);

  // Copy from detail view without hiding the window.
  const copyFieldNoHide = useCallback(async (field: "username" | "password" | "totp" | "url") => {
    const t = targetItem;
    if (!t) return;
    try {
      if (field === "password") {
        await api.copyField(t.id, "password");
        setToast({ msg: "Password copied" });
      } else if (field === "username") {
        await api.copyField(t.id, "username");
        setToast({ msg: "Username copied" });
      } else if (field === "totp") {
        await api.copyField(t.id, "totp");
        setToast({ msg: "TOTP copied" });
      } else if (field === "url" && t.url) {
        // Handled on the frontend via navigator.clipboard for URLs.
        await navigator.clipboard.writeText(t.url).catch(() => {});
        setToast({ msg: "URL copied" });
      }
    } catch (e) {
      setToast({ msg: `Error: ${String(e)}` });
    }
  }, [targetItem]);

  const open1PNoHide = useCallback(async () => {
    const t = targetItem;
    if (!t) return;
    try {
      await api.openIn1Password(t.id);
      setTimeout(() => api.hideWindow().catch(() => {}), 800);
    } catch (e) {
      setToast({ msg: `Error: ${String(e)}` });
    }
  }, [targetItem]);

  const enterDetail = useCallback((id: string) => {
    const found = items.find((i) => i.id === id);
    setView({
      kind: "detail",
      id,
      title: found?.title ?? "",
      vault: found?.vault ?? "",
      category: found?.category ?? "",
    });
  }, [items]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (settingsOpen) return;

      if (view.kind === "detail") {
        // Let ItemDetailView own Up/Down/Enter for field-level nav.
        if (e.key === "ArrowUp" || e.key === "ArrowDown") return;
        if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) return;
        if (e.key === "Escape" || e.key === "ArrowLeft") {
          e.preventDefault();
          setView({ kind: "list" });
          return;
        }
        if (e.ctrlKey && (e.key === "t" || e.key === "T")) { e.preventDefault(); runAction("copy-totp"); }
        else if (e.ctrlKey && (e.key === "o" || e.key === "O")) { e.preventDefault(); runAction("open-in-1p"); }
        else if (e.ctrlKey && (e.key === "u" || e.key === "U")) { e.preventDefault(); runAction("open-url"); }
        return;
      }

      if (view.kind === "list") {
        if (e.key === "Escape") { api.hideWindow().catch(() => {}); return; }
        if (e.key === "ArrowRight" && !menuOpen && items[selected]) {
          e.preventDefault();
          enterDetail(items[selected].id);
          return;
        }
        if (e.key === "Enter" && !menuOpen) {
          e.preventDefault();
          runAction(e.shiftKey ? "copy-username" : "copy-password");
        } else if (e.key === "Tab" && !menuOpen) {
          e.preventDefault();
          setMenuOpen(true);
        } else if (e.ctrlKey && (e.key === "t" || e.key === "T")) { e.preventDefault(); runAction("copy-totp"); }
        else if (e.ctrlKey && (e.key === "o" || e.key === "O")) { e.preventDefault(); runAction("open-in-1p"); }
        else if (e.ctrlKey && (e.key === "u" || e.key === "U")) { e.preventDefault(); runAction("open-url"); }
        return;
      }

      // search view
      if (e.key === "Escape") { api.hideWindow().catch(() => {}); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [menuOpen, runAction, settingsOpen, view, items, selected, enterDetail]);

  return (
    <div
      className="relative h-screen w-screen overflow-hidden flex flex-col"
    >
      <div
        className={
          "mx-auto w-full h-full bg-bar-bg border border-bar-border overflow-hidden flex flex-col"
        }
      >
        {settingsOpen ? (
          <div className="flex-1 min-h-0">
            <SettingsPanel onClose={() => setSettingsOpen(false)} />
          </div>
        ) : (
          <>
            <div className={`shrink-0${view.kind === "detail" ? " hidden" : ""}`}>
              <SearchBar
                ref={searchBarRef}
                onQueryChange={setQuery}
                onOpenSettings={() => setSettingsOpen(true)}
                captureTyping={view.kind !== "detail" && !menuOpen}
              />
            </div>
            {view.kind === "detail" ? (
              <div className="flex-1 min-h-0 overflow-hidden">
                <ItemDetailView
                  itemId={view.id}
                  initialTitle={view.title}
                  initialVault={view.vault}
                  initialCategory={view.category}
                  onBack={() => setView({ kind: "list" })}
                  onCopyField={copyFieldNoHide}
                  onOpen1P={open1PNoHide}
                />
                {toast && <Toast message={toast.msg} onDone={() => setToast(null)} />}
              </div>
            ) : (
              <div className="flex-1 min-h-0 overflow-hidden relative">
                {(view.kind === "list" || opError || opWaiting) && (
                  <ResultsList
                    items={items}
                    selectedIndex={selected}
                    onSelectedChange={setSelected}
                    onItemClick={enterDetail}
                    onCopy={(f) => runAction(f === "username" ? "copy-username" : "copy-password")}
                    opError={opError}
                    opWaiting={opWaiting}
                    onRetry={retryOp}
                    query={query}
                  />
                )}
                {menuOpen && <ActionMenu onAction={(k) => { setMenuOpen(false); runAction(k); }} onClose={() => setMenuOpen(false)} />}
                {toast && <Toast message={toast.msg} onDone={() => setToast(null)} />}
                {showOnboarding && <Onboarding isWayland={true} onDismiss={() => setShowOnboarding(false)} />}
              </div>
            )}
            {view.kind === "list" && items.length > 0 && !opError && !opWaiting && <ListFooter />}
          </>
        )}
      </div>
    </div>
  );
}

function Key({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded bg-bar-elevated text-[11px] font-sans text-ink-primary/80">
      {children}
    </kbd>
  );
}

function ListFooter() {
  return (
    <div className="shrink-0 flex items-center justify-between px-4 h-9 border-t border-bar-border text-[12px] text-ink-secondary">
      <span className="flex items-center gap-1.5">
        <Key>↵</Key> Copy password
        <span className="w-3" />
        <Key>⇧</Key><Key>↵</Key> Username
        <span className="w-3" />
        <Key>→</Key> Details
      </span>
      <span className="flex items-center gap-1.5">
        <Key>Ctrl</Key><Key>O</Key> Open in 1Password
      </span>
    </div>
  );
}
