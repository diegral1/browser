import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import readline from "node:readline";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  applyPendingState,
  buildDraftUrl,
  buildPaletteData,
  buildSidebarLayout,
  buildSyncSignature,
  buildThreadStatusMap,
  buildThreadUrl,
  computeStaleTabIds,
  computeTopLevelOrderOps,
  indexWorkspaceTabs,
  isDraftThread,
  markPendingDeletedDraft,
  markPendingSettled,
  normalizePath,
  orderTsOf,
  threadPath,
} from "./sync-logic.mjs";

const QUICKSHELL_THEME = path.join(os.homedir(), ".config", "quickshell", "theme.json");
let cachedWallpaperPath = "";
let wallpaperVersion = String(Date.now());

function resolveWallpaperPath() {
  try {
    if (fs.existsSync(QUICKSHELL_THEME)) {
      const parsed = JSON.parse(fs.readFileSync(QUICKSHELL_THEME, "utf8"));
      if (typeof parsed?.wallpaper === "string" && parsed.wallpaper && fs.existsSync(parsed.wallpaper)) {
        return parsed.wallpaper;
      }
    }
  } catch {}
  try {
    const out = execFileSync("awww", ["query"], { encoding: "utf8", timeout: 1000 });
    const m = /image:\s*(.+)$/.exec(out.trim());
    if (m && m[1] && fs.existsSync(m[1].trim())) return m[1].trim();
  } catch {}
  return cachedWallpaperPath;
}

cachedWallpaperPath = resolveWallpaperPath();
let cachedWallpaperSig = "";
function wallpaperSig(p) {
  try {
    if (!p || !fs.existsSync(p)) return "";
    const st = fs.statSync(p);
    return `${p}:${st.mtimeMs}:${st.size}`;
  } catch {
    return "";
  }
}
cachedWallpaperSig = wallpaperSig(cachedWallpaperPath);
setInterval(() => {
  const next = resolveWallpaperPath();
  const sig = wallpaperSig(next);
  if (sig && sig !== cachedWallpaperSig) {
    cachedWallpaperPath = next;
    cachedWallpaperSig = sig;
    wallpaperVersion = String(Date.now());
    broadcast("wallpaper", wallpaperVersion);
  }
}, 1500);

const MAX_SETTLED = 10;
const PORT = Number(process.env.T3_ARDIA_PORT || 38002);
const UPSTREAM_HOST = process.env.T3_UPSTREAM_HOST || "127.0.0.1";
const UPSTREAM_PORT = Number(process.env.T3_UPSTREAM_PORT || 3773);
const WEB_DIR = process.env.T3_ARDIA_WEB_DIR || "/home/diegral/Datos/ardia2/t3code-web";
const DATA_DIR =
  process.env.ARDIA_DATA_DIR || path.join(os.homedir(), ".config", "ardia2");
const CONTROL_SOCK =
  process.env.ARDIA_CONTROL_SOCK || path.join(DATA_DIR, "ArdiaControl.sock");
const BASE_URL = `http://127.0.0.1:${PORT}`;
const BUILD_ID = String(Date.now());

const PROXIED_PREFIXES = ["/api", "/oauth", "/.well-known", "/ws", "/mcp", "/attachments", "/rpc"];
const PROJECT_COLORS = ["purple", "cyan", "green", "orange", "pink", "yellow", "red"];

const T3_COLOR_MAP = {
  blue: "blue",
  sky: "cyan",
  cyan: "cyan",
  teal: "cyan",
  emerald: "green",
  green: "green",
  lime: "green",
  amber: "yellow",
  yellow: "yellow",
  orange: "orange",
  red: "red",
  rose: "pink",
  pink: "pink",
  fuchsia: "pink",
  purple: "purple",
  violet: "purple",
  indigo: "purple",
  slate: "grey",
  gray: "grey",
  zinc: "grey",
  neutral: "grey",
  stone: "grey",
};

function colorForProject(name, t3Color) {
  if (name === "Working") return "blue";
  if (name === "Settled" || name === "No project") return "grey";
  if (typeof t3Color === "string" && T3_COLOR_MAP[t3Color.toLowerCase()]) {
    return T3_COLOR_MAP[t3Color.toLowerCase()];
  }
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return PROJECT_COLORS[hash % PROJECT_COLORS.length];
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
};

let latestTheme = {
  dark: true,
  glass: true,
  backdrop: {
    columns: 2,
    colors: ["#17141f", "#1e1928", "#12101a", "#191522"],
    grain: 0.24,
  },
  tokens: {
    background: "#17141f",
    foreground: "#edeaf5",
    accent: "#7c6af7",
    "accent-foreground": "#ffffff",
    "surface-hover": "#252132",
    selected: "#312b44",
    border: "#2f2a3f",
    muted: "#9b95ad",
  },
};

const sseClients = new Set();
let syncInFlight = false;
let pendingThreads = null;
let lastSyncSignature = "";
let controlSeq = 1;
const wasWorkingPaths = new Set();
let lastKnownTabPaths = new Set();
const dismissedAtSortTs = new Map();
const activeTabHistory = [];
const pendingSettled = new Map();
const pendingDeletedDrafts = new Map();
const pendingSearches = new Map();
let controlQueue = Promise.resolve();

function enqueueControlOp(op) {
  const run = controlQueue.then(() => op());
  controlQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function recordActiveTab(tabId) {
  if (typeof tabId !== "string" || !tabId) return;
  const idx = activeTabHistory.indexOf(tabId);
  if (idx === 0) return;
  if (idx > 0) activeTabHistory.splice(idx, 1);
  activeTabHistory.unshift(tabId);
  if (activeTabHistory.length > 20) activeTabHistory.length = 20;
}

const STATUS_FILE = path.join(DATA_DIR, "t3-thread-status.json");
const PALETTE_FILE = path.join(DATA_DIR, "t3-palette-data.json");
let lastStatusJson = "";
let lastPaletteJson = "";
let lastPaletteData = null;

function writeThreadStatusFile(threads) {
  const map = buildThreadStatusMap(threads);
  const json = JSON.stringify(map);
  if (json === lastStatusJson) return;
  lastStatusJson = json;
  try {
    const tmp = `${STATUS_FILE}.tmp`;
    fs.writeFileSync(tmp, json, "utf8");
    fs.renameSync(tmp, STATUS_FILE);
  } catch {}
}

function writePaletteDataFile(data) {
  lastPaletteData = data;
  const json = JSON.stringify(data);
  if (json === lastPaletteJson) return;
  lastPaletteJson = json;
  try {
    fs.mkdirSync(path.dirname(PALETTE_FILE), { recursive: true });
    const tmp = `${PALETTE_FILE}.tmp`;
    fs.writeFileSync(tmp, json, "utf8");
    fs.renameSync(tmp, PALETTE_FILE);
  } catch {}
}

function formatThreadTitle(item) {
  if (isDraftThread(item)) return item.title || "New thread";
  return item.title || "Untitled thread";
}

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function sendPluginMessage(msg) {
  try {
    process.stdout.write(`${JSON.stringify(msg)}\n`);
  } catch {}
}

function ardiaControlCall(method, params = {}) {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(CONTROL_SOCK)) {
      reject(new Error(`control socket missing: ${CONTROL_SOCK}`));
      return;
    }
    const id = controlSeq++;
    const sock = net.connect(CONTROL_SOCK);
    let buffer = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        sock.destroy();
        reject(new Error(`control call ${method} timed out`));
      }
    }, 6000);

    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sock.end();
      if (err) reject(err);
      else resolve(value);
    };

    sock.on("connect", () => {
      sock.write(`${JSON.stringify({ id, method, params })}\n`);
    });
    sock.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const nl = buffer.indexOf("\n");
      if (nl === -1) return;
      try {
        const resp = JSON.parse(buffer.slice(0, nl));
        if (resp.error) {
          finish(new Error(`${method}: ${resp.error.code || "err"}: ${resp.error.message || ""}`));
        } else {
          finish(null, resp.result);
        }
      } catch (e) {
        finish(e);
      }
    });
    sock.on("error", (err) => finish(err));
  });
}

function collectWorkspaceItems(space) {
  const tabs = [];
  const groups = new Map();

  function walkItems(items, groupId = null) {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      if (item.type === "tab") {
        tabs.push({ ...item, _groupId: item.group || groupId });
      } else if (item.type === "group") {
        const title = item.name || item.title || "";
        if (item.id && title) {
          const children = item.tabs || item.items || item.children || [];
          const childGroupIds = Array.isArray(children)
            ? children
                .filter((ch) => ch && ch.type === "group" && typeof ch.id === "string")
                .map((ch) => ch.id)
            : [];
          groups.set(title, {
            id: item.id,
            title,
            parent: item.parent || groupId || null,
            childGroupIds,
            color: item.color || null,
            icon: item.icon || null,
            collapsed: Boolean(item.collapsed),
          });
        }
        walkItems(item.tabs || item.items || item.children, item.id);
      } else if (item.type === "split" && Array.isArray(item.tabs)) {
        walkItems(item.tabs, groupId);
      }
    }
  }

  walkItems(space.pinned);
  walkItems(space.groups);
  walkItems(space.tabs);
  walkItems(space.items);
  return { tabs, groups };
}

async function enforceTopLevelOrder() {
  try {
    const ws = await ardiaControlCall("workspace", {});
    const win = (ws?.windows || []).find((w) => w.focused) || (ws?.windows || [])[0];
    if (!win) return false;
    const space = (win.spaces || []).find((sp) => sp.shown) || (win.spaces || [])[0];
    if (!space) return false;
    const { groups } = collectWorkspaceItems(space);
    const activeGroupId = groups.get("Active")?.id ?? null;
    const settledGroupId = groups.get("Settled")?.id ?? null;
    const workingGroupId = groups.get("Working")?.id ?? null;
    const pinnedGroupIds = (Array.isArray(space.pinned) ? space.pinned : [])
      .filter((item) => item && item.type === "group" && typeof item.id === "string")
      .map((item) => item.id);
    const ops = computeTopLevelOrderOps({
      activeGroupId,
      settledGroupId,
      workingGroupId,
      pinnedGroupIds,
      groups,
    });
    if (ops.length > 0) {
      await ardiaControlCall("apply", { ops });
      return true;
    }
  } catch {}
  return false;
}

async function runSidebarSync(threads) {
  if (!Array.isArray(threads) || threads.length === 0) return;

  const layout = buildSidebarLayout(threads, { maxSettled: MAX_SETTLED });
  const { sorted, orderedGroups, workingThreads } = layout;
  for (const g of orderedGroups) {
    if (g.isProject) g.color = colorForProject(g.name, g.color);
  }

  writeThreadStatusFile(sorted);

  const sig = buildSyncSignature(orderedGroups);
  if (sig === lastSyncSignature) return;

  const ws = await ardiaControlCall("workspace", {});
  const win = (ws?.windows || []).find((w) => w.focused) || (ws?.windows || [])[0];
  if (!win) return;
  const space = (win.spaces || []).find((sp) => sp.shown) || (win.spaces || [])[0];
  if (!space) return;

  const { tabs, groups } = collectWorkspaceItems(space);
  const activeTabId = space.activeTab || win.activeTab || null;

  const { tabByPath, duplicateTabIds, homeTabIds } = indexWorkspaceTabs(
    tabs,
    activeTabId,
    BASE_URL,
  );

  const workingPathSet = new Set(
    workingThreads.map((item) => threadPath(item)).filter(Boolean),
  );
  const newlyWorkingPaths = new Set(
    [...workingPathSet].filter((p) => !wasWorkingPaths.has(p)),
  );

  // Record current active tab in MRU history so we always know the exact tab the user came from (e.g. x.com, spotify, or another chat)
  const activeTabObj = tabs.find((t) => t.id === activeTabId);
  const activePath = activeTabObj ? normalizePath(activeTabObj.url, BASE_URL) : null;
  if (activeTabId) {
    recordActiveTab(activeTabId);
  }

  // Respect user-closed T3 Code tabs (e.g. middle-click) until that thread gets new activity
  const currentSortByPath = new Map();
  for (const g of orderedGroups) {
    for (const item of g.threads) {
      const p = threadPath(item);
      if (p) currentSortByPath.set(p, orderTsOf(item));
    }
  }
  for (const prevPath of lastKnownTabPaths) {
    if (prevPath.startsWith("/draft/")) continue;
    if (!tabByPath.has(prevPath) && currentSortByPath.has(prevPath) && !workingPathSet.has(prevPath)) {
      dismissedAtSortTs.set(prevPath, currentSortByPath.get(prevPath) || Date.now());
    }
  }
  for (const [p, dismissedTs] of dismissedAtSortTs.entries()) {
    if (p.startsWith("/draft/")) {
      dismissedAtSortTs.delete(p);
      continue;
    }
    const nowTs = currentSortByPath.get(p);
    if (tabByPath.has(p) || workingPathSet.has(p) || (nowTs && nowTs > dismissedTs)) {
      dismissedAtSortTs.delete(p);
    }
  }

  const wantedPaths = new Set();
  for (const g of orderedGroups) {
    g.threads = g.threads.filter((item) => {
      const p = threadPath(item);
      if (!p) return false;
      if (isDraftThread(item)) {
        wantedPaths.add(p);
        return true;
      }
      if (dismissedAtSortTs.has(p) && !tabByPath.has(p)) return false;
      wantedPaths.add(p);
      return true;
    });
  }

  const staleTabIds = computeStaleTabIds({
    tabByPath,
    activeTabId,
    wantedPaths,
    pendingDeletedDrafts,
    homeTabIds,
  });
  const toClose = [...new Set([...duplicateTabIds, ...staleTabIds])];
  if (toClose.length > 0) {
    try {
      await ardiaControlCall("apply", {
        ops: [{ op: "tab.close", tabs: toClose }],
      });
    } catch {}
  }

  // If the currently viewed thread just started working, smoothly return screen to the exact previous tab (any website or chat!)
  if (activePath && newlyWorkingPaths.has(activePath)) {
    const tabById = new Map(tabs.map((t) => [t.id, t]));
    let returnTabId = null;
    for (const candidateId of activeTabHistory) {
      if (candidateId === activeTabId) continue;
      const cand = tabById.get(candidateId);
      if (!cand) continue;
      const candPath = normalizePath(cand.url, BASE_URL);
      if (candPath && workingPathSet.has(candPath)) continue;
      returnTabId = candidateId;
      break;
    }
    if (!returnTabId) {
      const fallback = tabs.find((t) => {
        if (t.id === activeTabId) return false;
        const p = normalizePath(t.url, BASE_URL);
        return !p || !workingPathSet.has(p);
      });
      if (fallback) returnTabId = fallback.id;
    }
    if (returnTabId) {
      try {
        await ardiaControlCall("apply", {
          ops: [{ op: "tab.activate", tab: returnTabId }],
        });
      } catch {}
    }
  }

  const newlyOpenedToSleep = [];
  const projectGroupIds = [];
  let activeGroupId = null;
  let settledGroupId = null;
  let workingGroupId = null;
  const hasAnyProjects = orderedGroups.some((g) => g.isProject && g.threads.length > 0);
  const hasSettled = orderedGroups.some((g) => g.name === "Settled" && g.threads.length > 0);
  const hasWorking = orderedGroups.some((g) => g.name === "Working" && g.threads.length > 0);
  const wantedGroupNames = new Set(
    orderedGroups.filter((g) => g.threads.length > 0).map((g) => g.name),
  );
  if (hasAnyProjects || hasSettled || hasWorking) wantedGroupNames.add("Active");

  const existingActive = groups.get("Active");
  if (existingActive) {
    activeGroupId = existingActive.id;
  } else if (hasAnyProjects) {
    try {
      const res = await ardiaControlCall("apply", {
        ops: [
          {
            op: "group.create",
            window: win.id,
            pinned: true,
            name: "Active",
            color: "neutral",
            collapsed: false,
          },
        ],
      });
      const created = res?.results?.[0];
      if (typeof (created?.group || created?.id) === "string") {
        activeGroupId = created.group || created.id;
      }
    } catch {}
  }

  for (const g of orderedGroups) {
    const groupName = g.name;
    const items = g.threads;
    if (!items || items.length === 0) continue;

    const sectionTabIds = [];
    const renameOps = [];
    const openOps = [];

    for (const item of items) {
      const expectedPath = threadPath(item);
      if (!expectedPath) continue;
      const displayTitle = formatThreadTitle(item);
      const existing = tabByPath.get(expectedPath);
      if (existing) {
        sectionTabIds.push(existing.id);
        if (displayTitle && existing.customTitle !== displayTitle) {
          renameOps.push({ op: "tab.rename", tab: existing.id, title: displayTitle });
        }
      } else {
        const url = buildThreadUrl(BASE_URL, item);
        const idx = openOps.length;
        const ref = `$${idx}`;
        openOps.push({ op: "open", urls: [url], window: win.id, activate: false });
        sectionTabIds.push(ref);
        if (displayTitle) {
          renameOps.push({ op: "tab.rename", tab: ref, title: displayTitle });
        }
      }
    }

    const existingGroup = groups.get(groupName);
    const ops = [];

    for (const op of openOps) {
      ops.push(op);
    }

    ops.push(...renameOps);

    let createOpIdx = -1;
    if (existingGroup) {
      const missingFromGroup = sectionTabIds.filter((ref) => {
        if (ref.startsWith("$")) return true;
        const found = tabs.find((t) => t.id === ref);
        return !found || found._groupId !== existingGroup.id;
      });
      if (missingFromGroup.length > 0) {
        ops.push({ op: "tab.move", tabs: missingFromGroup, group: existingGroup.id });
      }
      if (g.isProject && activeGroupId && existingGroup.parent !== activeGroupId) {
        ops.push({ op: "group.move", group: existingGroup.id, parent: activeGroupId });
      } else if (!g.isProject && existingGroup.parent) {
        ops.push({ op: "group.move", group: existingGroup.id, parent: null });
      }
      const needsColor = existingGroup.color !== g.color;
      const needsIcon = Boolean(g.icon) && existingGroup.icon !== g.icon;
      const clearWorkingIcon = groupName === "Working" && Boolean(existingGroup.icon);
      const shouldCollapseWorking =
        groupName === "Working" && newlyWorkingPaths.size > 0 && !existingGroup.collapsed;
      if (needsColor || needsIcon || clearWorkingIcon || shouldCollapseWorking) {
        const updateOp = { op: "group.update", group: existingGroup.id };
        if (needsColor) updateOp.color = g.color;
        if (needsIcon) updateOp.icon = g.icon;
        if (clearWorkingIcon) updateOp.icon = null;
        if (shouldCollapseWorking) updateOp.collapsed = true;
        ops.push(updateOp);
      }
    } else if (sectionTabIds.length > 0) {
      const hasActive = sectionTabIds.includes(activeTabId);
      createOpIdx = ops.length;
      if (!g.isProject) {
        const createOp = {
          op: "group.create",
          window: win.id,
          pinned: true,
          name: groupName,
          color: g.color,
          collapsed: groupName === "Working" ? true : groupName === "Settled" ? !hasActive : false,
        };
        if (g.icon) createOp.icon = g.icon;
        ops.push(createOp);
        ops.push({ op: "tab.move", tabs: sectionTabIds, group: `$${createOpIdx}` });
      } else {
        const createOp = {
          op: "group.create",
          tabs: sectionTabIds,
          window: win.id,
          pinned: true,
          name: groupName,
          color: g.color,
          collapsed: false,
        };
        if (activeGroupId) createOp.parent = activeGroupId;
        if (g.icon) createOp.icon = g.icon;
        ops.push(createOp);
      }
    }

    let gid = existingGroup ? existingGroup.id : null;
    const resolvedTabIds = [];
    if (ops.length > 0) {
      let result;
      try {
        result = await ardiaControlCall("apply", { ops });
      } catch {
        const fallbackOps = ops.map((op) => {
          if (
            (op.op === "group.update" || op.op === "group.create") &&
            typeof op.icon === "string" &&
            op.icon.startsWith("data:")
          ) {
            const copy = { ...op };
            delete copy.icon;
            return copy;
          }
          return op;
        });
        result = await ardiaControlCall("apply", { ops: fallbackOps });
      }
      const results = result?.results || [];
      for (const ref of sectionTabIds) {
        if (ref.startsWith("$")) {
          const idx = Number(ref.slice(1));
          const r = results[idx];
          const openedTabs = Array.isArray(r?.tabs) ? r.tabs : [];
          const tabId = openedTabs[0] || r?.id || r?.tab || r?.tabId;
          if (typeof tabId === "string") {
            resolvedTabIds.push(tabId);
            if (tabId !== activeTabId) newlyOpenedToSleep.push(tabId);
          }
        } else {
          resolvedTabIds.push(ref);
        }
      }
      if (!gid && createOpIdx >= 0) {
        const created = results[createOpIdx];
        if (typeof (created?.group || created?.id) === "string") {
          gid = created.group || created.id;
        }
      }
    } else {
      for (const ref of sectionTabIds) {
        if (!ref.startsWith("$")) resolvedTabIds.push(ref);
      }
    }

    if (gid && resolvedTabIds.length > 1) {
      const existingInGroup = tabs.filter((t) => t._groupId === gid).map((t) => t.id);
      const alreadyOrdered =
        ops.length === 0 &&
        existingInGroup.length === resolvedTabIds.length &&
        resolvedTabIds.every((id, i) => existingInGroup[i] === id);
      if (!alreadyOrdered) {
        const reorderOps = [];
        for (let i = 1; i < resolvedTabIds.length; i++) {
          reorderOps.push({
            op: "tab.move",
            tabs: [resolvedTabIds[i]],
            group: gid,
            after: resolvedTabIds[i - 1],
          });
        }
        if (reorderOps.length > 0) {
          try {
            await ardiaControlCall("apply", { ops: reorderOps });
          } catch {}
        }
      }
    }

    if (gid) {
      if (g.isProject) projectGroupIds.push(gid);
      else if (groupName === "Settled") settledGroupId = gid;
      else if (groupName === "Working") workingGroupId = gid;
    }
  }

  // Order nested Project sub-branches strictly by recency inside Active
  if (activeGroupId && projectGroupIds.length > 1) {
    const activeInfo = groups.get("Active");
    const currentChildOrder = (activeInfo?.childGroupIds || []).filter((id) =>
      projectGroupIds.includes(id),
    );
    const childrenMatch =
      currentChildOrder.length === projectGroupIds.length &&
      projectGroupIds.every((id, i) => currentChildOrder[i] === id);
    if (!childrenMatch) {
      const childOps = [];
      for (let i = 1; i < projectGroupIds.length; i++) {
        childOps.push({
          op: "group.move",
          group: projectGroupIds[i],
          parent: activeGroupId,
          after: projectGroupIds[i - 1],
        });
      }
      if (childOps.length > 0) {
        try {
          await ardiaControlCall("apply", { ops: childOps });
        } catch {}
      }
    }
  }

  // Remove empty/legacy T3 groups that are no longer needed, never dropping Active while Settled/Working exist.
  for (const [gName, gInfo] of groups.entries()) {
    if (wantedGroupNames.has(gName)) continue;
    if (!["Active", "Pinned", "Working"].includes(gName)) continue;
    if (gName === "Active" && (hasAnyProjects || hasSettled || hasWorking)) continue;
    try {
      await ardiaControlCall("apply", {
        ops: [{ op: "group.ungroup", group: gInfo.id }],
      });
    } catch {}
  }

  // Always re-fetch a fresh workspace snapshot before computing the locked top-level order.
  await enforceTopLevelOrder();

  wasWorkingPaths.clear();
  for (const p of workingPathSet) wasWorkingPaths.add(p);
  lastKnownTabPaths = new Set(wantedPaths);

  if (newlyOpenedToSleep.length > 0) {
    setTimeout(() => {
      void enqueueControlOp(async () => {
        try {
          await ardiaControlCall("apply", {
            ops: [{ op: "tab.sleep", tabs: newlyOpenedToSleep }],
          });
        } catch {}
      });
    }, 1200);
  }

  lastSyncSignature = sig;
}

function scheduleSidebarSync(threads) {
  pendingThreads = threads;
  if (syncInFlight) return;
  syncInFlight = true;
  void (async () => {
    while (pendingThreads) {
      const batch = pendingThreads;
      pendingThreads = null;
      try {
        await enqueueControlOp(() => runSidebarSync(batch));
      } catch (err) {
        sendPluginMessage({ type: "sync_error", error: String(err?.message || err) });
      }
    }
    syncInFlight = false;
  })();
}

function isApiPath(pathname) {
  return PROXIED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function resolveStaticFile(pathname) {
  if (!fs.existsSync(WEB_DIR)) return null;
  const decoded = decodeURIComponent(pathname);
  const rel = decoded.replace(/^\/+/, "");
  const candidate = path.resolve(WEB_DIR, rel);
  if (!candidate.startsWith(path.resolve(WEB_DIR))) return null;
  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    return candidate;
  }
  return null;
}

function serveFile(filePath, res) {
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME[ext] || "application/octet-stream";
  const isHtml = ext === ".html";
  res.writeHead(200, {
    "content-type": mime,
    "cache-control": isHtml ? "no-cache" : "public, max-age=31536000, immutable",
  });
  fs.createReadStream(filePath).pipe(res);
}

function proxyHttp(req, res) {
  // IMPORTANT: Preserve original Host & Origin (`127.0.0.1:38002`) so T3 Code's
  // DPoP `htu` verification and cookie same-origin checks succeed!
  const originalHost = req.headers.host || `127.0.0.1:${PORT}`;
  const headers = {
    ...req.headers,
    host: originalHost,
    "x-forwarded-host": originalHost,
    "x-forwarded-proto": "http",
  };
  const proxyReq = http.request(
    {
      host: UPSTREAM_HOST,
      port: UPSTREAM_PORT,
      method: req.method,
      path: req.url,
      headers,
    },
    (proxyRes) => {
      const outHeaders = { ...proxyRes.headers };
      delete outHeaders["x-frame-options"];
      res.writeHead(proxyRes.statusCode || 502, outHeaders);
      proxyRes.pipe(res);
    },
  );
  proxyReq.on("error", (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { "content-type": "application/json; charset=utf-8" });
    }
    res.end(JSON.stringify({ error: "t3code_upstream_unreachable", detail: err.message }));
  });
  req.pipe(proxyReq);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > 2 * 1024 * 1024) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? JSON.parse(text) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

function getLastPaletteData() {
  if (lastPaletteData) return lastPaletteData;
  try {
    if (fs.existsSync(PALETTE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PALETTE_FILE, "utf8"));
      if (parsed && typeof parsed === "object") {
        lastPaletteData = parsed;
        return parsed;
      }
    }
  } catch {}
  return null;
}

function resolveNewThreadTarget(body) {
  let environmentId =
    typeof body?.environmentId === "string" ? body.environmentId.trim() : "";
  let projectId = typeof body?.projectId === "string" ? body.projectId.trim() : "";
  let projectName =
    typeof body?.projectName === "string" ? body.projectName.trim() : "";
  const projectIcon = typeof body?.projectIcon === "string" ? body.projectIcon : null;
  let projectColor = typeof body?.projectColor === "string" ? body.projectColor : null;
  let projectScratch = body?.projectScratch === true;

  if ((!environmentId || !projectId || !projectName) && getLastPaletteData()) {
    const data = getLastPaletteData();
    const key =
      typeof data.activeProjectKey === "string" ? data.activeProjectKey : "";
    if (key) {
      const idx = key.lastIndexOf(":");
      if (idx > 0) {
        if (!environmentId) environmentId = key.slice(0, idx);
        if (!projectId) projectId = key.slice(idx + 1);
      }
    }
    const project = (Array.isArray(data.projects) ? data.projects : []).find(
      (p) => p && p.environmentId === environmentId && p.id === projectId,
    );
    if (project) {
      if (!projectName) projectName = project.title || "";
      if (!projectColor && typeof project.color === "string") projectColor = project.color;
      if (project.isScratch === true) projectScratch = true;
    }
  }
  return {
    environmentId,
    projectId,
    projectName,
    projectIcon,
    projectColor,
    projectScratch,
  };
}

async function createNewThreadDraft(body) {
  const draftId = crypto.randomUUID();
  const target = resolveNewThreadTarget(body);

  const ws = await ardiaControlCall("workspace", {});
  const win = (ws?.windows || []).find((w) => w.focused) || (ws?.windows || [])[0];
  if (!win) throw new Error("no_window");
  const space = (win.spaces || []).find((sp) => sp.shown) || (win.spaces || [])[0];
  if (!space) throw new Error("no_space");
  const { groups } = collectWorkspaceItems(space);

  let activeGroupId = groups.get("Active")?.id ?? null;
  if (!activeGroupId) {
    try {
      const res = await ardiaControlCall("apply", {
        ops: [
          {
            op: "group.create",
            window: win.id,
            pinned: true,
            name: "Active",
            color: "neutral",
            collapsed: false,
          },
        ],
      });
      const created = res?.results?.[0];
      activeGroupId = created?.group || created?.id || null;
    } catch {}
  }
  if (!activeGroupId) throw new Error("active_group_failed");

  const projectName = target.projectName || "No project";
  const existingProject = groups.get(projectName);
  let projectGroupId = existingProject?.id ?? null;
  if (projectGroupId) {
    if (existingProject.parent !== activeGroupId) {
      try {
        await ardiaControlCall("apply", {
          ops: [{ op: "group.move", group: projectGroupId, parent: activeGroupId }],
        });
      } catch {}
    }
  } else {
    const createOp = {
      op: "group.create",
      window: win.id,
      pinned: true,
      name: projectName,
      color: colorForProject(projectName, target.projectColor),
      collapsed: false,
      parent: activeGroupId,
    };
    if (target.projectIcon) createOp.icon = target.projectIcon;
    let res;
    try {
      res = await ardiaControlCall("apply", { ops: [createOp] });
    } catch (err) {
      if (createOp.icon && createOp.icon.startsWith("data:")) {
        const copy = { ...createOp };
        delete copy.icon;
        res = await ardiaControlCall("apply", { ops: [copy] });
      } else {
        throw err;
      }
    }
    const created = res?.results?.[0];
    projectGroupId = created?.group || created?.id || null;
  }
  if (!projectGroupId) throw new Error("project_group_failed");

  const url = buildDraftUrl(
    BASE_URL,
    draftId,
    target.environmentId,
    target.projectId,
  );
  const openRes = await ardiaControlCall("apply", {
    ops: [{ op: "open", urls: [url], window: win.id, activate: false }],
  });
  const opened = openRes?.results?.[0];
  const openedTabs = Array.isArray(opened?.tabs) ? opened.tabs : [];
  const tabId = openedTabs[0] || opened?.id || opened?.tab || opened?.tabId || null;
  if (!tabId) throw new Error("open_failed");

  await ardiaControlCall("apply", {
    ops: [
      { op: "tab.move", tabs: [tabId], group: projectGroupId },
      { op: "tab.rename", tab: tabId, title: "New thread" },
      { op: "tab.activate", tab: tabId },
    ],
  });
  await enforceTopLevelOrder();
  return { draftId, path: `/draft/${draftId}` };
}

async function closeDraftTabs(draftId) {
  const targetPath = `/draft/${draftId}`;
  try {
    const ws = await ardiaControlCall("workspace", {});
    const win = (ws?.windows || []).find((w) => w.focused) || (ws?.windows || [])[0];
    const space = (win?.spaces || []).find((sp) => sp.shown) || (win?.spaces || [])[0];
    if (!space) return;
    const { tabs } = collectWorkspaceItems(space);
    const targets = tabs.filter(
      (t) => normalizePath(t.url, BASE_URL) === targetPath,
    );
    if (targets.length === 0) return;
    const targetIds = new Set(targets.map((t) => t.id));
    const activeTabId = space.activeTab || win.activeTab || null;
    const ops = [];
    if (targetIds.has(activeTabId)) {
      const tabById = new Map(tabs.map((t) => [t.id, t]));
      let returnTabId = null;
      for (const candId of activeTabHistory) {
        if (targetIds.has(candId)) continue;
        if (!tabById.has(candId)) continue;
        returnTabId = candId;
        break;
      }
      if (!returnTabId) {
        const fallback = tabs.find((t) => !targetIds.has(t.id));
        if (fallback) returnTabId = fallback.id;
      }
      if (returnTabId) ops.push({ op: "tab.activate", tab: returnTabId });
    }
    ops.push({ op: "tab.close", tabs: [...targetIds] });
    await ardiaControlCall("apply", { ops });
  } catch {}
}

async function focusThreadByPath(pathValue) {
  if (typeof pathValue !== "string" || !pathValue.startsWith("/")) return false;
  const ws = await ardiaControlCall("workspace", {});
  const win = (ws?.windows || []).find((w) => w.focused) || (ws?.windows || [])[0];
  if (!win) return false;
  const space = (win.spaces || []).find((sp) => sp.shown) || (win.spaces || [])[0];
  if (!space) return false;
  const { tabs } = collectWorkspaceItems(space);
  const activeTabId = space.activeTab || win.activeTab || null;
  const match = tabs.find(
    (t) => normalizePath(t.url, BASE_URL) === pathValue,
  );
  if (match) {
    if (match.id !== activeTabId) {
      await ardiaControlCall("apply", {
        ops: [{ op: "tab.activate", tab: match.id }],
      });
    }
    return true;
  }
  const url = `${BASE_URL}${pathValue}?ardia=1`;
  const res = await ardiaControlCall("apply", {
    ops: [{ op: "open", urls: [url], window: win.id, activate: true }],
  });
  const opened = res?.results?.[0];
  const openedTabs = Array.isArray(opened?.tabs) ? opened.tabs : [];
  const tabId = openedTabs[0] || opened?.id || opened?.tab || opened?.tabId || null;
  if (tabId) {
    try {
      await ardiaControlCall("apply", {
        ops: [{ op: "tab.activate", tab: tabId }],
      });
    } catch {}
  }
  return true;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);
  const { pathname } = url;

  if (pathname === "/__ardia/health") {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(
      JSON.stringify({
        ok: true,
        upstream: `${UPSTREAM_HOST}:${UPSTREAM_PORT}`,
        webDir: WEB_DIR,
        controlSock: CONTROL_SOCK,
      }),
    );
    return;
  }

  if (pathname === "/__ardia/events") {
    req.socket?.setTimeout(0);
    req.socket?.setNoDelay(true);
    req.socket?.setKeepAlive(true, 15000);
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
    });
    res.write(`event: build\ndata: ${BUILD_ID}\n\n`);
    res.write(`event: theme\ndata: ${JSON.stringify(latestTheme)}\n\n`);
    res.write(`event: wallpaper\ndata: ${wallpaperVersion}\n\n`);
    sseClients.add(res);
    const keepalive = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch {
        clearInterval(keepalive);
        sseClients.delete(res);
      }
    }, 25000);
    req.on("close", () => {
      clearInterval(keepalive);
      sseClients.delete(res);
    });
    return;
  }

  if (pathname === "/__ardia/geometry") {
    let screenW = 1920;
    let screenH = 1080;
    let tileX = 6;
    let tileY = 50;
    let tileW = 1908;
    let tileH = 1024;
    let zoom = 1;
    try {
      const outRaw = execFileSync("niri", ["msg", "-j", "outputs"], { encoding: "utf8", timeout: 800 });
      const outputs = JSON.parse(outRaw);
      const first = Object.values(outputs)[0];
      if (first?.logical?.width && first?.logical?.height) {
        screenW = first.logical.width;
        screenH = first.logical.height;
      }
    } catch {}
    try {
      const winRaw = execFileSync("niri", ["msg", "-j", "windows"], { encoding: "utf8", timeout: 800 });
      const wins = JSON.parse(winRaw);
      const ardiaWin =
        wins.find((w) => /ardia/i.test(w.app_id || "") && w.is_focused) ||
        wins.find((w) => /ardia/i.test(w.app_id || ""));
      if (ardiaWin?.layout) {
        const pos = ardiaWin.layout.tile_pos_in_workspace_view;
        const size = ardiaWin.layout.window_size || ardiaWin.layout.tile_size;
        if (Array.isArray(pos) && pos.length >= 2) {
          tileX = pos[0];
          tileY = pos[1];
        }
        if (Array.isArray(size) && size.length >= 2) {
          tileW = size[0];
          tileH = size[1];
        }
      }
    } catch {}
    try {
      const levels = await ardiaControlCall("sites.zoomLevels", {});
      const z = Number(levels?.["127.0.0.1"]);
      if (Number.isFinite(z) && z > 0) zoom = z;
    } catch {}
    res.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    });
    res.end(JSON.stringify({ screenW, screenH, tileX, tileY, tileW, tileH, zoom }));
    return;
  }

  if (pathname === "/__ardia/wallpaper") {
    const wp = resolveWallpaperPath();
    if (!wp || !fs.existsSync(wp)) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    const ext = path.extname(wp).toLowerCase();
    const mime =
      ext === ".png"
        ? "image/png"
        : ext === ".webp"
          ? "image/webp"
          : "image/jpeg";
    res.writeHead(200, {
      "content-type": mime,
      "cache-control": "no-store",
    });
    fs.createReadStream(wp).pipe(res);
    return;
  }

  if (pathname === "/__ardia/pair" && req.method === "POST") {
    const code = process.env.T3_ARDIA_PAIR_CODE || "";
    if (!code) {
      res.writeHead(404, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "manual_pair_required" }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ code }));
    return;
  }

  if (pathname === "/__ardia/settle" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const environmentId = typeof body?.environmentId === "string" ? body.environmentId.trim() : "";
      const threadId = typeof body?.threadId === "string" ? body.threadId.trim() : "";
      if (!environmentId || !threadId) {
        res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "missing_ids" }));
        return;
      }
      const targetPath = `/${environmentId}/${threadId}`;
      markPendingSettled(pendingSettled, targetPath);
      broadcast("settle", { environmentId, threadId });
      lastSyncSignature = "";
      void enqueueControlOp(async () => {
        try {
          const ws = await ardiaControlCall("workspace", {});
          const win = (ws?.windows || []).find((w) => w.focused) || (ws?.windows || [])[0];
          const space = (win?.spaces || []).find((sp) => sp.shown) || (win?.spaces || [])[0];
          if (!space) return;
          const { tabs, groups } = collectWorkspaceItems(space);
          const targetTab = tabs.find(
            (t) => normalizePath(t.url, BASE_URL) === targetPath,
          );
          if (!targetTab) return;
          const activeTabId = space.activeTab || win.activeTab || null;
          const ops = [];
          if (activeTabId === targetTab.id) {
            const tabById = new Map(tabs.map((t) => [t.id, t]));
            let returnTabId = null;
            for (const candId of activeTabHistory) {
              if (candId === targetTab.id) continue;
              const cand = tabById.get(candId);
              if (!cand) continue;
              const p = normalizePath(cand.url, BASE_URL);
              if (p && wasWorkingPaths.has(p)) continue;
              returnTabId = candId;
              break;
            }
            if (!returnTabId) {
              const fb = tabs.find((t) => {
                if (t.id === targetTab.id) return false;
                const p = normalizePath(t.url, BASE_URL);
                return !p || !wasWorkingPaths.has(p);
              });
              if (fb) returnTabId = fb.id;
            }
            if (returnTabId) {
              ops.push({ op: "tab.activate", tab: returnTabId });
            }
          }
          const settledGroup = groups.get("Settled");
          if (settledGroup && targetTab._groupId !== settledGroup.id) {
            ops.push({ op: "tab.move", tabs: [targetTab.id], group: settledGroup.id });
          }
          ops.push({ op: "tab.sleep", tabs: [targetTab.id] });
          if (ops.length > 0) {
            await ardiaControlCall("apply", { ops });
          }
        } catch {}
      }).catch(() => {});
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (pathname === "/__ardia/new-thread" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const result = await enqueueControlOp(() => createNewThreadDraft(body));
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({ ok: true, draftId: result.draftId, path: result.path }),
      );
    } catch (err) {
      res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: err?.message || String(err) }));
    }
    return;
  }

  if (pathname === "/__ardia/delete-draft" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const draftId = typeof body?.draftId === "string" ? body.draftId.trim() : "";
      if (!draftId) {
        res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "missing_draft_id" }));
        return;
      }
      markPendingDeletedDraft(pendingDeletedDrafts, draftId);
      broadcast("delete_draft", { draftId });
      await enqueueControlOp(() => closeDraftTabs(draftId));
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (pathname === "/__ardia/focus-thread" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const targetPath = typeof body?.path === "string" ? body.path.trim() : "";
      if (!targetPath) {
        res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "missing_path" }));
        return;
      }
      await enqueueControlOp(() => focusThreadByPath(targetPath));
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (pathname === "/__ardia/drop-thread" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const payload = {
        targetPath: typeof body?.targetPath === "string" ? body.targetPath : "",
        environmentId:
          typeof body?.environmentId === "string" ? body.environmentId : "",
        threadId: typeof body?.threadId === "string" ? body.threadId : "",
        title:
          typeof body?.title === "string"
            ? body.title
            : body?.title == null
              ? ""
              : String(body.title),
      };
      broadcast("drop_thread", payload);
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (pathname === "/__ardia/search" && req.method === "GET") {
    const query = (url.searchParams.get("q") || "").trim();
    if (!query || sseClients.size === 0) {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ matches: [] }));
      return;
    }
    const requestId = crypto.randomUUID();
    const matches = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingSearches.delete(requestId);
        resolve([]);
      }, 1200);
      pendingSearches.set(requestId, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        timer,
      });
      broadcast("search_request", { requestId, query });
    });
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ matches }));
    return;
  }

  if (pathname === "/__ardia/search-result" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const requestId = typeof body?.requestId === "string" ? body.requestId : "";
      const matches = Array.isArray(body?.matches) ? body.matches : [];
      const entry = requestId ? pendingSearches.get(requestId) : null;
      if (entry) {
        pendingSearches.delete(requestId);
        entry.resolve(matches);
      }
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (pathname === "/__ardia/threads" && req.method === "POST") {
    try {
      const body = await readJsonBody(req);
      const hasThreads = Array.isArray(body?.threads);
      const hasAllThreads = Array.isArray(body?.allThreads);
      const hasProjects = Array.isArray(body?.projects);
      let resolvedThreads = hasThreads ? body.threads : null;
      if (hasThreads) {
        resolvedThreads = applyPendingState(resolvedThreads, {
          pendingSettled,
          pendingDeletedDrafts,
          now: Date.now(),
        });
      }
      let resolvedAllThreads = hasAllThreads ? body.allThreads : null;
      if (hasAllThreads) {
        resolvedAllThreads = applyPendingState(resolvedAllThreads, {
          pendingSettled,
          pendingDeletedDrafts,
          now: Date.now(),
        });
      }
      if (hasThreads || hasAllThreads || hasProjects) {
        const paletteProjects = hasProjects
          ? body.projects
          : Array.isArray(lastPaletteData?.projects)
            ? lastPaletteData.projects
            : [];
        const activeProjectKey =
          body?.activeProjectKey !== undefined
            ? body.activeProjectKey
            : lastPaletteData?.activeProjectKey ?? null;
        const paletteThreads = hasThreads
          ? resolvedThreads || []
          : hasAllThreads
            ? resolvedAllThreads || []
            : Array.isArray(lastPaletteData?.threads)
              ? lastPaletteData.threads
              : [];
        const paletteAllThreads = hasAllThreads
          ? resolvedAllThreads || []
          : paletteThreads;
        const paletteData = buildPaletteData({
          activeProjectKey,
          projects: paletteProjects,
          threads: paletteThreads,
          allThreads: paletteAllThreads,
        });
        writePaletteDataFile(paletteData);
      }
      if (hasThreads && resolvedThreads.length > 0) {
        scheduleSidebarSync(resolvedThreads);
      }
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true }));
    } catch (err) {
      res.writeHead(400, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (isApiPath(pathname) || (req.method !== "GET" && req.method !== "HEAD")) {
    proxyHttp(req, res);
    return;
  }

  const staticFile = resolveStaticFile(pathname);
  if (staticFile) {
    serveFile(staticFile, res);
    return;
  }

  const indexHtml = path.join(WEB_DIR, "index.html");
  if (fs.existsSync(indexHtml)) {
    serveFile(indexHtml, res);
    return;
  }

  proxyHttp(req, res);
});

server.requestTimeout = 0;
server.headersTimeout = 0;
server.keepAliveTimeout = 65000;

server.on("upgrade", (req, clientSocket, head) => {
  clientSocket.setTimeout(0);
  clientSocket.setNoDelay(true);
  clientSocket.setKeepAlive(true, 15000);

  const upstream = net.connect(UPSTREAM_PORT, UPSTREAM_HOST, () => {
    upstream.setTimeout(0);
    upstream.setNoDelay(true);
    upstream.setKeepAlive(true, 15000);
    const originalHost = req.headers.host || `127.0.0.1:${PORT}`;
    const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    let hasForwardedHost = false;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const key = req.rawHeaders[i];
      const val = req.rawHeaders[i + 1];
      if (key.toLowerCase() === "x-forwarded-host") hasForwardedHost = true;
      lines.push(`${key}: ${val}`);
    }
    if (!hasForwardedHost) {
      lines.push(`X-Forwarded-Host: ${originalHost}`);
    }
    lines.push("", "");
    upstream.write(lines.join("\r\n"));
    if (head && head.length) upstream.write(head);
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
  });
  const teardown = () => {
    try {
      clientSocket.destroy();
    } catch {}
    try {
      upstream.destroy();
    } catch {}
  };
  upstream.on("error", teardown);
  upstream.on("close", () => {
    try {
      clientSocket.end();
    } catch {}
  });
  clientSocket.on("error", teardown);
  clientSocket.on("close", () => {
    try {
      upstream.end();
    } catch {}
  });
});

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const msg = JSON.parse(trimmed);
    if (msg.type === "theme" && msg.payload) {
      latestTheme = msg.payload;
      broadcast("theme", latestTheme);
    } else if (msg.type === "active_tab" && typeof msg.tabId === "string") {
      recordActiveTab(msg.tabId);
    }
  } catch {}
});

server.listen(PORT, "127.0.0.1", () => {
  sendPluginMessage({ type: "ready", port: PORT });
});
