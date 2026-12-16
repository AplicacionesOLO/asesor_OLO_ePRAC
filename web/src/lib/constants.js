// Tokens de diseño (los mismos del BPA OLO, para que las dos apps se sientan una sola familia)
export const DESIGN = {
  font: "'Segoe UI', system-ui, -apple-system, 'Helvetica Neue', Arial, sans-serif",
  ink: "#0f172a",
  inkSoft: "#475569",
  muted: "#64748b",
  mutedSoft: "#94a3b8",
  border: "#e2e8f0",
  borderStrong: "#cbd5e1",
  sunken: "#f8fafc",
  sunken2: "#f1f5f9",
  surface: "#ffffff",
  navy: "#111827",
  accent: "#111827",
  radius: 8,
  radiusPill: 999,
  shadowCard: "0 1px 3px rgba(0,0,0,.08)",
  shadowDialog: "0 8px 24px rgba(0,0,0,.12)",
  overlay: "rgba(15,23,42,.45)",
};

export const fecha = f => f ? new Date(f).toLocaleString("es-CR", { dateStyle: "medium", timeStyle: "short" }) : "—";
export const usd = (n, d = 2) => `US$ ${Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
