import * as simpleIcons from "simple-icons";
import { CreditCard, IdCard, KeyRound, Lock, StickyNote, type LucideIcon } from "lucide-react";

const VaultIcon = () => (
  <svg viewBox="0 0 256 256" width={14} height={14} fill="currentColor" className="shrink-0 opacity-70" aria-hidden>
    <path d="M216,36H40A20,20,0,0,0,20,56V192a20,20,0,0,0,20,20H52v12a12,12,0,0,0,24,0V212H180v12a12,12,0,0,0,24,0V212h12a20,20,0,0,0,20-20V56A20,20,0,0,0,216,36ZM44,188V60H212v52H190.32a44,44,0,1,0,0,24H212v52Zm124-64a20,20,0,1,1-20-20A20,20,0,0,1,168,124Z"/>
  </svg>
);
import type { SearchResult } from "../types";

interface CategoryStyle { icon: LucideIcon; bg: string; fg: string }

function categoryStyleFor(category: string): CategoryStyle {
  switch (category.toUpperCase()) {
    case "LOGIN": return { icon: KeyRound, bg: "#3b5b8c", fg: "#ffffff" };
    case "PASSWORD": return { icon: Lock, bg: "#3b5b8c", fg: "#ffffff" };
    case "SECURE_NOTE": return { icon: StickyNote, bg: "#f5c518", fg: "#3a2d00" };
    case "CREDIT_CARD": return { icon: CreditCard, bg: "#2f9e64", fg: "#ffffff" };
    case "IDENTITY": return { icon: IdCard, bg: "#7d5fd9", fg: "#ffffff" };
    default: return { icon: Lock, bg: "#4a4b50", fg: "#ffffff" };
  }
}

interface BrandIcon { svg: string; hex: string }

function brandIconFor(title: string): BrandIcon | undefined {
  // simple-icons exports as siGithub, siGoogle, si1password, etc.
  // slug = lowercase alphanumeric; key = "si" + slug with first char uppercased
  const slug = title.toLowerCase().replace(/\.(com|net|org|io|co|app|dev|ai|gov|edu|me)(\s|$|\.)/g, " ").replace(/[^a-z0-9]/g, "");
  const key = "si" + slug.charAt(0).toUpperCase() + slug.slice(1);
  return (simpleIcons as Record<string, BrandIcon | undefined>)[key];
}

function luminance(hex: string): number {
  const n = parseInt(hex, 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

/** Tile colors for a brand: its own color as the tile, unless that's too dark
 *  to see on the bar, in which case a white tile with the logo in brand color. */
function brandTile(hex: string): { bg: string; fg: string } {
  const l = luminance(hex);
  if (l < 0.03) return { bg: "#ffffff", fg: `#${hex}` };
  return { bg: `#${hex}`, fg: l > 0.5 ? "#1f2023" : "#ffffff" };
}

export function ItemIcon({ title, category, size = 32 }: { title: string; category: string; size?: number }) {
  const brand = brandIconFor(title);
  const cat = categoryStyleFor(category);
  const tile = brand ? brandTile(brand.hex) : { bg: cat.bg, fg: cat.fg };
  const glyph = Math.round(size * 0.56);
  const Icon = cat.icon;
  return (
    <span
      aria-hidden
      className="shrink-0 grid place-items-center rounded-[22%] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]"
      style={{ width: size, height: size, background: tile.bg }}
    >
      {brand ? (
        <svg
          viewBox="0 0 24 24"
          width={glyph}
          height={glyph}
          fill={tile.fg}
          dangerouslySetInnerHTML={{ __html: brand.svg.replace(/^<svg[^>]*>|<\/svg>$|<title>.*?<\/title>/g, "") }}
        />
      ) : (
        <Icon size={glyph} stroke={tile.fg} />
      )}
    </span>
  );
}

const PASSWORD_CATEGORIES = new Set(["LOGIN", "PASSWORD", "SERVER", "DATABASE", "WIRELESS_ROUTER"]);

interface Props {
  item: SearchResult;
  selected: boolean;
  onCopy?: (field: "username" | "password") => void;
}

export default function ItemRow({ item, selected, onCopy }: Props) {
  const hasPassword = PASSWORD_CATEGORIES.has(item.category.toUpperCase());
  return (
    <div
      className={
        "mx-2 flex items-center gap-3 px-3 h-[50px] rounded-[7px] cursor-default " +
        (selected ? "bg-accent" : "bg-transparent hover:bg-bar-surface")
      }
    >
      <ItemIcon title={item.title} category={item.category} />
      <div className="flex flex-col min-w-0 flex-1">
        <span className="text-[14px] font-medium text-ink-primary truncate leading-tight">
          {item.title}
        </span>
        <span
          className={
            "text-[12.5px] truncate flex items-center gap-1 leading-tight mt-0.5 " +
            (selected ? "text-white/80" : "text-ink-secondary")
          }
        >
          <span className="truncate">{item.username || item.vault}</span>
          {item.username && (
            <>
              <span className={selected ? "text-white/50" : "text-ink-tertiary"}>·</span>
              <VaultIcon />
              <span className="truncate">{item.vault}</span>
            </>
          )}
        </span>
      </div>
      {selected && onCopy && (
        <div className="flex items-center gap-1.5 shrink-0">
          {item.username && (
            <RowButton label="Copy username" onClick={() => onCopy("username")} />
          )}
          {hasPassword && (
            <RowButton label="Copy password" onClick={() => onCopy("password")} />
          )}
        </div>
      )}
    </div>
  );
}

function RowButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className="text-[12px] font-medium text-white bg-white/15 hover:bg-white/25 rounded-md px-2.5 py-1 transition-colors"
    >
      {label}
    </button>
  );
}
