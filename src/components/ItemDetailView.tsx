import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ExternalLink, Eye, EyeOff } from "lucide-react";
import { api } from "../hooks/useTauri";
import { ItemIcon } from "./ItemRow";
import type { ItemDetail } from "../types";

export type DetailAction =
  | "copy-password"
  | "copy-username"
  | "copy-totp"
  | "open-in-1p"
  | "open-url";

export type FieldKey = "username" | "password" | "totp" | "url" | "open-1p";

interface Props {
  itemId: string;
  initialTitle: string;
  initialVault: string;
  initialCategory: string;
  onBack: () => void;
  onCopyField: (field: "username" | "password" | "totp" | "url") => void;
  onOpen1P: () => void;
}

function findByPurpose(item: ItemDetail, purpose: string): string | null {
  const f = item.fields.find(
    (f) => f.purpose.toUpperCase() === purpose.toUpperCase(),
  );
  return f?.value ?? null;
}

function findTotp(item: ItemDetail): string | null {
  const f = item.fields.find(
    (f) => f.type.toUpperCase() === "OTP" && f.totp != null,
  );
  return f?.totp ?? null;
}

function primaryUrl(item: ItemDetail): string | null {
  const p = item.urls.find((u) => u.primary);
  return p?.href ?? item.urls[0]?.href ?? null;
}

export default function ItemDetailView({
  itemId,
  initialTitle,
  initialVault,
  initialCategory,
  onBack,
  onCopyField,
  onOpen1P,
}: Props) {
  const [item, setItem] = useState<ItemDetail | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedFieldIdx, setSelectedFieldIdx] = useState(0);
  const [copiedFieldKey, setCopiedFieldKey] = useState<FieldKey | null>(null);
  // Bumped when the one-time code's 30-second period rolls over, to fetch the new code.
  const [totpPeriod, setTotpPeriod] = useState(() => Math.floor(Date.now() / 30000));
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getItemDetail(itemId)
      .then((d) => {
        if (!cancelled) setItem(d);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [itemId, totpPeriod]);

  const username = item ? findByPurpose(item, "USERNAME") : null;
  const password = item ? findByPurpose(item, "PASSWORD") : null;
  const totp = item ? findTotp(item) : null;
  const url = item ? primaryUrl(item) : null;

  useEffect(() => {
    if (!totp) return;
    const t = window.setInterval(() => {
      setTotpPeriod((p) => {
        const now = Math.floor(Date.now() / 30000);
        return now === p ? p : now;
      });
    }, 1000);
    return () => window.clearInterval(t);
  }, [totp]);

  const title = item?.title ?? initialTitle;
  const category = item?.category ?? initialCategory;
  const vaultName = item?.vault.name ?? initialVault;

  const fields = useMemo(() => {
    const f: FieldKey[] = [];
    if (username) f.push("username");
    if (password) f.push("password");
    if (totp) f.push("totp");
    if (url) f.push("url");
    f.push("open-1p");
    return f;
  }, [username, password, totp, url]);

  // Clamp selected index when field list shrinks/changes.
  useEffect(() => {
    if (selectedFieldIdx >= fields.length && fields.length > 0) {
      setSelectedFieldIdx(0);
    }
  }, [fields, selectedFieldIdx]);

  const flashCopied = (key: FieldKey) => {
    setCopiedFieldKey(key);
    if (copiedTimerRef.current != null) {
      window.clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = window.setTimeout(() => {
      setCopiedFieldKey(null);
      copiedTimerRef.current = null;
    }, 1200);
  };

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current != null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const activateField = (key: FieldKey) => {
    if (key === "username") {
      onCopyField("username");
      flashCopied(key);
    } else if (key === "password") {
      onCopyField("password");
      flashCopied(key);
    } else if (key === "totp") {
      onCopyField("totp");
      flashCopied(key);
    } else if (key === "url") {
      if (url) {
        navigator.clipboard.writeText(url).catch(() => {});
        flashCopied(key);
      }
    } else if (key === "open-1p") {
      onOpen1P();
    }
  };

  // Local keyboard handling for Up/Down + Enter within detail view.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (fields.length === 0) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedFieldIdx((i) => (i + 1) % fields.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedFieldIdx(
          (i) => (i - 1 + fields.length) % fields.length,
        );
      } else if (
        e.key === "Enter" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey
      ) {
        e.preventDefault();
        const key = fields[selectedFieldIdx];
        if (key) activateField(key);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
    // activateField is stable-ish via closure; deps cover what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fields, selectedFieldIdx, url]);

  const selectedKey = fields[selectedFieldIdx];
  const selectField = (key: FieldKey) => {
    setSelectedFieldIdx(fields.indexOf(key));
    activateField(key);
  };

  return (
    <div className="flex flex-col h-full bg-bar-bg">
      <div className="flex items-center gap-3 pl-2 pr-4 py-3 border-b border-bar-border">
        <button
          type="button"
          aria-label="Back"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onBack}
          className="shrink-0 flex items-center gap-0.5 pl-1 pr-2 py-1 rounded-md text-[13px] font-medium text-accent hover:bg-bar-surface transition-colors"
        >
          <ChevronLeft size={16} aria-hidden />
          Back
        </button>
        <ItemIcon title={title} category={category} size={40} />
        <div className="flex flex-col min-w-0 flex-1">
          <span className="text-[17px] font-semibold text-ink-primary truncate leading-tight">
            {title}
          </span>
          <span className="text-[12.5px] text-ink-secondary truncate">
            {vaultName}
          </span>
        </div>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setSelectedFieldIdx(fields.indexOf("open-1p"));
            onOpen1P();
          }}
          className={
            "shrink-0 text-[12.5px] font-medium text-white bg-accent rounded-md px-3 py-1.5 hover:opacity-90 transition " +
            (selectedKey === "open-1p" ? "ring-2 ring-white/70 ring-offset-2 ring-offset-bar-bg" : "")
          }
        >
          Open in 1Password
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        {error && <div className="text-sm text-red-400">{error}</div>}
        {!item && !error && (
          <div className="rounded-[10px] bg-bar-surface overflow-hidden">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-[60px] border-b border-bar-elevated last:border-b-0 animate-pulse" />
            ))}
          </div>
        )}
        {item && (
          <div className="rounded-[10px] bg-bar-surface overflow-hidden">
            {username && (
              <FieldRow
                label="username"
                value={username}
                selected={selectedKey === "username"}
                copied={copiedFieldKey === "username"}
                onSelect={() => selectField("username")}
              />
            )}
            {password && (
              <FieldRow
                label="password"
                value={password}
                mono={revealed}
                concealed={!revealed}
                selected={selectedKey === "password"}
                copied={copiedFieldKey === "password"}
                onSelect={() => selectField("password")}
                extra={
                  <IconButton
                    label={revealed ? "Hide" : "Reveal"}
                    onClick={() => setRevealed((r) => !r)}
                  >
                    {revealed ? <EyeOff size={15} aria-hidden /> : <Eye size={15} aria-hidden />}
                  </IconButton>
                }
              />
            )}
            {totp && (
              <FieldRow
                label="one-time password"
                value={totp.replace(/^(\d{3})(\d{3})$/, "$1 $2")}
                otp
                selected={selectedKey === "totp"}
                copied={copiedFieldKey === "totp"}
                onSelect={() => selectField("totp")}
                extra={<TotpTimer />}
              />
            )}
            {url && (
              <FieldRow
                label="website"
                value={url}
                link
                selected={selectedKey === "url"}
                copied={copiedFieldKey === "url"}
                onSelect={() => selectField("url")}
                extra={
                  <IconButton label="Open website" onClick={() => api.openUrl(url).catch(() => {})}>
                    <ExternalLink size={15} aria-hidden />
                  </IconButton>
                }
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Pie showing how much of the current 30-second code period is left. */
function TotpTimer() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const left = 30 - Math.floor(now / 1000) % 30;
  const pct = (left / 30) * 100;
  return (
    <span
      aria-label={`${left} seconds left`}
      title={`${left}s left`}
      className="shrink-0 w-[18px] h-[18px] rounded-full mr-1"
      style={{ background: `conic-gradient(${left <= 5 ? "#ff6b5e" : "#0a84ff"} 0 ${pct}%, #45464c 0)` }}
    />
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="shrink-0 p-1.5 rounded-md text-ink-secondary hover:text-ink-primary hover:bg-bar-elevated transition-colors"
    >
      {children}
    </button>
  );
}

interface FieldRowProps {
  label: string;
  value: string;
  mono?: boolean;
  otp?: boolean;
  link?: boolean;
  concealed?: boolean;
  selected?: boolean;
  copied?: boolean;
  onSelect?: () => void;
  extra?: React.ReactNode;
}

function FieldRow({ label, value, mono, otp, link, concealed, selected, copied, onSelect, extra }: FieldRowProps) {
  const display = concealed ? "•".repeat(Math.min(value.length, 12)) : value;
  return (
    <div
      className={
        "flex items-center gap-2 pl-4 pr-3 py-2.5 border-b border-bar-elevated last:border-b-0 cursor-default transition-colors " +
        (selected ? "bg-accent/15 shadow-[inset_3px_0_0_#0a84ff]" : "hover:bg-bar-elevated/50")
      }
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => onSelect?.()}
    >
      <div className="flex flex-col min-w-0 flex-1">
        <span className="text-[12px] font-medium text-accent">{label}</span>
        <span
          className={
            "truncate text-[14px] " +
            (link ? "text-accent " : "text-ink-primary ") +
            (mono ? "font-mono " : "") +
            (otp ? "font-medium tracking-wider tabular-nums " : "")
          }
        >
          {display || " "}
        </span>
      </div>
      {extra}
      <button
        type="button"
        aria-label={`Copy ${label}`}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          e.stopPropagation();
          onSelect?.();
        }}
        className={
          "shrink-0 text-[12px] px-2 py-1 rounded-md transition-colors " +
          (copied ? "text-green-400" : "text-ink-secondary hover:text-ink-primary hover:bg-bar-elevated")
        }
      >
        {copied ? "Copied" : selected ? "↵ Copy" : "Copy"}
      </button>
    </div>
  );
}
