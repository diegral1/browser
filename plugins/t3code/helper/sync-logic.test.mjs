import test from "node:test";
import assert from "node:assert/strict";

import {
  PENDING_TTL_MS,
  MAX_SETTLED,
  markPendingSettled,
  markPendingDeletedDraft,
  applyPendingState,
  isDraftThread,
  threadPath,
  buildThreadUrl,
  buildDraftUrl,
  buildSidebarLayout,
  buildThreadStatusMap,
  buildSyncSignature,
  computeTopLevelOrderOps,
  normalizePath,
  indexWorkspaceTabs,
  computeStaleTabIds,
  buildCloseTabOps,
  buildPaletteData,
  shouldFocusT3ForPaletteAction,
  resolveT3TabFocus,
  splitScopedKey,
  resolveNewThreadTargetFromBody,
  resolveFocusThreadPath,
} from "./sync-logic.mjs";

const BASE = "http://127.0.0.1:38002";

function regular(overrides = {}) {
  return {
    id: "t1",
    environmentId: "env",
    projectId: "proj-1",
    projectName: "Alpha",
    projectScratch: false,
    title: "Thread 1",
    working: false,
    status: "idle",
    settled: false,
    sortTs: 1000,
    ...overrides,
  };
}

function draft(overrides = {}) {
  return {
    id: "draft-thread-1",
    draftId: "draft-1",
    isDraft: true,
    hasDraftContent: true,
    path: "/draft/draft-1",
    environmentId: "env",
    projectId: "proj-1",
    projectName: "Alpha",
    projectScratch: false,
    projectIcon: null,
    projectColor: null,
    title: "New thread",
    sortTs: 1100,
    status: "draft",
    working: false,
    settled: false,
    ...overrides,
  };
}

test("pending settle overlay forces stale snapshots settled until confirmed or expired", () => {
  const pendingSettled = new Map();
  const pendingDeletedDrafts = new Map();

  markPendingSettled(pendingSettled, "/env/t1", 1000);
  assert.equal(pendingSettled.get("/env/t1"), 1000 + PENDING_TTL_MS);

  const raw = [regular({ settled: false, working: true })];
  const forced = applyPendingState(raw, {
    pendingSettled,
    pendingDeletedDrafts,
    now: 2000,
  });
  assert.equal(forced[0].settled, true);
  assert.equal(forced[0].working, false);
  assert.equal(raw[0].settled, false, "input threads must not be mutated");
  assert.equal(pendingSettled.has("/env/t1"), true, "overlay stays until backend confirms");

  const confirmed = applyPendingState([regular({ settled: true })], {
    pendingSettled,
    pendingDeletedDrafts,
    now: 3000,
  });
  assert.equal(confirmed[0].settled, true);
  assert.equal(pendingSettled.has("/env/t1"), false, "settled snapshot clears pending entry");

  const staleAgain = applyPendingState([regular({ settled: false })], {
    pendingSettled,
    pendingDeletedDrafts,
    now: 3500,
  });
  assert.equal(staleAgain[0].settled, false, "cleared pending entry no longer overrides");
});

test("pending settle overlay expires after its TTL", () => {
  const pendingSettled = new Map();
  markPendingSettled(pendingSettled, "/env/t1", 1000);
  const resolved = applyPendingState([regular({ settled: false })], {
    pendingSettled,
    pendingDeletedDrafts: new Map(),
    now: 1000 + PENDING_TTL_MS,
  });
  assert.equal(resolved[0].settled, false);
  assert.equal(pendingSettled.size, 0);
});

test("pending deleted drafts are filtered until the snapshot confirms removal", () => {
  const pendingSettled = new Map();
  const pendingDeletedDrafts = new Map();
  const deletedDraft = draft({ draftId: "deleted-1", id: "dt-1", path: "/draft/deleted-1" });

  markPendingDeletedDraft(pendingDeletedDrafts, "deleted-1", 1000);
  assert.equal(pendingDeletedDrafts.get("deleted-1"), 1000 + PENDING_TTL_MS);

  const stillThere = applyPendingState([deletedDraft, regular()], {
    pendingSettled,
    pendingDeletedDrafts,
    now: 2000,
  });
  assert.deepEqual(stillThere.map((t) => t.id), ["t1"]);
  assert.equal(pendingDeletedDrafts.has("deleted-1"), true);

  const confirmed = applyPendingState([regular()], {
    pendingSettled,
    pendingDeletedDrafts,
    now: 2500,
  });
  assert.deepEqual(confirmed.map((t) => t.id), ["t1"]);
  assert.equal(pendingDeletedDrafts.has("deleted-1"), false, "missing draft confirms deletion");

  const later = applyPendingState([deletedDraft, regular()], {
    pendingSettled,
    pendingDeletedDrafts,
    now: 2600,
  });
  assert.deepEqual(later.map((t) => t.id), ["dt-1", "t1"]);
});

test("pending deleted drafts are filtered via derived draft path and expire after TTL", () => {
  const pendingDeletedDrafts = new Map([["derived-1", 1000 + PENDING_TTL_MS]]);
  const draftWithoutPath = draft({ draftId: "derived-1", path: undefined });
  delete draftWithoutPath.path;

  const filtered = applyPendingState([draftWithoutPath, regular()], {
    pendingSettled: new Map(),
    pendingDeletedDrafts,
    now: 2000,
  });
  assert.deepEqual(filtered.map((t) => t.id), ["t1"]);

  const expired = applyPendingState([draftWithoutPath, regular()], {
    pendingSettled: new Map(),
    pendingDeletedDrafts,
    now: 1000 + PENDING_TTL_MS,
  });
  assert.deepEqual(expired.map((t) => t.id), ["draft-thread-1", "t1"]);
  assert.equal(pendingDeletedDrafts.size, 0);
});

test("draft thread helpers identify drafts and paths", () => {
  const d = draft();
  assert.equal(isDraftThread(d), true);
  assert.equal(threadPath(d), "/draft/draft-1");
  const derived = draft();
  delete derived.path;
  assert.equal(threadPath(derived), "/draft/draft-1");
  assert.equal(threadPath(regular()), "/env/t1");
  assert.equal(isDraftThread(regular()), false);
});

test("buildSidebarLayout places drafts in project branches under Active and keeps locked group order", () => {
  const a1 = regular({ id: "a1", projectName: "Alpha", sortTs: 300 });
  const a2 = regular({ id: "a2", projectName: "Alpha", sortTs: 100 });
  const d1 = draft({ id: "dt1", draftId: "d1", path: "/draft/d1", projectName: "Alpha", sortTs: 250 });
  const b1 = regular({ id: "b1", projectName: "Beta", sortTs: 200 });
  const working = regular({ id: "w1", projectName: "Alpha", working: true, status: "working", sortTs: 400 });
  const settled1 = regular({ id: "s1", projectName: "Beta", settled: true, settledTs: 500, sortTs: 50 });
  const settled2 = regular({ id: "s2", projectName: "Alpha", settled: true, settledTs: 600, sortTs: 60 });

  const layout = buildSidebarLayout([a2, settled1, d1, working, b1, a1, settled2]);

  assert.deepEqual(
    layout.orderedGroups.map((g) => g.name),
    ["Alpha", "Beta", "Settled", "Working"],
  );
  assert.deepEqual(
    layout.orderedGroups[0].threads.map((t) => t.id),
    ["a1", "dt1", "a2"],
  );
  assert.deepEqual(layout.orderedGroups[1].threads.map((t) => t.id), ["b1"]);
  assert.deepEqual(layout.orderedGroups[2].threads.map((t) => t.id), ["s2", "s1"]);
  assert.deepEqual(layout.orderedGroups[3].threads.map((t) => t.id), ["w1"]);
  assert.equal(layout.orderedGroups[0].threads[1].isDraft, true);
  assert.equal(layout.orderedGroups[0].threads[1].path, "/draft/d1");
  assert.deepEqual(
    layout.sorted.map((t) => t.id),
    ["w1", "a1", "dt1", "b1", "a2", "s2", "s1"],
  );
  assert.equal(layout.orderedGroups[0].isProject, true);
  assert.equal(layout.orderedGroups[2].isProject, false);
});

test("buildSidebarLayout always includes drafts even beyond the regular project thread cap", () => {
  const threads = [];
  for (let i = 7; i >= 1; i--) {
    threads.push(regular({ id: `r${i}`, projectName: "Big", sortTs: i * 100 }));
  }
  const oldDraft = draft({ id: "draft-old", draftId: "old", path: "/draft/old", projectName: "Big", sortTs: 50 });
  threads.push(oldDraft);

  const layout = buildSidebarLayout(threads);
  const big = layout.orderedGroups.find((g) => g.name === "Big");
  assert.ok(big);
  const ids = big.threads.map((t) => t.id);
  assert.equal(ids.includes("draft-old"), true);
  assert.equal(ids.includes("r7"), true);
  assert.equal(ids.includes("r2"), true);
  assert.equal(ids.includes("r1"), false, "oldest regular thread is capped");
  assert.deepEqual(ids, ["r7", "r6", "r5", "r4", "r3", "r2", "draft-old"]);
});

test("buildSidebarLayout keeps only the 10 most recently settled threads and drops older ones", () => {
  assert.equal(MAX_SETTLED, 10);
  const settled = [];
  for (let i = 1; i <= 12; i++) {
    settled.push(
      regular({
        id: `s${i}`,
        projectName: "Alpha",
        settled: true,
        settledTs: i * 100,
        sortTs: i,
      }),
    );
  }

  const layout = buildSidebarLayout(settled);
  const settledGroup = layout.orderedGroups.find((g) => g.name === "Settled");
  assert.ok(settledGroup);
  const expectedIds = ["s12", "s11", "s10", "s9", "s8", "s7", "s6", "s5", "s4", "s3"];
  assert.deepEqual(settledGroup.threads.map((t) => t.id), expectedIds);
  assert.deepEqual(layout.settledThreads.map((t) => t.id), expectedIds);

  const tabByPath = new Map(
    settled.map((t) => {
      const p = `/${t.environmentId}/${t.id}`;
      return [p, { id: `tab-${t.id}`, url: `${BASE}${p}` }];
    }),
  );
  const wantedPaths = new Set();
  for (const group of layout.orderedGroups) {
    for (const t of group.threads) wantedPaths.add(threadPath(t));
  }
  const stale = computeStaleTabIds({
    tabByPath,
    activeTabId: null,
    wantedPaths,
    pendingDeletedDrafts: new Map(),
    homeTabIds: [],
  });
  assert.deepEqual(stale.sort(), ["tab-s1", "tab-s2"]);
});

test("buildThreadStatusMap writes draft statuses and keeps regular status logic", () => {
  const map = buildThreadStatusMap([
    regular({ id: "work", status: undefined, working: true }),
    regular({ id: "done", status: "done" }),
    regular({ id: "idle", status: "idle" }),
    regular({ id: "settled", status: "done", settled: true }),
    draft({ draftId: "d-with", id: "dt-with", path: "/draft/d-with", hasDraftContent: true }),
    draft({ draftId: "d-empty", id: "dt-empty", path: "/draft/d-empty", hasDraftContent: false, status: "done" }),
  ]);

  assert.deepEqual(map, {
    "/env/work": "working",
    "/env/done": "done",
    "/draft/d-with": "draft",
  });
});

test("buildSyncSignature includes draft identity and changes with titles", () => {
  const baseThreads = [
    regular({ id: "a1", sortTs: 100 }),
    draft({ id: "dt1", draftId: "d1", path: "/draft/d1", title: "New thread", sortTs: 200 }),
  ];
  const sig1 = buildSyncSignature(buildSidebarLayout(baseThreads).orderedGroups);
  const sig2 = buildSyncSignature(buildSidebarLayout(baseThreads).orderedGroups);
  assert.equal(sig1, sig2);

  const renamed = [
    regular({ id: "a1", sortTs: 100 }),
    draft({ id: "dt1", draftId: "d1", path: "/draft/d1", title: "Renamed", sortTs: 200 }),
  ];
  const sig3 = buildSyncSignature(buildSidebarLayout(renamed).orderedGroups);
  assert.notEqual(sig1, sig3);

  const withExtraDraft = [...baseThreads, draft({ id: "dt2", draftId: "d2", path: "/draft/d2", sortTs: 50 })];
  const sig4 = buildSyncSignature(buildSidebarLayout(withExtraDraft).orderedGroups);
  assert.notEqual(sig1, sig4);
});

test("computeTopLevelOrderOps emits nothing when order is already locked", () => {
  const ops = computeTopLevelOrderOps({
    activeGroupId: "active",
    settledGroupId: "settled",
    workingGroupId: "working",
    pinnedGroupIds: ["other", "active", "settled", "working"],
    groups: [
      { id: "active", parent: null },
      { id: "settled", parent: null },
      { id: "working", parent: null },
    ],
  });
  assert.deepEqual(ops, []);
});

test("computeTopLevelOrderOps moves Settled after Active when Active appears after Settled", () => {
  const ops = computeTopLevelOrderOps({
    activeGroupId: "active",
    settledGroupId: "settled",
    workingGroupId: null,
    pinnedGroupIds: ["settled", "active"],
    groups: [
      { id: "active", parent: null },
      { id: "settled", parent: null },
    ],
  });
  assert.deepEqual(ops, [{ op: "group.move", group: "settled", after: "active" }]);
});

test("computeTopLevelOrderOps restores missing Active and orders Settled and Working after it", () => {
  const groups = new Map([
    ["Active", { id: "active", parent: "old-parent" }],
    ["Settled", { id: "settled", parent: "old-parent-2" }],
    ["Working", { id: "working", parent: null }],
  ]);
  const ops = computeTopLevelOrderOps({
    activeGroupId: "active",
    settledGroupId: "settled",
    workingGroupId: "working",
    pinnedGroupIds: ["settled", "working"],
    groups,
  });

  assert.deepEqual(ops, [
    { op: "group.move", group: "active", parent: null },
    { op: "group.move", group: "settled", parent: null },
    { op: "group.move", group: "settled", after: "active" },
    { op: "group.move", group: "working", after: "settled" },
  ]);
});

test("computeTopLevelOrderOps reinserts Active into top-level when absent from pinned list", () => {
  const ops = computeTopLevelOrderOps({
    activeGroupId: "active",
    settledGroupId: "settled",
    workingGroupId: null,
    pinnedGroupIds: ["settled"],
    groups: [
      { id: "active", parent: null },
      { id: "settled", parent: null },
    ],
  });
  assert.deepEqual(ops, [
    { op: "group.move", group: "active", parent: null },
    { op: "group.move", group: "settled", after: "active" },
  ]);
});

test("computeTopLevelOrderOps anchors Working after Active when Settled is absent", () => {
  const ops = computeTopLevelOrderOps({
    activeGroupId: "active",
    settledGroupId: null,
    workingGroupId: "working",
    pinnedGroupIds: ["working", "active"],
    groups: [
      { id: "active", parent: null },
      { id: "working", parent: null },
    ],
  });
  assert.deepEqual(ops, [{ op: "group.move", group: "working", after: "active" }]);
});

test("normalizePath only accepts helper base URLs", () => {
  assert.equal(normalizePath(`${BASE}/env/t1?ardia=1`, BASE), "/env/t1");
  assert.equal(normalizePath(`${BASE}/draft/d1?ardia=1&env=e`, BASE), "/draft/d1");
  assert.equal(normalizePath("https://example.com/env/t1", BASE), null);
  assert.equal(normalizePath(null, BASE), null);
});

test("indexWorkspaceTabs indexes regular and draft tabs, duplicates, and home/pair tabs", () => {
  const tabs = [
    { id: "active1", url: `${BASE}/env/t1?ardia=1` },
    { id: "dup1", url: `${BASE}/env/t1` },
    { id: "draft1", url: `${BASE}/draft/d1?ardia=1&env=e&project=p` },
    { id: "home", url: `${BASE}/?ardia=1` },
    { id: "pair", url: `${BASE}/pair` },
    { id: "settings", url: `${BASE}/settings?ardia=1` },
    { id: "external", url: "https://example.com/foo" },
  ];
  const result = indexWorkspaceTabs(tabs, "active1", BASE);
  assert.equal(result.tabByPath.get("/env/t1").id, "active1");
  assert.equal(result.tabByPath.get("/draft/d1").id, "draft1");
  assert.equal(result.tabByPath.get("/settings").id, "settings");
  assert.deepEqual(result.duplicateTabIds, ["dup1"]);
  assert.deepEqual(result.homeTabIds, ["home", "pair"]);
  assert.equal(result.tabByPath.has("/"), false);
});

test("computeStaleTabIds preserves wanted and active drafts and closes deleted/missing drafts", () => {
  const tabByPath = new Map([
    ["/env/t1", { id: "active1", url: `${BASE}/env/t1` }],
    ["/env/t2", { id: "wanted", url: `${BASE}/env/t2` }],
    ["/env/t3", { id: "stale", url: `${BASE}/env/t3` }],
    ["/draft/keep", { id: "draftKeep", url: `${BASE}/draft/keep` }],
    ["/draft/deleted", { id: "draftDeleted", url: `${BASE}/draft/deleted` }],
    ["/draft/gone", { id: "draftGone", url: `${BASE}/draft/gone` }],
    ["/draft/active", { id: "draftActive", url: `${BASE}/draft/active` }],
  ]);
  const wantedPaths = new Set([
    "/env/t1",
    "/env/t2",
    "/draft/keep",
    "/draft/deleted",
    "/draft/active",
  ]);
  const pendingDeletedDrafts = new Map([["deleted", 1000 + PENDING_TTL_MS]]);

  const stale = computeStaleTabIds({
    tabByPath,
    activeTabId: "active1",
    wantedPaths,
    pendingDeletedDrafts,
    homeTabIds: ["homeStale"],
  });
  assert.deepEqual(
    [...stale].sort(),
    ["draftDeleted", "homeStale", "stale", "draftGone"].sort(),
  );

  const withActiveDraft = computeStaleTabIds({
    tabByPath,
    activeTabId: "draftActive",
    wantedPaths: new Set(["/env/t1", "/env/t2", "/draft/keep", "/draft/deleted"]),
    pendingDeletedDrafts,
    homeTabIds: ["homeActive"],
  });
  assert.equal(withActiveDraft.includes("draftActive"), false);
  assert.equal(withActiveDraft.includes("draftKeep"), false);
  assert.equal(withActiveDraft.includes("draftDeleted"), true);
  assert.equal(withActiveDraft.includes("draftGone"), true);

  const withActiveHome = computeStaleTabIds({
    tabByPath,
    activeTabId: "homeActive",
    wantedPaths: new Set(["/env/t1", "/env/t2"]),
    pendingDeletedDrafts: new Map(),
    homeTabIds: ["homeActive", "homeStale"],
  });
  assert.equal(withActiveHome.includes("homeActive"), false);
  assert.equal(withActiveHome.includes("homeStale"), true);
});

test("buildCloseTabOps unpins pinned tabs before closing them", () => {
  const flags = [
    { op: "tab.unpin", tabs: ["p1"] },
    { op: "tab.close", tabs: ["p1"] },
  ];
  assert.deepEqual(
    buildCloseTabOps(["p1"], [{ id: "p1", pinned: true }]),
    flags,
  );
});

test("buildCloseTabOps only closes unpinned tabs", () => {
  assert.deepEqual(
    buildCloseTabOps(["u1"], [{ id: "u1", pinned: false }]),
    [{ op: "tab.close", tabs: ["u1"] }],
  );
  assert.deepEqual(
    buildCloseTabOps(["u1"], [{ id: "u1" }]),
    [{ op: "tab.close", tabs: ["u1"] }],
  );
});

test("buildCloseTabOps unpins only pinned tabs from a mixed list then closes all", () => {
  const tabs = [
    { id: "p1", pinned: true },
    { id: "u1", pinned: false },
    { id: "p2", pinned: true },
    { id: "u2", pinned: false },
  ];
  assert.deepEqual(buildCloseTabOps(["p1", "u1", "p2", "u2"], tabs), [
    { op: "tab.unpin", tabs: ["p1", "p2"] },
    { op: "tab.close", tabs: ["p1", "u1", "p2", "u2"] },
  ]);
});

test("buildCloseTabOps detects tabs inside a pinned group", () => {
  const tabs = [
    { id: "g1", pinned: false, _groupPinned: true },
    { id: "g2", pinned: false, group: { pinned: true } },
    { id: "u1", pinned: false, _groupPinned: false },
  ];
  assert.deepEqual(buildCloseTabOps(["g1", "g2", "u1"], tabs), [
    { op: "tab.unpin", tabs: ["g1", "g2"] },
    { op: "tab.close", tabs: ["g1", "g2", "u1"] },
  ]);
});

test("buildCloseTabOps chunks large unpin and close lists", () => {
  const tabIds = [];
  const tabs = [];
  for (let i = 0; i < 60; i++) {
    tabIds.push(`t${i}`);
    tabs.push({ id: `t${i}`, pinned: i % 2 === 0 });
  }

  const ops = buildCloseTabOps(tabIds, tabs);
  const unpinOps = ops.filter((op) => op.op === "tab.unpin");
  const closeOps = ops.filter((op) => op.op === "tab.close");
  assert.equal(ops.length, unpinOps.length + closeOps.length);
  assert.equal(ops.slice(0, unpinOps.length).every((op) => op.op === "tab.unpin"), true);
  assert.equal(ops.slice(unpinOps.length).every((op) => op.op === "tab.close"), true);

  for (const op of ops) {
    assert.ok(op.tabs.length > 0 && op.tabs.length <= 25, `bad batch size ${op.tabs.length}`);
  }
  assert.deepEqual(unpinOps.flatMap((op) => op.tabs), tabIds.filter((_, i) => i % 2 === 0));
  assert.deepEqual(closeOps.flatMap((op) => op.tabs), tabIds);
  assert.equal(closeOps.length, 3);
  assert.equal(unpinOps.length, 2);
});

test("buildCloseTabOps handles empty input", () => {
  assert.deepEqual(buildCloseTabOps([], [{ id: "t1", pinned: true }]), []);
  assert.deepEqual(buildCloseTabOps(["t1"], []), [{ op: "tab.close", tabs: ["t1"] }]);
});

test("computeStaleTabIds closes excess settled and subagent tabs but keeps wanted and active", () => {
  const settled = [];
  for (let i = 1; i <= 12; i++) {
    settled.push(
      regular({
        id: `s${i}`,
        projectName: "Alpha",
        settled: true,
        settledTs: i * 100,
        sortTs: i,
      }),
    );
  }
  const subagent = regular({
    id: "thread:delegated-task:abc",
    projectName: "Alpha",
    settled: true,
    settledTs: 9999,
    sortTs: 9999,
  });
  const layout = buildSidebarLayout([...settled, subagent]);
  const wantedPaths = new Set();
  for (const group of layout.orderedGroups) {
    for (const t of group.threads) wantedPaths.add(threadPath(t));
  }
  assert.equal(wantedPaths.has(threadPath(subagent)), false);

  const tabByPath = new Map(
    [...settled, subagent].map((t) => {
      const p = threadPath(t);
      return [p, { id: `tab-${t.id}`, url: `${BASE}${p}?ardia=1`, pinned: true }];
    }),
  );
  const stale = computeStaleTabIds({
    tabByPath,
    activeTabId: "tab-s1",
    wantedPaths,
    pendingDeletedDrafts: new Map(),
    homeTabIds: [],
  });
  assert.deepEqual(
    stale.sort(),
    ["tab-thread:delegated-task:abc", "tab-s2"].sort(),
  );
  assert.equal(stale.includes("tab-s1"), false, "active excess tab stays open");
  assert.equal(stale.includes("tab-s12"), false, "newest settled tabs stay wanted");
});

test("buildPaletteData normalizes projects, drafts, regular threads, and active project key", () => {
  const data = buildPaletteData({
    activeProjectKey: "env1:p1",
    projects: [
      {
        id: "p1",
        environmentId: "env1",
        title: "Alpha",
        cwd: "/home/x/alpha",
        isScratch: false,
        monogram: "AL",
        color: "purple",
        latestTs: 1234,
      },
      {
        id: "p2",
        environmentId: "env1",
        title: "",
        cwd: "",
        isScratch: true,
        projectIcon: { emoji: "📝", color: "gray" },
        updatedAt: "2024-01-01T00:00:00.000Z",
      },
    ],
    threads: [
      {
        id: "t1",
        environmentId: "env1",
        projectId: "p1",
        projectName: "Alpha",
        title: "Fix",
        status: "working",
        settled: false,
        working: true,
        sortTs: 500,
      },
      {
        id: "dt1",
        draftId: "d1",
        isDraft: true,
        environmentId: "env1",
        projectId: "p1",
        projectName: "Alpha",
        title: "New thread",
        path: "/draft/d1",
        status: "draft",
        hasDraftContent: true,
        sortTs: 600,
      },
    ],
  });

  assert.deepEqual(data, {
    activeProjectKey: "env1:p1",
    projects: [
      {
        id: "p1",
        environmentId: "env1",
        title: "Alpha",
        cwd: "/home/x/alpha",
        isScratch: false,
        monogram: "AL",
        icon: null,
        color: "purple",
        latestTs: 1234,
      },
      {
        id: "p2",
        environmentId: "env1",
        title: "No project",
        cwd: "",
        isScratch: true,
        monogram: "📝",
        icon: null,
        color: "gray",
        latestTs: Date.parse("2024-01-01T00:00:00.000Z"),
      },
    ],
    threads: [
      {
        id: "t1",
        draftId: null,
        isDraft: false,
        environmentId: "env1",
        projectId: "p1",
        projectName: "Alpha",
        projectIcon: null,
        branch: null,
        title: "Fix",
        path: "/env1/t1",
        status: "working",
        settled: false,
        working: true,
        sortTs: 500,
      },
      {
        id: "dt1",
        draftId: "d1",
        isDraft: true,
        environmentId: "env1",
        projectId: "p1",
        projectName: "Alpha",
        projectIcon: null,
        branch: null,
        title: "New thread",
        path: "/draft/d1",
        status: "draft",
        settled: false,
        working: false,
        sortTs: 600,
      },
    ],
  });

  assert.deepEqual(buildPaletteData({}), { activeProjectKey: null, projects: [], threads: [] });
});

test("buildPaletteData preserves project icons and full allThreads with branch and projectIcon", () => {
  const data = buildPaletteData({
    activeProjectKey: "env1:p1",
    projects: [
      {
        id: "p1",
        environmentId: "env1",
        title: "Alpha",
        cwd: "/home/x/alpha",
        isScratch: false,
        monogram: "AL",
        icon: "data:image/png;base64,AAAA",
        color: "purple",
        latestTs: 10,
      },
      {
        id: "p2",
        environmentId: "env1",
        title: "Beta",
        cwd: "/home/x/beta",
        isScratch: false,
        monogram: "BE",
        icon: "🚀",
        color: "cyan",
        latestTs: 20,
      },
      {
        id: "p3",
        environmentId: "env1",
        title: "Gamma",
        cwd: "/home/x/gamma",
        isScratch: false,
        monogram: "GA",
        latestTs: 5,
      },
    ],
    threads: [
      {
        id: "t1",
        environmentId: "env1",
        projectId: "p1",
        projectName: "Alpha",
        projectIcon: "data:image/png;base64,AAAA",
        branch: "main",
        title: "Fix",
        status: "working",
        settled: false,
        working: true,
        sortTs: 500,
      },
    ],
    allThreads: [
      {
        id: "t1",
        environmentId: "env1",
        projectId: "p1",
        projectName: "Alpha",
        projectIcon: "data:image/png;base64,AAAA",
        branch: "main",
        title: "Fix",
        status: "working",
        settled: false,
        working: true,
        sortTs: 500,
      },
      {
        id: "t2",
        environmentId: "env1",
        projectId: "p1",
        projectName: "Alpha",
        projectIcon: "data:image/png;base64,AAAA",
        branch: "feature/x",
        title: "Old task",
        status: "done",
        settled: true,
        working: false,
        sortTs: 200,
      },
      {
        id: "d1",
        draftId: "d1",
        isDraft: true,
        path: "/draft/d1",
        environmentId: "env1",
        projectId: "p2",
        projectName: "Beta",
        projectIcon: "🚀",
        branch: null,
        title: "New thread",
        status: "draft",
        hasDraftContent: true,
        sortTs: 400,
      },
    ],
  });

  assert.deepEqual(
    data.projects.map((p) => p.icon),
    ["data:image/png;base64,AAAA", "🚀", null],
  );
  assert.deepEqual(
    data.threads.map((t) => t.id),
    ["t1", "t2", "d1"],
  );
  assert.deepEqual(
    data.threads.map((t) => t.branch),
    ["main", "feature/x", null],
  );
  assert.deepEqual(
    data.threads.map((t) => t.projectIcon),
    ["data:image/png;base64,AAAA", "data:image/png;base64,AAAA", "🚀"],
  );
});

test("buildPaletteData falls back to threads when allThreads is not provided", () => {
  const data = buildPaletteData({
    threads: [
      {
        id: "t1",
        environmentId: "env1",
        projectId: "p1",
        projectName: "Alpha",
        title: "Only visible",
        sortTs: 1,
      },
    ],
  });
  assert.deepEqual(
    data.threads.map((t) => t.id),
    ["t1"],
  );
  assert.equal(data.threads[0].branch, null);
  assert.equal(data.threads[0].projectIcon, null);
});

test("buildDraftUrl and buildThreadUrl produce expected Ardia URLs", () => {
  assert.equal(
    buildDraftUrl(BASE, "abc", "env 1", "proj/2"),
    `${BASE}/draft/abc?ardia=1&env=env%201&project=proj%2F2`,
  );
  assert.equal(
    buildThreadUrl(BASE, { isDraft: true, draftId: "abc", environmentId: "e", projectId: "p" }),
    `${BASE}/draft/abc?ardia=1&env=e&project=p`,
  );
  assert.equal(
    buildThreadUrl(BASE, regular({ id: "t1", environmentId: "e" })),
    `${BASE}/e/t1?ardia=1`,
  );
});

test("palette actions focus T3 Code except pure clipboard actions", () => {
  for (const action of [
    "settings",
    "go-to-file",
    "search-project-contents",
    "triage",
    "add-project",
    "new-project",
    "pull-requests",
    "issues",
    "workflows",
    "usage",
    "project-settings",
    "restart-agent-session",
    "link-pull-request",
    "open-thread-pull-requests",
    "open-thread-subagents",
    "share-thread-with-guest",
    "settle-thread",
    "toggle-terminal",
    "toggle-diff",
  ]) {
    assert.equal(shouldFocusT3ForPaletteAction(action), true, action);
  }
  for (const action of [
    "copy-prompt-link",
    "copy-prompt-link-with-context",
    "copy-thread-link",
    "action:copy-thread-reference",
  ]) {
    assert.equal(shouldFocusT3ForPaletteAction(action), false, action);
  }
  assert.equal(shouldFocusT3ForPaletteAction("  Settings  "), true);
  assert.equal(shouldFocusT3ForPaletteAction(""), false);
  assert.equal(shouldFocusT3ForPaletteAction(null), false);
});

test("resolveT3TabFocus keeps an active T3 tab, else activates the most recent T3 tab", () => {
  const tabs = [
    { id: "t3-a", url: `${BASE}/env/t1?ardia=1` },
    { id: "ext", url: "https://example.com/" },
    { id: "settings", url: `${BASE}/settings?ardia=1` },
  ];

  assert.deepEqual(
    resolveT3TabFocus({ tabs, activeTabId: "t3-a", activeTabHistory: ["t3-a"], baseUrl: BASE }),
    { kind: "active", tabId: "t3-a" },
  );
  assert.deepEqual(
    resolveT3TabFocus({
      tabs,
      activeTabId: "ext",
      activeTabHistory: ["settings", "ext", "t3-a"],
      baseUrl: BASE,
    }),
    { kind: "activate", tabId: "settings" },
  );
  assert.deepEqual(
    resolveT3TabFocus({
      tabs,
      activeTabId: "ext",
      activeTabHistory: ["missing", "settings"],
      baseUrl: BASE,
    }),
    { kind: "activate", tabId: "settings" },
  );
  assert.deepEqual(
    resolveT3TabFocus({
      tabs,
      activeTabId: "ext",
      activeTabHistory: ["ext"],
      baseUrl: BASE,
    }),
    { kind: "activate", tabId: "t3-a" },
  );
  assert.deepEqual(
    resolveT3TabFocus({ tabs, activeTabId: "home", activeTabHistory: ["home"], baseUrl: BASE }),
    { kind: "activate", tabId: "t3-a" },
  );
});

test("resolveT3TabFocus asks to open a T3 tab when none exists", () => {
  const tabs = [
    { id: "ext", url: "https://example.com/" },
    { id: "other", url: "http://127.0.0.1:9999/" },
  ];
  assert.deepEqual(
    resolveT3TabFocus({
      tabs,
      activeTabId: "ext",
      activeTabHistory: ["ext", "other"],
      baseUrl: BASE,
    }),
    { kind: "open", tabId: null },
  );
  assert.deepEqual(resolveT3TabFocus({ tabs: [], activeTabId: null }), {
    kind: "open",
    tabId: null,
  });
});

test("splitScopedKey splits on the first colon so mcp: project IDs stay intact", () => {
  assert.deepEqual(
    splitScopedKey("52538709-998d-4d05-9140-d156a6dcc527:mcp:95b016f7-bb15-4a20-8c62-96394d89ff4c"),
    {
      environmentId: "52538709-998d-4d05-9140-d156a6dcc527",
      id: "mcp:95b016f7-bb15-4a20-8c62-96394d89ff4c",
    },
  );
  assert.equal(splitScopedKey("nocolon"), null);
  assert.equal(splitScopedKey(":leading"), null);
  assert.equal(splitScopedKey("trailing:"), null);
});

test("resolveNewThreadTargetFromBody handles projectKey with mcp: IDs, explicit null scratch, and activeProjectKey fallback", () => {
  const paletteData = {
    activeProjectKey: "env-1:mcp:proj-browser",
    projects: [
      {
        id: "mcp:proj-browser",
        environmentId: "env-1",
        title: "browser",
        isScratch: false,
        color: "blue",
        icon: "data:image/png;base64,BR",
      },
      {
        id: "mcp:proj-ai",
        environmentId: "env-1",
        title: "ai",
        isScratch: false,
        color: "pink",
        icon: "data:image/png;base64,AI",
      },
      {
        id: "scratch-1",
        environmentId: "env-1",
        title: "No project",
        isScratch: true,
        color: "gray",
        icon: null,
      },
    ],
  };

  assert.deepEqual(
    resolveNewThreadTargetFromBody({ projectKey: "env-1:mcp:proj-ai" }, paletteData),
    {
      environmentId: "env-1",
      projectId: "mcp:proj-ai",
      projectName: "ai",
      projectIcon: "data:image/png;base64,AI",
      projectColor: "pink",
      projectScratch: false,
    },
  );

  assert.deepEqual(
    resolveNewThreadTargetFromBody({ projectKey: null }, paletteData),
    {
      environmentId: "env-1",
      projectId: "scratch-1",
      projectName: "No project",
      projectIcon: null,
      projectColor: "gray",
      projectScratch: true,
    },
  );

  assert.deepEqual(
    resolveNewThreadTargetFromBody({}, paletteData),
    {
      environmentId: "env-1",
      projectId: "mcp:proj-browser",
      projectName: "browser",
      projectIcon: "data:image/png;base64,BR",
      projectColor: "blue",
      projectScratch: false,
    },
  );
});

test("resolveFocusThreadPath resolves path, draftId, or environmentId+threadId", () => {
  assert.equal(resolveFocusThreadPath({ path: "/env/t1" }), "/env/t1");
  assert.equal(resolveFocusThreadPath({ path: "env/t1" }), "/env/t1");
  assert.equal(resolveFocusThreadPath({ draftId: "d-1" }), "/draft/d-1");
  assert.equal(
    resolveFocusThreadPath({ environmentId: "env-1", threadId: "t-2" }),
    "/env-1/t-2",
  );
  assert.equal(resolveFocusThreadPath({}), "");
});
