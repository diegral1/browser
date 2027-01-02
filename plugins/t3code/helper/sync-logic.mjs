export const PENDING_TTL_MS = 6000;
export const MAX_THREADS_PER_PROJECT = 6;
export const MAX_PROJECTS = 8;
export const MAX_SETTLED = 10;
export const MAX_WORKING = 6;

export function isDraftThread(thread) {
  return Boolean(
    thread &&
      typeof thread === "object" &&
      (thread.isDraft === true ||
        (typeof thread.draftId === "string" && thread.draftId.length > 0)),
  );
}

function draftIdFromPath(p) {
  if (typeof p !== "string" || !p.startsWith("/draft/")) return null;
  const rest = p.slice("/draft/".length);
  const cut = rest.indexOf("/");
  const raw = cut === -1 ? rest : rest.slice(0, cut);
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function threadPath(thread) {
  if (!thread || typeof thread !== "object") return null;
  if (typeof thread.path === "string" && thread.path.length > 0) return thread.path;
  if (isDraftThread(thread)) {
    const draftId = typeof thread.draftId === "string" ? thread.draftId : "";
    return draftId ? `/draft/${draftId}` : null;
  }
  if (
    typeof thread.environmentId === "string" &&
    thread.environmentId.length > 0 &&
    typeof thread.id === "string" &&
    thread.id.length > 0
  ) {
    return `/${thread.environmentId}/${thread.id}`;
  }
  return null;
}

function trimBaseUrl(baseUrl) {
  return String(baseUrl || "").replace(/\/+$/, "");
}

export function splitScopedKey(key) {
  if (typeof key !== "string") return null;
  const trimmed = key.trim();
  const idx = trimmed.indexOf(":");
  if (idx <= 0 || idx >= trimmed.length - 1) return null;
  return {
    environmentId: trimmed.slice(0, idx),
    id: trimmed.slice(idx + 1),
  };
}

export function resolveNewThreadTargetFromBody(body, paletteData) {
  let environmentId =
    typeof body?.environmentId === "string" ? body.environmentId.trim() : "";
  let projectId = typeof body?.projectId === "string" ? body.projectId.trim() : "";
  let projectName =
    typeof body?.projectName === "string" ? body.projectName.trim() : "";
  let projectIcon = typeof body?.projectIcon === "string" ? body.projectIcon : null;
  let projectColor = typeof body?.projectColor === "string" ? body.projectColor : null;
  let projectScratch = body?.projectScratch === true;

  const projects = Array.isArray(paletteData?.projects) ? paletteData.projects : [];
  const hasExplicitProjectKey =
    body && typeof body === "object" && Object.prototype.hasOwnProperty.call(body, "projectKey");

  if (hasExplicitProjectKey && body.projectKey === null) {
    projectScratch = true;
    const scratch = projects.find((p) => p && p.isScratch === true);
    if (scratch) {
      if (!environmentId) environmentId = scratch.environmentId || "";
      if (!projectId) projectId = scratch.id || "";
      if (!projectName) projectName = scratch.title || "No project";
      if (!projectIcon && typeof scratch.icon === "string") projectIcon = scratch.icon;
      if (!projectColor && typeof scratch.color === "string") projectColor = scratch.color;
    } else if (!projectName) {
      projectName = "No project";
    }
  } else if (typeof body?.projectKey === "string" && body.projectKey.trim()) {
    const rawKey = body.projectKey.trim();
    const parsed = splitScopedKey(rawKey);
    if (parsed) {
      if (!environmentId) environmentId = parsed.environmentId;
      if (!projectId) projectId = parsed.id;
    } else if (!projectId) {
      projectId = rawKey;
    }
  }

  if (!environmentId && !projectId && !projectScratch) {
    const activeParsed = splitScopedKey(paletteData?.activeProjectKey);
    if (activeParsed) {
      environmentId = activeParsed.environmentId;
      projectId = activeParsed.id;
    }
  }

  const matched =
    projects.find(
      (p) => p && p.environmentId === environmentId && p.id === projectId,
    ) ||
    (projectId ? projects.find((p) => p && p.id === projectId) : null) ||
    (projectScratch ? projects.find((p) => p && p.isScratch === true) : null);

  if (matched) {
    if (!environmentId) environmentId = matched.environmentId || "";
    if (!projectId) projectId = matched.id || "";
    if (!projectName) projectName = matched.title || "";
    if (!projectIcon && typeof matched.icon === "string") projectIcon = matched.icon;
    if (!projectColor && typeof matched.color === "string") projectColor = matched.color;
    if (matched.isScratch === true) projectScratch = true;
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

export function resolveFocusThreadPath(body) {
  if (typeof body?.path === "string" && body.path.trim()) {
    const raw = body.path.trim();
    return raw.startsWith("/") ? raw : `/${raw}`;
  }
  if (typeof body?.draftId === "string" && body.draftId.trim()) {
    return `/draft/${encodeURIComponent(body.draftId.trim())}`;
  }
  const envId = typeof body?.environmentId === "string" ? body.environmentId.trim() : "";
  const threadId = typeof body?.threadId === "string" ? body.threadId.trim() : "";
  if (envId && threadId) {
    return `/${encodeURIComponent(envId)}/${encodeURIComponent(threadId)}`;
  }
  return "";
}

export function buildDraftUrl(baseUrl, draftId, environmentId, projectId) {
  const env = encodeURIComponent(environmentId ?? "");
  const project = encodeURIComponent(projectId ?? "");
  return `${trimBaseUrl(baseUrl)}/draft/${draftId}?ardia=1&env=${env}&project=${project}`;
}

export function buildThreadUrl(baseUrl, item) {
  if (!item || typeof item !== "object") return null;
  if (isDraftThread(item)) {
    const p = threadPath(item);
    const draftId =
      (typeof item.draftId === "string" && item.draftId) || draftIdFromPath(p) || "";
    return buildDraftUrl(baseUrl, draftId, item.environmentId, item.projectId);
  }
  const p = threadPath(item);
  if (!p) return null;
  return `${trimBaseUrl(baseUrl)}${p}?ardia=1`;
}

function prunePendingMap(map, now) {
  for (const [key, expiresAt] of map.entries()) {
    if (typeof expiresAt !== "number" || expiresAt <= now) map.delete(key);
  }
}

export function markPendingSettled(pendingSettled, path, now = Date.now(), ttlMs = PENDING_TTL_MS) {
  const expiresAt = now + ttlMs;
  if (pendingSettled instanceof Map && typeof path === "string" && path) {
    pendingSettled.set(path, expiresAt);
  }
  return expiresAt;
}

export function markPendingDeletedDraft(
  pendingDeletedDrafts,
  draftId,
  now = Date.now(),
  ttlMs = PENDING_TTL_MS,
) {
  const expiresAt = now + ttlMs;
  if (pendingDeletedDrafts instanceof Map && typeof draftId === "string" && draftId) {
    pendingDeletedDrafts.set(draftId, expiresAt);
  }
  return expiresAt;
}

export function applyPendingState(
  threads,
  { pendingSettled, pendingDeletedDrafts, now = Date.now() } = {},
) {
  const settledMap = pendingSettled instanceof Map ? pendingSettled : new Map();
  const deletedMap = pendingDeletedDrafts instanceof Map ? pendingDeletedDrafts : new Map();
  const list = Array.isArray(threads) ? threads : [];

  prunePendingMap(settledMap, now);
  prunePendingMap(deletedMap, now);

  const presentDraftIds = new Set();
  for (const t of list) {
    if (!t || !isDraftThread(t)) continue;
    const p = threadPath(t);
    const id =
      (typeof t.draftId === "string" && t.draftId) || draftIdFromPath(p) || null;
    if (id) presentDraftIds.add(id);
  }
  for (const draftId of [...deletedMap.keys()]) {
    if (!presentDraftIds.has(draftId)) deletedMap.delete(draftId);
  }

  for (const t of list) {
    if (!t || isDraftThread(t)) continue;
    const p = threadPath(t);
    if (p && t.settled === true && settledMap.has(p)) settledMap.delete(p);
  }

  const resolved = [];
  for (const t of list) {
    if (!t || typeof t !== "object") continue;
    const p = threadPath(t);
    if (isDraftThread(t)) {
      const draftId =
        (typeof t.draftId === "string" && t.draftId) || draftIdFromPath(p) || null;
      if (draftId && deletedMap.has(draftId)) continue;
      resolved.push(t);
      continue;
    }
    if (p && settledMap.has(p) && t.settled !== true) {
      resolved.push({ ...t, settled: true, working: false });
    } else {
      resolved.push(t);
    }
  }
  return resolved;
}

export function tsOf(thread) {
  if (typeof thread?.sortTs === "number" && Number.isFinite(thread.sortTs)) {
    return thread.sortTs;
  }
  const parsed = Date.parse(String(thread?.sortAt || thread?.updatedAt || ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

export function settledTsOf(thread) {
  if (typeof thread?.settledTs === "number" && Number.isFinite(thread.settledTs)) {
    return thread.settledTs;
  }
  return tsOf(thread);
}

export function orderTsOf(thread) {
  return thread?.settled === true ? settledTsOf(thread) : tsOf(thread);
}

export function isSubagentThread(thread) {
  if (!thread || typeof thread !== "object") return false;
  if (thread.isSubagent === true) return true;
  if (typeof thread.parentThreadId === "string" && thread.parentThreadId.length > 0) return true;
  if (typeof thread.id === "string" && thread.id.startsWith("thread:delegated-task:")) return true;
  const p = typeof thread.path === "string" ? thread.path : "";
  if (p.includes("/thread:delegated-task:") || p.includes("/thread%3Adelegated-task%3A")) return true;
  return false;
}

export function buildSidebarLayout(threads, options = {}) {
  const maxThreadsPerProject = options.maxThreadsPerProject ?? MAX_THREADS_PER_PROJECT;
  const maxProjects = options.maxProjects ?? MAX_PROJECTS;
  const maxSettled = options.maxSettled ?? MAX_SETTLED;
  const maxWorking = options.maxWorking ?? MAX_WORKING;

  const list = (Array.isArray(threads) ? threads : []).filter((t) => !isSubagentThread(t));
  const sorted = [...list].sort((a, b) => tsOf(b) - tsOf(a));

  const projectMap = new Map();
  const workingThreads = [];

  for (const t of sorted) {
    if (!t || typeof t !== "object") continue;
    const draft = isDraftThread(t);
    if (draft) {
      if (!threadPath(t)) continue;
    } else if (!t.id || !t.environmentId) {
      continue;
    }
    if (!draft && t.working === true) {
      if (workingThreads.length < maxWorking) workingThreads.push(t);
      continue;
    }
    if (!draft && t.settled === true) continue;

    const projName = (typeof t.projectName === "string" && t.projectName.trim()) || "No project";
    const isScratch = t.projectScratch === true || projName === "No project";
    let entry = projectMap.get(projName);
    const tTs = tsOf(t);
    if (!entry) {
      entry = {
        name: projName,
        isScratch,
        icon: typeof t.projectIcon === "string" ? t.projectIcon : null,
        color: typeof t.projectColor === "string" ? t.projectColor : null,
        latestTs: tTs,
        allThreads: [],
      };
      projectMap.set(projName, entry);
    } else if (tTs > entry.latestTs) {
      entry.latestTs = tTs;
    }
    entry.allThreads.push(t);
  }

  const projectEntries = [...projectMap.values()]
    .map((entry) => {
      let regularCount = 0;
      const selected = entry.allThreads.filter((t) => {
        if (isDraftThread(t)) return true;
        if (regularCount >= maxThreadsPerProject) return false;
        regularCount += 1;
        return true;
      });
      return {
        name: entry.name,
        isScratch: entry.isScratch,
        icon: entry.icon,
        color: entry.color,
        latestTs: entry.latestTs,
        threads: selected,
      };
    })
    .sort((a, b) => b.latestTs - a.latestTs || a.name.localeCompare(b.name))
    .slice(0, maxProjects);

  const settledThreads = list
    .filter(
      (t) =>
        t &&
        typeof t === "object" &&
        !isDraftThread(t) &&
        t.id &&
        t.environmentId &&
        t.settled === true &&
        t.working !== true,
    )
    .sort(
      (a, b) =>
        settledTsOf(b) - settledTsOf(a) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
    .slice(0, maxSettled);

  const orderedGroups = [];
  for (const p of projectEntries) {
    orderedGroups.push({
      name: p.name,
      icon: p.icon,
      color: p.color,
      threads: p.threads,
      isProject: true,
    });
  }
  if (settledThreads.length > 0) {
    orderedGroups.push({
      name: "Settled",
      icon: null,
      color: "grey",
      threads: settledThreads,
      isProject: false,
    });
  }
  if (workingThreads.length > 0) {
    orderedGroups.push({
      name: "Working",
      icon: null,
      color: "blue",
      threads: workingThreads,
      isProject: false,
    });
  }

  return {
    sorted,
    orderedGroups,
    workingThreads,
    settledThreads,
  };
}

export function buildThreadStatusMap(threads) {
  const map = {};
  for (const t of Array.isArray(threads) ? threads : []) {
    if (!t || typeof t !== "object") continue;
    if (isDraftThread(t)) {
      const p = threadPath(t);
      const draftId =
        (typeof t.draftId === "string" && t.draftId) || draftIdFromPath(p) || null;
      if (draftId && t.hasDraftContent === true) {
        map[`/draft/${draftId}`] = "draft";
      }
      continue;
    }
    if (!t.id || !t.environmentId) continue;
    if (t.settled) continue;
    const status = typeof t.status === "string" ? t.status : t.working ? "working" : "idle";
    if (status && status !== "idle") {
      map[`/${t.environmentId}/${t.id}`] = status;
    }
  }
  return map;
}

export function buildSyncSignature(orderedGroups) {
  return JSON.stringify(
    (Array.isArray(orderedGroups) ? orderedGroups : []).map((g) => [
      g.name,
      g.icon ?? null,
      g.color ?? null,
      (Array.isArray(g.threads) ? g.threads : []).map((t) => [
        t.id,
        t.draftId ?? null,
        isDraftThread(t),
        t.title,
        t.working ?? false,
        t.status ?? null,
        t.pinned ?? false,
        orderTsOf(t),
        threadPath(t),
      ]),
    ]),
  );
}

function normalizeGroupInfoMap(groups) {
  const infoById = new Map();
  if (groups instanceof Map) {
    for (const [key, value] of groups.entries()) {
      if (!value || typeof value !== "object") continue;
      const id = typeof value.id === "string" ? value.id : key;
      if (id) infoById.set(id, value);
    }
  } else if (Array.isArray(groups)) {
    for (const g of groups) {
      if (g && typeof g.id === "string") infoById.set(g.id, g);
    }
  } else if (groups && typeof groups === "object") {
    for (const [key, value] of Object.entries(groups)) {
      if (!value || typeof value !== "object") continue;
      const id = typeof value.id === "string" ? value.id : key;
      if (id) infoById.set(id, value);
    }
  }
  return infoById;
}

export function computeTopLevelOrderOps({
  activeGroupId = null,
  settledGroupId = null,
  workingGroupId = null,
  pinnedGroupIds = [],
  groups = [],
} = {}) {
  const managedIds = [activeGroupId, settledGroupId, workingGroupId].filter(
    (id) => typeof id === "string" && id.length > 0,
  );
  if (managedIds.length === 0) return [];

  const infoById = normalizeGroupInfoMap(groups);
  const pinned = Array.isArray(pinnedGroupIds)
    ? pinnedGroupIds.filter((id) => typeof id === "string" && id.length > 0)
    : [];
  const managedSet = new Set(managedIds);
  const currentTopOrder = pinned.filter((id) => managedSet.has(id));
  const orderMatches =
    currentTopOrder.length === managedIds.length &&
    managedIds.every((id, index) => currentTopOrder[index] === id);
  const activeMissingFromTop =
    typeof activeGroupId === "string" &&
    activeGroupId.length > 0 &&
    !currentTopOrder.includes(activeGroupId);

  const parentOps = [];
  for (const id of managedIds) {
    const info = infoById.get(id);
    const parent = info?.parent ?? null;
    if (parent || (id === activeGroupId && activeMissingFromTop)) {
      parentOps.push({ op: "group.move", group: id, parent: null });
    }
  }

  const needsFix = !orderMatches || parentOps.length > 0;
  if (!needsFix) return [];

  const ops = [...parentOps];
  if (settledGroupId && activeGroupId) {
    ops.push({ op: "group.move", group: settledGroupId, after: activeGroupId });
  }
  if (workingGroupId) {
    const anchor = settledGroupId || activeGroupId;
    if (anchor) {
      ops.push({ op: "group.move", group: workingGroupId, after: anchor });
    }
  }
  return ops;
}

export function normalizePath(rawUrl, baseUrl) {
  if (typeof rawUrl !== "string") return null;
  const base = trimBaseUrl(baseUrl);
  if (!base || !rawUrl.startsWith(base)) return null;
  try {
    return new URL(rawUrl).pathname;
  } catch {
    return null;
  }
}

const CLIPBOARD_PALETTE_ACTIONS = new Set([
  "copy-prompt-link",
  "copy-prompt-link-with-context",
  "copy-thread-link",
  "copy-thread-reference",
]);

export function shouldFocusT3ForPaletteAction(action) {
  if (typeof action !== "string") return false;
  const normalized = action.trim().toLowerCase().replace(/^action:/, "");
  if (!normalized) return false;
  return !CLIPBOARD_PALETTE_ACTIONS.has(normalized);
}

export function resolveT3TabFocus({
  tabs = [],
  activeTabId = null,
  activeTabHistory = [],
  baseUrl,
} = {}) {
  const t3TabIds = [];
  let activeIsT3 = false;
  for (const tab of Array.isArray(tabs) ? tabs : []) {
    if (!tab || typeof tab.id !== "string") continue;
    if (!normalizePath(tab.url, baseUrl)) continue;
    if (tab.id === activeTabId) activeIsT3 = true;
    t3TabIds.push(tab.id);
  }
  if (activeIsT3) return { kind: "active", tabId: activeTabId };

  const t3IdSet = new Set(t3TabIds);
  for (const id of Array.isArray(activeTabHistory) ? activeTabHistory : []) {
    if (t3IdSet.has(id)) return { kind: "activate", tabId: id };
  }
  if (t3TabIds.length > 0) return { kind: "activate", tabId: t3TabIds[0] };
  return { kind: "open", tabId: null };
}

export function indexWorkspaceTabs(tabs, activeTabId, baseUrl) {
  const tabByPath = new Map();
  const duplicateTabIds = [];
  const homeTabIds = [];

  for (const tab of Array.isArray(tabs) ? tabs : []) {
    if (!tab || typeof tab.id !== "string") continue;
    const p = normalizePath(tab.url, baseUrl);
    if (!p) continue;
    if (p === "/" || p === "/pair") {
      homeTabIds.push(tab.id);
      continue;
    }
    const existing = tabByPath.get(p);
    if (!existing) {
      tabByPath.set(p, tab);
    } else if (tab.id === activeTabId) {
      duplicateTabIds.push(existing.id);
      tabByPath.set(p, tab);
    } else {
      duplicateTabIds.push(tab.id);
    }
  }

  return { tabByPath, duplicateTabIds, homeTabIds };
}

export const TAB_CLOSE_BATCH_SIZE = 25;

function isPinnedTab(tab) {
  if (!tab || typeof tab !== "object") return false;
  if (tab.pinned === true || tab._groupPinned === true) return true;
  return Boolean(
    tab.group && typeof tab.group === "object" && tab.group.pinned === true,
  );
}

function chunkTabIds(ids, size) {
  const out = [];
  for (let i = 0; i < ids.length; i += size) {
    out.push(ids.slice(i, i + size));
  }
  return out;
}

export function buildCloseTabOps(tabIds, tabs, batchSize = TAB_CLOSE_BATCH_SIZE) {
  const ids = [];
  const seen = new Set();
  for (const id of Array.isArray(tabIds) ? tabIds : []) {
    if (typeof id !== "string" || !id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  if (ids.length === 0) return [];

  const tabById = new Map();
  if (tabs instanceof Map) {
    for (const [id, tab] of tabs.entries()) {
      if (typeof id === "string") tabById.set(id, tab);
    }
  } else if (Array.isArray(tabs)) {
    for (const tab of tabs) {
      if (tab && typeof tab.id === "string") tabById.set(tab.id, tab);
    }
  }

  const size =
    Number.isFinite(batchSize) && batchSize > 0
      ? Math.floor(batchSize)
      : TAB_CLOSE_BATCH_SIZE;
  const pinnedIds = ids.filter((id) => isPinnedTab(tabById.get(id)));
  const ops = [];
  for (const batch of chunkTabIds(pinnedIds, size)) {
    ops.push({ op: "tab.unpin", tabs: batch });
  }
  for (const batch of chunkTabIds(ids, size)) {
    ops.push({ op: "tab.close", tabs: batch });
  }
  return ops;
}

export function computeStaleTabIds({
  tabByPath,
  activeTabId,
  wantedPaths,
  pendingDeletedDrafts,
  homeTabIds,
} = {}) {
  const stale = [];
  const wanted = wantedPaths instanceof Set ? wantedPaths : new Set(wantedPaths || []);
  const deleted = pendingDeletedDrafts instanceof Map ? pendingDeletedDrafts : new Map();

  if (tabByPath instanceof Map) {
    for (const [p, tab] of tabByPath.entries()) {
      if (!tab || tab.id === activeTabId) continue;
      if (p.startsWith("/draft/")) {
        const draftId = draftIdFromPath(p);
        if (draftId && deleted.has(draftId)) {
          stale.push(tab.id);
          continue;
        }
        if (!wanted.has(p)) stale.push(tab.id);
        continue;
      }
      if (!wanted.has(p)) stale.push(tab.id);
    }
  }

  if (wanted.size > 0 && Array.isArray(homeTabIds)) {
    for (const id of homeTabIds) {
      if (id !== activeTabId) stale.push(id);
    }
  }
  return stale;
}

function normalizePaletteProject(project, normalizedThreads) {
  if (!project || typeof project !== "object") return null;
  const rawId =
    typeof project.id === "string"
      ? project.id
      : typeof project.projectId === "string"
        ? project.projectId
        : "";
  if (!rawId) return null;
  const environmentId =
    typeof project.environmentId === "string" ? project.environmentId : "";
  const rawTitle =
    typeof project.title === "string"
      ? project.title.trim()
      : typeof project.name === "string"
        ? project.name.trim()
        : "";
  const isScratch =
    project.isScratch === true || !rawTitle || rawTitle === "No project";
  const title = isScratch ? "No project" : rawTitle;
  const cwd =
    typeof project.cwd === "string"
      ? project.cwd
      : typeof project.path === "string"
        ? project.path
        : "";

  let monogram = "";
  if (typeof project.monogram === "string") {
    monogram = project.monogram;
  } else if (typeof project.projectIcon?.text === "string") {
    monogram = project.projectIcon.text;
  } else if (typeof project.projectIcon?.emoji === "string") {
    monogram = project.projectIcon.emoji;
  } else if (typeof project.icon === "string") {
    monogram = project.icon;
  }
  if (!monogram && title) monogram = title.slice(0, 2).toUpperCase();

  let color = null;
  if (typeof project.color === "string") color = project.color;
  else if (typeof project.projectIcon?.color === "string") color = project.projectIcon.color;

  let latestTs = null;
  const rawLatest =
    typeof project.latestTs === "number"
      ? project.latestTs
      : typeof project.latestTs === "string" && project.latestTs.trim()
        ? Number(project.latestTs)
        : NaN;
  if (Number.isFinite(rawLatest)) latestTs = rawLatest;
  if (latestTs === null) {
    const parsed = Date.parse(String(project.updatedAt || project.updated_at || ""));
    if (Number.isFinite(parsed)) latestTs = parsed;
  }
  if (latestTs === null) {
    let maxTs = null;
    for (const t of normalizedThreads) {
      if (t.environmentId !== environmentId || t.projectId !== rawId) continue;
      if (maxTs === null || t.sortTs > maxTs) maxTs = t.sortTs;
    }
    latestTs = maxTs ?? 0;
  }

  return {
    id: rawId,
    environmentId,
    title,
    cwd,
    isScratch,
    monogram,
    icon:
      typeof project.icon === "string" && project.icon.length > 0
        ? project.icon
        : null,
    color,
    latestTs,
  };
}

function normalizePaletteThread(thread) {
  if (!thread || typeof thread !== "object") return null;
  const isDraft = isDraftThread(thread);
  const path = threadPath(thread);
  if (!path) return null;

  const draftId = isDraft
    ? (typeof thread.draftId === "string" && thread.draftId) ||
      draftIdFromPath(path) ||
      null
    : null;
  const id = typeof thread.id === "string" ? thread.id : "";
  const environmentId =
    typeof thread.environmentId === "string" ? thread.environmentId : "";
  const projectId =
    typeof thread.projectId === "string"
      ? thread.projectId
      : typeof thread.projectId === "number"
        ? String(thread.projectId)
        : null;
  const projectName =
    typeof thread.projectName === "string" ? thread.projectName : "";
  const projectIcon =
    typeof thread.projectIcon === "string" && thread.projectIcon.length > 0
      ? thread.projectIcon
      : null;
  const branch =
    typeof thread.branch === "string" && thread.branch.length > 0
      ? thread.branch
      : null;
  const title =
    typeof thread.title === "string" && thread.title.length > 0
      ? thread.title
      : "Untitled thread";
  const working = thread.working === true;
  let status =
    typeof thread.status === "string" && thread.status.length > 0 ? thread.status : "";
  if (!status) {
    status = working ? "working" : isDraft && thread.hasDraftContent === true ? "draft" : "idle";
  }

  return {
    id,
    draftId,
    isDraft,
    environmentId,
    projectId,
    projectName,
    projectIcon,
    branch,
    title,
    path,
    status,
    settled: thread.settled === true,
    working,
    sortTs: tsOf(thread),
  };
}

export function buildPaletteData({
  activeProjectKey = null,
  projects = [],
  threads = [],
  allThreads = undefined,
} = {}) {
  const sourceThreads = Array.isArray(allThreads) ? allThreads : threads;
  const normalizedThreads = (Array.isArray(sourceThreads)
    ? sourceThreads
    : []
  )
    .map(normalizePaletteThread)
    .filter(Boolean);
  const normalizedProjects = (Array.isArray(projects) ? projects : [])
    .map((project) => normalizePaletteProject(project, normalizedThreads))
    .filter(Boolean);

  return {
    activeProjectKey:
      typeof activeProjectKey === "string" && activeProjectKey.length > 0
        ? activeProjectKey
        : null,
    projects: normalizedProjects,
    threads: normalizedThreads,
  };
}
