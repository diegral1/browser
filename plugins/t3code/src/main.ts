import { spawn, write, kill, output, exit } from "ardia/process";
import { current, changed } from "ardia/theme";
import { list, open, activate, active, activeChanged } from "ardia/tabs";
import { command } from "ardia/chrome";

const HELPER_PATH = "/home/diegral/Datos/ardia2/plugins/t3code/helper/server.mjs";
const WEB_DIR = "/home/diegral/Datos/ardia2/t3code-web";
const PORT = 38002;
const BASE_URL = `http://127.0.0.1:${PORT}`;

interface ThemeSnapshot {
  dark: boolean;
  glass: boolean;
  tokens: Record<string, string>;
}

let helperId: number | null = null;
let stdoutBuffer = "";

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function parseHex(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(hex.trim());
  if (!m) return null;
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}

function toHex(rgb: [number, number, number]): string {
  return `#${rgb.map((v) => clampByte(v).toString(16).padStart(2, "0")).join("")}`;
}

function mixHex(a: string, b: string, amount: number): string {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return a;
  return toHex([
    ca[0] * (1 - amount) + cb[0] * amount,
    ca[1] * (1 - amount) + cb[1] * amount,
    ca[2] * (1 - amount) + cb[2] * amount,
  ]);
}

function pickColor(tokens: Record<string, string>, keys: string[], fallback: string): string {
  for (const key of keys) {
    const val = tokens[key];
    if (typeof val === "string" && /^#[0-9a-f]{6}/i.test(val)) {
      return val.slice(0, 7).toLowerCase();
    }
  }
  return fallback;
}

function buildThemePayload(snap: ThemeSnapshot): Record<string, unknown> {
  const dark = Boolean(snap.dark);
  const t = snap.tokens || {};
  const background = pickColor(
    t,
    ["background", "windowBackground", "sidebar", "card", "panel"],
    dark ? "#17141f" : "#f5f4f8",
  );
  const foreground = pickColor(
    t,
    ["foreground", "textPrimary", "textTab", "ink"],
    dark ? "#edeaf5" : "#1c1926",
  );
  const accent = pickColor(
    t,
    ["accent", "mark", "formAccent"],
    dark ? "#7c6af7" : "#5b49e8",
  );
  const accentFg = pickColor(t, ["accent-foreground", "accentForeground"], "#ffffff");
  const border = pickColor(
    t,
    ["border", "cardEdge", "divider", "panelBorder"],
    mixHex(background, foreground, dark ? 0.14 : 0.12),
  );
  const muted = pickColor(
    t,
    ["muted", "textSecondary", "textMuted"],
    mixHex(background, foreground, 0.58),
  );
  const hover = pickColor(
    t,
    ["surface-hover", "hover", "tabHover"],
    mixHex(background, foreground, dark ? 0.08 : 0.05),
  );
  const selected = pickColor(
    t,
    ["selected", "tabSelected"],
    mixHex(background, accent, dark ? 0.22 : 0.14),
  );

  const tl = mixHex(background, accent, dark ? 0.12 : 0.08);
  const tr = mixHex(background, accent, dark ? 0.22 : 0.14);
  const bl = mixHex(background, dark ? "#000000" : "#ffffff", 0.08);
  const br = mixHex(background, accent, dark ? 0.15 : 0.1);

  return {
    dark,
    glass: true,
    backdrop: {
      columns: 2,
      colors: [tl, tr, bl, br],
      grain: dark ? 0.22 : 0.14,
    },
    tokens: {
      background,
      foreground,
      accent,
      "accent-foreground": accentFg,
      "surface-hover": hover,
      selected,
      border,
      muted,
    },
  };
}

function pushActiveTab(tabId?: string | null): void {
  if (helperId === null) return;
  try {
    const id = tabId ?? (active() as { id?: string } | null)?.id ?? null;
    if (typeof id === "string" && id.length > 0) {
      void write(helperId, `${JSON.stringify({ type: "active_tab", tabId: id })}\n`);
    }
  } catch {}
}

function pushTheme(): void {
  if (helperId === null) return;
  try {
    const snap = current() as ThemeSnapshot;
    const payload = buildThemePayload(snap);
    void write(helperId, `${JSON.stringify({ type: "theme", payload })}\n`);
  } catch {}
}

async function openOrFocusT3(): Promise<void> {
  try {
    const tabs = list();
    const existing = tabs.find((tab) => tab.url.startsWith(BASE_URL));
    if (existing) {
      await activate(existing.id);
      return;
    }
    await open(`${BASE_URL}/?ardia=1`);
  } catch {}
}

async function openNewThread(): Promise<void> {
  try {
    const res = await fetch(`${BASE_URL}/__ardia/new-thread`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    if (res.ok) return;
  } catch {}
}

async function openSettings(): Promise<void> {
  try {
    await open(`${BASE_URL}/settings?ardia=1`);
  } catch {}
}

async function startHelper(): Promise<void> {
  if (helperId !== null) {
    try {
      await kill(helperId, "term");
    } catch {}
    helperId = null;
  }
  try {
    const proc = await spawn("node", [HELPER_PATH], {
      env: {
        T3_ARDIA_PORT: String(PORT),
        T3_UPSTREAM_HOST: "127.0.0.1",
        T3_UPSTREAM_PORT: "3773",
        T3_ARDIA_WEB_DIR: WEB_DIR,
      },
    });
    helperId = proc.id;
    pushTheme();
    pushActiveTab();
  } catch {}
}

output.on((event: { id: number; stream: string; data: string }) => {
  if (event.id !== helperId || event.stream !== "stdout") return;
  stdoutBuffer += event.data;
  const lines = stdoutBuffer.split("\n");
  stdoutBuffer = lines.pop() ?? "";
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const msg = JSON.parse(trimmed) as { type?: string };
      if (msg.type === "ready") {
        pushTheme();
        pushActiveTab();
      }
    } catch {}
  }
});

exit.on((event: { id: number }) => {
  if (event.id === helperId) {
    helperId = null;
  }
});

changed.on(() => {
  pushTheme();
});

activeChanged.on((event: { id?: string; tabId?: string; tab?: { id?: string } } | null) => {
  const id = event?.id ?? event?.tabId ?? event?.tab?.id ?? null;
  pushActiveTab(id);
});

function handleAction(cmd: string): void {
  if (cmd === "t3code.open") void openOrFocusT3();
  else if (cmd === "t3code.new") void openNewThread();
  else if (cmd === "t3code.settings") void openSettings();
  else if (cmd === "t3code.reload") void startHelper();
}

command.on((event: { command: string }) => handleAction(event.command));

void startHelper();
