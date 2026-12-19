import { TrendingDown, TrendingUp } from "lucide-react";

const initials = (name: string) =>
  name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");

const COLOR_PALETTE = ["#7fb800", "#ff6b4a", "#4aa8ff", "#b15cff", "#ffb020", "#12b5a5", "#ff4a8d", "#5a6bff"];

const playerColor = (name: string): string => {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLOR_PALETTE[h % COLOR_PALETTE.length];
};

export interface AvatarPerson {
  name: string;
  color?: string;
}

export function Avatar({
  name,
  size = "md",
  color,
  ring,
  src,
}: {
  name: string;
  size?: "sm" | "md" | "lg" | "xl";
  color?: string;
  ring?: boolean;
  /** Optional profile image; initials are shown when absent. */
  src?: string | null;
}) {
  if (src) {
    return (
      <span className={`avatar ${size}`} style={{ boxShadow: ring ? "0 0 0 3px var(--lime), 0 0 0 5px rgba(16,22,19,.15)" : undefined }}>
        <img src={src} alt={name} title={name} />
      </span>
    );
  }
  return (
    <span
      className={`avatar ${size}`}
      style={{
        background: color ?? playerColor(name),
        boxShadow: ring ? "0 0 0 3px var(--lime), 0 0 0 5px rgba(16,22,19,.15)" : undefined,
      }}
      title={name}
      aria-label={name}
    >
      {initials(name)}
    </span>
  );
}

export function AvatarStack({ players, max = 4, size = "sm" }: { players: (AvatarPerson | string)[]; max?: number; size?: "sm" | "md" }) {
  const shown = players.slice(0, max);
  const extra = players.length - shown.length;
  return (
    <span className="avatar-stack">
      {shown.map((p, i) => {
        const name = typeof p === "string" ? p : p.name;
        return <Avatar key={i} name={name} size={size} color={typeof p === "string" ? undefined : p.color} />;
      })}
      {extra > 0 && (
        <span className="avatar sm" style={{ background: "var(--ink)", color: "var(--lime)" }}>
          +{extra}
        </span>
      )}
    </span>
  );
}

export function Sparkline({ points, color = "#a8d61f" }: { points: number[]; color?: string }) {
  const w = 88;
  const h = 30;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = max - min || 1;
  const coords = points.map((p, i) => {
    const x = (i / (points.length - 1)) * (w - 6) + 3;
    const y = h - 4 - ((p - min) / range) * (h - 10);
    return [x, y] as const;
  });
  const line = coords.map(([x, y]) => `${x},${y}`).join(" ");
  const area = `3,${h} ${line} ${w - 3},${h}`;
  const last = coords[coords.length - 1];
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} fill="none" aria-hidden>
      <polygon points={area} fill={color} opacity="0.14" />
      <polyline points={line} stroke={color} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r="3.2" fill={color} stroke="#fff" strokeWidth="1.6" />
    </svg>
  );
}

export function Trend({ value }: { value: number }) {
  if (value === 0) return <span className="trend muted">— 0</span>;
  return (
    <span className="trend" style={{ color: value > 0 ? "#6fa30f" : "var(--coral-deep)" }}>
      {value > 0 ? <TrendingUp size={14} /> : <TrendingDown size={14} />}
      {value > 0 ? `+${value}` : value}
    </span>
  );
}

export function RatingRing({ rating, max = 6 }: { rating: number; max?: number }) {
  const r = 30;
  const c = 2 * Math.PI * r;
  const frac = Math.min(1, rating / max);
  return (
    <span style={{ position: "relative", width: 74, height: 74, display: "inline-grid", placeItems: "center" }}>
      <svg width="74" height="74" viewBox="0 0 74 74" style={{ transform: "rotate(-90deg)" }}>
        <circle cx="37" cy="37" r={r} stroke="#eceade" strokeWidth="7" fill="none" />
        <circle
          cx="37" cy="37" r={r} stroke="#a8d61f" strokeWidth="7" fill="none" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - frac)}
          style={{ transition: "stroke-dashoffset .8s cubic-bezier(.22,1,.36,1)" }}
        />
      </svg>
      <span style={{ position: "absolute", textAlign: "center", lineHeight: 1.05 }}>
        <b className="display" style={{ fontSize: 17 }}>{rating.toFixed(2)}</b>
        <span style={{ display: "block", fontSize: 9, fontWeight: 800, letterSpacing: ".1em", color: "var(--faint)" }}>RATING</span>
      </span>
    </span>
  );
}
