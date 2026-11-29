/**
 * 跨提案依赖调度门控冒烟（second-add-cross-proposal-dependency-gating 4.1 / 4.2；
 * warp-direct-bypass-dependency-gate 2.1–2.6 改写）：
 *
 *  - A. 门控纯逻辑（dep-gate.mjs）：deps 快照归一 / 达标子句 / 等待原因推导；
 *  - B. 曲率侧（warp-scheduler + warp-store）：依赖子句仅对 `rule: "queue"` 条目作用——
 *       queue 等待保持置灰、直航条目旁路（复查点亮 / 点火复验不 skipped）、反向索引
 *       唤醒（等待者面缩小至 queue 条目）、前置失败等修复、转投与点火的防御复验
 *       （skipped + 原因）、重启对账重建索引；
 *  - C. 脉冲侧（queue-scheduler + queue-store）：让位扫描（链式倒序 [b,c,a] → 执行序
 *       a,b,c）、无关条目不连坐、全等待闲置态与重扫、条目模型零改动（无 deps 字段）；
 *  - D. 宿主接线（index.mjs apply + 真路由）：附着 deps 定格、/warp「等待依赖」子态仅
 *       对 queue 条目呈现（直航条目旁路且不呈子态）、入队预警不拒绝、前置 failed →
 *       等修复原因、依赖会话收尾沿整体驱动重扫与转投；
 *  - E. 呈现投影与词典（3.1–3.3）：面板徽标（含直航条目无等待依赖子态的禁止性断言）。
 *
 * 运行：node test/dependency-gating-smoke.mjs
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apply } from "../src/index.mjs";
import { createWarpScheduler } from "../src/warp-scheduler.mjs";
import {
  createWarpStore,
  publicWarpEntryOf,
  warpDependencyWaitersOf
} from "../src/warp-store.mjs";
import { createQueueStore, publicEntryOf } from "../src/queue-store.mjs";
import { createQueueScheduler } from "../src/queue-scheduler.mjs";
import { projectQueuePanel, projectWarpPanel } from "../src/panel.mjs";
import {
  DEPENDENCY_DRIFT_REASON,
  DEPENDENCY_WAIT_REASONS,
  dependencyVerdictOf,
  dependencyWaitOf,
  depsSnapshotOf,
  normalizeDeps,
  repairReasonOf
} from "../src/dep-gate.mjs";

const flush = async () => {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
};
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

let clock = 1000;
const nextClock = () => {
  clock += 10;
  return clock;
};

/* ────────────────────────────────────────────────────────────────────────────
 * A. 门控纯逻辑
 * ──────────────────────────────────────────────────────────────────────────── */

{
  assert.deepEqual(normalizeDeps(null), [], "缺失 → 空依赖（无守卫）");
  assert.deepEqual(normalizeDeps("x"), [], "非数组 → 空依赖");
  assert.deepEqual(normalizeDeps([{ slug: "a", state: "bogus" }]), [], "状态枚举外 → 整份丢弃");
  assert.deepEqual(
    normalizeDeps([{ slug: "a", state: "reviewed" }, { slug: "a", state: "executed" }]),
    [],
    "同 slug 重复 → 整份丢弃（normalizeRequires 契约）"
  );
  assert.deepEqual(
    normalizeDeps([{ slug: "b", state: "executed" }, { slug: "a", state: "reviewed" }]),
    [{ slug: "b", state: "executed" }, { slug: "a", state: "reviewed" }],
    "合法快照保序透传"
  );

  assert.deepEqual(
    depsSnapshotOf([
      { slug: "b", state: "executed", source: "derived" },
      { slug: "a", state: "reviewed", source: "declared" },
      { slug: "a", state: "executed", source: "declared" },
      { slug: "", state: "executed" },
      { slug: "c", state: "proto" }
    ]),
    [{ slug: "a", state: "reviewed" }, { slug: "b", state: "executed" }],
    "生效依赖 → 持久快照（去 source / 去重 / 码点序 / 非法丢弃）"
  );

  const observation = {
    active: [{ slug: "one-add-x", state: "reviewed" }, { slug: "two-add-y", state: "created" }],
    archiveNames: ["2026-01-old-add-z"]
  };
  const waiting = dependencyVerdictOf(observation, [{ slug: "one-add-x", state: "executed" }]);
  assert.equal(waiting.satisfied, false, "状态序未达 → 不达标");
  assert.deepEqual(waiting.first, { slug: "one-add-x", state: "executed" }, "首项透出");
  assert.equal(
    dependencyVerdictOf(observation, [{ slug: "one-add-x", state: "reviewed" }]).satisfied,
    true,
    "后继闭包：reviewed ≥ reviewed 达标"
  );
  assert.equal(
    dependencyVerdictOf(observation, [{ slug: "old-add-z", state: "executed" }]).satisfied,
    true,
    "归档探测（-<slug> 后缀）视为达标"
  );
  assert.equal(
    dependencyVerdictOf({ active: [{ slug: "proto-only", state: "proto" }], archiveNames: [] }, [
      { slug: "proto-only", state: "created" }
    ]).satisfied,
    false,
    "proto（未点燃）判不达标"
  );
  assert.deepEqual(dependencyVerdictOf(observation, []), { satisfied: true, unsatisfied: [], first: null }, "无依赖恒达标");

  assert.equal(repairReasonOf(["queued", "failed"]), DEPENDENCY_WAIT_REASONS.repair, "前置 failed → 等修复");
  assert.equal(repairReasonOf(["skipped"]), DEPENDENCY_WAIT_REASONS.repair, "前置 skipped → 等修复");
  assert.equal(repairReasonOf(["queued", "executing"]), null, "正常推进 → 无原因");

  const waitPlain = dependencyWaitOf(observation, [{ slug: "one-add-x", state: "executed" }]);
  assert.deepEqual(waitPlain, { dep: "one-add-x" }, "等待呈现：首个未达标项、无原因");
  const waitRepair = dependencyWaitOf(observation, [{ slug: "one-add-x", state: "executed" }], ["failed"]);
  assert.deepEqual(waitRepair, { dep: "one-add-x", reason: "repair" }, "等待呈现：等修复原因");
  assert.equal(dependencyWaitOf(observation, [{ slug: "one-add-x", state: "reviewed" }]), null, "达标 → 无等待");
}

/* ────────────────────────────────────────────────────────────────────────────
 * B. 曲率侧
 * ──────────────────────────────────────────────────────────────────────────── */

/** 曲率夹具（全注入面直测：假定时器 / 无 fs / 共享会话态桩）。 */
function makeWarpFixture(gate) {
  let id = 0;
  const store = createWarpStore({
    filePath: "C:/virtual/warp.json",
    read: () => null,
    write: () => {},
    now: () => clock,
    idFactory: () => "w-" + (++id)
  });
  const calls = { deliver: [], transfer: [], changes: 0, notify: [] };
  const sessionStates = new Map();
  const timers = [];
  const scheduler = createWarpScheduler({
    store,
    gate,
    deliver: async (entry) => {
      calls.deliver.push(entry);
      return { ok: true, sessionId: "s-" + entry.id };
    },
    transfer: async (entry) => {
      calls.transfer.push(entry);
      return { ok: true };
    },
    readSession: async () => ({ ok: true, running: false, waiting: false }),
    readSessionState: (sessionId) => sessionStates.get(sessionId) ?? null,
    onChange: () => {
      calls.changes += 1;
    },
    notify: (message, isError) => calls.notify.push({ message, isError }),
    now: () => clock,
    setTimeout: (fn, ms) => {
      const timer = { fn, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimeout: (timer) => {
      if (timer) timer.cleared = true;
    },
    firstBusyWindowMs: 5000,
    stopGraceMs: 50
  });
  return { store, scheduler, calls, timers, sessionStates };
}

/** 附着一组条目（默认 proposal 目标）。 */
function attachWarp(store, targetKey, entries, options = {}) {
  const now = nextClock();
  return store.attach({
    wsId: options.wsId ?? "ws1",
    targetKey,
    targetKind: options.targetKind ?? "proposal",
    targetLabel: targetKey,
    proposalDir: "C:/ws/openspec/changes/" + targetKey,
    deps: options.deps,
    entries,
    now
  });
}

const applyButton = (name = "Apply") => ({ button: { name, prompt: "执行 " + name }, rule: "direct" });
const queueButton = (name = "Apply") => ({ button: { name, prompt: "执行 " + name }, rule: "queue" });

/**
 * 门控桩：与生产 `warpGate` 同口径（warp-direct-bypass-dependency-gate D1）——依赖子句
 * 仅对 `rule: "queue"` 条目求值；直航条目一律旁路（显式声明与推导一刀切）。
 */
function warpGateOf(observation) {
  return (entry) => (entry.rule === "queue"
    ? (dependencyVerdictOf(observation, entry.deps).satisfied
      ? { ok: true }
      : { ok: false, reason: DEPENDENCY_DRIFT_REASON })
    : { ok: true });
}

/* B1. 门控等待（queue）：依赖未达标 → 保持置灰 + 呈现子态；反向索引命中后收尾沿唤醒 */
{
  const observation = { active: [{ slug: "one-add-x", state: "reviewed" }], archiveNames: [] };
  const fx = makeWarpFixture(warpGateOf(observation));
  const attached = attachWarp(fx.store, "two-add-y", [queueButton()], {
    deps: [{ slug: "one-add-x", state: "executed" }]
  });
  assert.equal(attached.ok, true, "附着力成功");
  assert.deepEqual(
    attached.entries[0].deps,
    [{ slug: "one-add-x", state: "executed" }],
    "deps 快照随条目持久化（附着时刻定格；queue / direct 一视同仁 = 存而不用）"
  );
  fx.scheduler.reviewTarget("ws1", "two-add-y");
  await flush();
  const grayed = fx.store.warp("ws1").entries[0];
  assert.equal(grayed.state, "grayed", "queue 条目依赖未达标 → 复查不点亮，保持置灰");
  assert.equal(fx.calls.deliver.length, 0, "未进入点火调度");
  assert.equal(fx.calls.transfer.length, 0, "未达标不转投");

  const projected = publicWarpEntryOf(grayed, null, dependencyWaitOf(observation, grayed.deps, []));
  assert.equal(projected.subState, "waiting-dependency", "grayed queue 条目呈「等待依赖」子态");
  assert.equal(projected.waiting?.dep, "one-add-x", "等待依赖目标名透出（首个未达标项）");
  assert.equal("reason" in (projected.waiting ?? {}), false, "正常等待无原因");

  /* 反向索引：依赖提案 slug → 等待目标集合（等待者面仅 queue 条目）。 */
  const waiters = warpDependencyWaitersOf(fx.store.doc).get("ws1\u0000one-add-x");
  assert.deepEqual(waiters, [{ wsId: "ws1", targetKey: "two-add-y" }], "反向索引命中等待目标");

  /* 依赖会话收尾沿：依赖提案达标 → 追加触发等待目标复查 → 点亮并转投脉冲队列。 */
  observation.active[0].state = "executed";
  for (const waiter of waiters) fx.scheduler.onTaskSettled(waiter.wsId, waiter.targetKey);
  await flush();
  assert.equal(fx.calls.transfer.length, 1, "依赖达标 + 收尾沿 → 点亮并转投一次");
  assert.equal(fx.calls.transfer[0].targetKey, "two-add-y", "转投的是等待条目");
  assert.equal(fx.store.warp("ws1").entries.length, 0, "转投落定即出队（曲率侧零跟踪）");
  fx.scheduler.dispose();
}

/* B2. 前置失败：queue 等待者保持置灰 + 等修复原因；修复后经触发沿唤醒 */
{
  const observation = { active: [{ slug: "one-add-x", state: "reviewed" }], archiveNames: [] };
  const fx = makeWarpFixture(warpGateOf(observation));
  attachWarp(fx.store, "two-add-y", [queueButton()], { deps: [{ slug: "one-add-x", state: "executed" }] });
  fx.scheduler.reviewTarget("ws1", "two-add-y");
  await flush();
  const grayed = fx.store.warp("ws1").entries[0];
  assert.equal(grayed.state, "grayed", "前置失败 → 等待者不联动标失败、不静默推进");
  const wait = dependencyWaitOf(observation, grayed.deps, ["failed"]);
  assert.deepEqual(wait, { dep: "one-add-x", reason: "repair" }, "透出等修复原因");
  const projected = publicWarpEntryOf(grayed, null, wait);
  assert.equal(projected.subState, "waiting-dependency", "等待依赖子态保留");

  /* 前置修复（重试成功收尾 / 手动完成）→ 同一触发沿唤醒 */
  observation.active[0].state = "executed";
  fx.scheduler.onTaskSettled("ws1", "two-add-y");
  await flush();
  assert.equal(fx.calls.transfer.length, 1, "修复后点亮并转投");
  fx.scheduler.dispose();
}

/* B3. 直航旁路：依赖未达标 → 复查点亮 ready、点火复验不标 skipped（直航路径无 dependency-drift） */
{
  const observation = { active: [{ slug: "one-add-x", state: "reviewed" }], archiveNames: [] };
  const fx = makeWarpFixture(warpGateOf(observation));
  attachWarp(fx.store, "two-add-y", [applyButton()], { deps: [{ slug: "one-add-x", state: "executed" }] });
  /* 暂停点火：隔离复查侧结论——直航条目依赖未达标也直接点亮 ready（不置灰等待）。 */
  fx.store.setPaused({ wsId: "ws1", paused: true });
  fx.scheduler.reviewTarget("ws1", "two-add-y");
  await flush();
  const lit = fx.store.warp("ws1").entries[0];
  assert.equal(lit.state, "ready", "直航条目依赖未达标 → 复查即点亮 ready（旁路）");
  assert.equal(
    dependencyVerdictOf(observation, lit.deps).satisfied,
    false,
    "前提：deps 快照确实未达标（旁路而非依赖达标）"
  );
  assert.deepEqual(
    lit.deps,
    [{ slug: "one-add-x", state: "executed" }],
    "deps 快照仍在册（存而不用：不清理、不特判）"
  );
  assert.equal(
    warpDependencyWaitersOf(fx.store.doc).get("ws1\u0000one-add-x"),
    undefined,
    "直航条目不构成依赖等待者（反向索引不收录）"
  );

  /* 继续点火：执行时刻复验共用同一谓词 → 照常投递，不标 skipped。 */
  fx.store.setPaused({ wsId: "ws1", paused: false });
  fx.scheduler.kick("ws1");
  await flush();
  const direct = fx.store.warp("ws1").entries[0];
  assert.equal(direct.state, "executing", "直航条目点火复验旁路依赖 → 照常投递执行");
  assert.equal(direct.reason, undefined, "点火复验不标 skipped（无 dependency-drift 原因码）");
  assert.equal(fx.calls.deliver.length, 1, "照常发起投递");
  assert.equal(fx.calls.transfer.length, 0, "直航不转投");
  fx.scheduler.dispose();
}

/* B4. 通用 skipped 覆盖（前置漂移原因）：点火防御复验不过 → skipped + 原因码透出 */
{
  let calls = 0;
  const gate = () => {
    calls += 1;
    return calls === 1 ? { ok: true } : { ok: false, reason: "prestate-drift" };
  };
  const fx = makeWarpFixture(gate);
  attachWarp(fx.store, "two-add-y", [applyButton()]);
  fx.scheduler.reviewTarget("ws1", "two-add-y");
  await flush();
  const skipped = fx.store.warp("ws1").entries[0];
  assert.equal(skipped.state, "skipped", "点火复验不过 → skipped 残留（通用路径仍可达）");
  assert.equal(skipped.reason, "prestate-drift", "原因码 = prestate-drift（非依赖口径）");
  assert.ok(String(skipped.message).includes("前置状态"), "前置状态原因透出");
  assert.equal(fx.calls.deliver.length, 0, "未发起投递");
  fx.scheduler.dispose();
}

/* B5. 转投防御复验（queue）：ready 后转投复验发现依赖未达标 → skipped（不转入脉冲队列） */
{
  let calls = 0;
  const gate = () => {
    calls += 1;
    return calls === 1 ? { ok: true } : { ok: false, reason: DEPENDENCY_DRIFT_REASON };
  };
  const fx = makeWarpFixture(gate);
  attachWarp(fx.store, "two-add-y", [queueButton()], { deps: [{ slug: "one-add-x", state: "executed" }] });
  fx.scheduler.reviewTarget("ws1", "two-add-y");
  await flush();
  const skipped = fx.store.warp("ws1").entries[0];
  assert.equal(skipped.state, "skipped", "转投复验不过 → skipped 残留");
  assert.equal(skipped.reason, DEPENDENCY_DRIFT_REASON, "原因码 = dependency-drift");
  assert.ok(String(skipped.message).includes("依赖"), "依赖原因透出");
  assert.equal(fx.calls.transfer.length, 0, "未转入脉冲队列");
  fx.scheduler.dispose();
}

/* B6. 重启对账：deps 随条目回读 → 索引等价重建；等待者面缩小至 queue 条目 */
{
  let saved = null;
  const store = createWarpStore({
    filePath: "mem://warp",
    read: () => saved,
    write: (path, text) => {
      saved = text;
    },
    now: () => clock,
    idFactory: () => "w-" + Math.random().toString(16).slice(2)
  });
  attachWarp(store, "two-add-y", [queueButton()], { deps: [{ slug: "one-add-x", state: "executed" }] });
  attachWarp(store, "three-add-z", [applyButton()], { deps: [{ slug: "one-add-x", state: "executed" }] });
  assert.equal(typeof saved, "string", "附着落盘");
  assert.ok(saved.includes("\"deps\""), "deps 快照入盘（直航条目同样存而不用）");
  const reloaded = createWarpStore({ filePath: "mem://warp", read: () => saved, write: () => {} });
  reloaded.load();
  const queueEntry = reloaded.warp("ws1").entries.find((entry) => entry.targetKey === "two-add-y");
  const directEntry = reloaded.warp("ws1").entries.find((entry) => entry.targetKey === "three-add-z");
  assert.deepEqual(queueEntry.deps, [{ slug: "one-add-x", state: "executed" }], "回读保留 queue 条目 deps 快照");
  assert.deepEqual(directEntry.deps, [{ slug: "one-add-x", state: "executed" }], "回读保留直航条目 deps 快照");
  assert.deepEqual(
    warpDependencyWaitersOf(reloaded.doc).get("ws1\u0000one-add-x"),
    [{ wsId: "ws1", targetKey: "two-add-y" }],
    "索引从 queue 条目 deps 重建；直航条目 deps 在册但不入索引"
  );
  /* 终态残留不参与等待（failed/skipped 不再唤醒） */
  reloaded.patch({ wsId: "ws1", entryId: queueEntry.id, patch: { state: "failed", reason: "turn-error" } });
  assert.equal(warpDependencyWaitersOf(reloaded.doc).get("ws1\u0000one-add-x"), undefined, "残留 queue 条目不入索引");
}

/* ────────────────────────────────────────────────────────────────────────────
 * C. 脉冲侧（让位扫描）
 * ──────────────────────────────────────────────────────────────────────────── */

const QUEUE_WS = "ws1";

/** 队列夹具：depsOf(proposalId) → 依赖 slug 清单；satisfied 集合驱动达标。 */
function makeQueueFixture(depsOf) {
  let seq = 0;
  const store = createQueueStore({
    filePath: "mem://queues",
    read: () => null,
    write: () => {},
    now: () => clock,
    idFactory: () => "q-" + (++seq)
  });
  const satisfied = new Set();
  const calls = [];
  const pending = [];
  const timers = [];
  const scheduler = createQueueScheduler({
    store,
    deliver: (entry) => new Promise((resolve) => {
      calls.push(entry);
      pending.push(resolve);
    }),
    readSession: async () => ({ ok: true, running: false, waiting: false }),
    reverify: async () => ({ ok: true }),
    depsSatisfied: (wsId, entry) => depsOf(entry.proposalId).every((slug) => satisfied.has(slug)),
    onChange: () => {},
    notify: () => {},
    now: () => clock,
    setTimeout: (fn, ms) => {
      const timer = { fn, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimeout: (timer) => {
      if (timer) timer.cleared = true;
    },
    firstBusyWindowMs: 5000,
    stopGraceMs: 50
  });
  const enqueue = (proposalId) => {
    const result = store.enqueue({
      wsId: QUEUE_WS,
      proposalId,
      proposalDir: "C:/ws/openspec/changes/" + proposalId,
      button: { name: "Apply", prompt: "apply " + proposalId }
    });
    assert.equal(result.ok, true, "入队 " + proposalId);
    return result.entry;
  };
  const resolveNext = async (value) => {
    const resolve = pending.shift();
    assert.ok(resolve, "没有待投递调用");
    resolve(value);
    await flush();
  };
  const complete = (sessionId) => {
    scheduler.onAgentStatus({ sessionId, status: "running" });
    scheduler.onSessionTurnEnd(sessionId, { kind: "completed" });
    scheduler.onAgentStatus({ sessionId, status: "idle" });
  };
  return { store, scheduler, calls, satisfied, enqueue, resolveNext, complete };
}

/* C1. 链式倒序 [b,c,a] → 执行序 a,b,c；存储顺序保持 FIFO */
{
  const deps = { "two-add-b": ["one-add-a"], "three-add-c": ["two-add-b"], "one-add-a": [] };
  const fx = makeQueueFixture((proposalId) => deps[proposalId] ?? []);
  const b = fx.enqueue("two-add-b");
  const c = fx.enqueue("three-add-c");
  const a = fx.enqueue("one-add-a");
  fx.scheduler.kick(QUEUE_WS);
  await flush();
  assert.equal(fx.calls.length, 1, "只启动一条");
  assert.equal(fx.calls[0].proposalId, "one-add-a", "让位扫描跳过 b、c，启动首个依赖达标的 a");
  assert.equal(fx.store.find(QUEUE_WS, b.id).state, "queued", "被跳条目保持 queued（不落残态）");
  assert.equal(fx.store.find(QUEUE_WS, c.id).state, "queued", "被跳条目保持 queued");
  assert.deepEqual(
    fx.store.queue(QUEUE_WS).entries.map((entry) => entry.proposalId),
    ["two-add-b", "three-add-c", "one-add-a"],
    "存储顺序（入队 FIFO）不变"
  );

  await fx.resolveNext({ ok: true, sessionId: "s-a" });
  fx.satisfied.add("one-add-a");
  fx.complete("s-a");
  await flush();
  assert.equal(fx.calls.at(-1).proposalId, "two-add-b", "a 完成后启动 b");
  await fx.resolveNext({ ok: true, sessionId: "s-b" });
  fx.satisfied.add("two-add-b");
  fx.complete("s-b");
  await flush();
  assert.equal(fx.calls.at(-1).proposalId, "three-add-c", "b 完成后启动 c（执行序 a→b→c）");
  assert.deepEqual(
    fx.store.queue(QUEUE_WS).entries.map((entry) => entry.proposalId),
    ["three-add-c"],
    "已完成条目出队，剩余顺序保持"
  );
  fx.scheduler.dispose();
}

/* C2. 无关条目不连坐 [x,b]（b 先入队） */
{
  const deps = { "two-add-b": ["one-add-a"] };
  const fx = makeQueueFixture((proposalId) => deps[proposalId] ?? []);
  const b = fx.enqueue("two-add-b");
  fx.enqueue("nine-add-x");
  fx.scheduler.kick(QUEUE_WS);
  await flush();
  assert.equal(fx.calls.length, 1, "启动一条");
  assert.equal(fx.calls[0].proposalId, "nine-add-x", "跳过等待依赖的 b，启动无依赖 x");
  assert.equal(fx.store.find(QUEUE_WS, b.id).state, "queued", "b 不被连坐（保持 queued）");
  fx.scheduler.dispose();
}

/* C3. 全等待闲置态与重扫（暂停标志恒不动；下一执行指示与扫描单点同源） */
{
  const deps = { "two-add-b": ["one-add-a"] };
  const fx = makeQueueFixture((proposalId) => deps[proposalId] ?? []);
  const b = fx.enqueue("two-add-b");
  fx.scheduler.kick(QUEUE_WS);
  await flush();
  assert.equal(fx.calls.length, 0, "全等待 → 不启动任何条目");
  assert.equal(fx.store.queue(QUEUE_WS).paused, false, "闲置态 MUST NOT 自动置暂停标志");
  assert.equal(fx.scheduler.nextExecutable(QUEUE_WS), null, "下一执行指示为空（全等待）");
  const projected = publicEntryOf(
    fx.store.find(QUEUE_WS, b.id),
    null,
    { dep: "one-add-a" }
  );
  assert.equal(projected.subState, "waiting-dependency", "queued 条目呈等待依赖子态");
  assert.equal("deps" in fx.store.find(QUEUE_WS, b.id), false, "条目模型零改动（无 deps 字段）");

  /* 依赖达标 + 整体重扫（关联会话收尾触发源驱动）→ 启动 */
  fx.satisfied.add("one-add-a");
  assert.equal(fx.scheduler.nextExecutable(QUEUE_WS)?.proposalId, "two-add-b", "重扫后下一执行 = b");
  fx.scheduler.kick(QUEUE_WS);
  await flush();
  assert.equal(fx.calls.length, 1, "达标后重扫启动 b");
  assert.equal(fx.calls[0].proposalId, "two-add-b", "启动的是 b");
  fx.scheduler.dispose();
}

/* ────────────────────────────────────────────────────────────────────────────
 * D. 宿主接线（真路由 + 真解析面）
 * ──────────────────────────────────────────────────────────────────────────── */

const cleanupDirs = [];
const tempDir = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanupDirs.push(dir);
  return dir;
};

const writeProposal = (changesDir, slug, state) => {
  const dir = join(changesDir, slug);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "tasks.md"), "- [ ] one\n- [ ] two");
  writeFileSync(join(dir, ".state.json"), JSON.stringify({ version: 1, state, setBy: "test", at: 1 }));
  return dir;
};

try {
  const wsRoot = tempDir("dsh-cosmos-dep-ws-");
  const changesDir = join(wsRoot, "openspec", "changes");
  const xDir = writeProposal(changesDir, "one-add-x", "created");
  writeProposal(changesDir, "two-add-y", "created");
  const workspaces = [{ id: "ws1", title: "WS One", path: wsRoot, sessionIds: [] }];
  const home = tempDir("dsh-cosmos-dep-home-");
  process.env.DSH_HOME = home;

  /* 关联预载（依赖提案的活动计数数据源：sess-x ↔ one-add-x）。 */
  mkdirSync(join(home, "storages"), { recursive: true });
  writeFileSync(join(home, "storages", "dsh-v-cosmos.json"), JSON.stringify({
    version: 1,
    entries: [{
      workspace: wsRoot,
      proposal: "one-add-x",
      sessionId: "sess-x",
      origin: "explicit",
      createdAt: 1,
      updatedAt: 1
    }]
  }, null, 2));
  /* 谱系台账预载：two-add-y 显式声明依赖 one-add-x(executed)。 */
  writeFileSync(join(home, "storages", "dsh-v-cosmos.birthlines.json"), JSON.stringify({
    version: 1,
    workspaces: {
      [wsRoot]: {
        lineages: [
          { slug: "one-add-x", embryoAt: 1, ignitedMs: 1 },
          { slug: "two-add-y", embryoAt: 1, ignitedMs: 2, requires: [{ slug: "one-add-x", state: "executed" }] }
        ],
        sightings: []
      }
    }
  }, null, 2));
  /* 队列预载：one-add-x 的 failed 残留（等待原因 = 等修复的推导输入）。 */
  writeFileSync(join(home, "storages", "dsh-v-cosmos.queues.json"), JSON.stringify({
    version: 1,
    queues: {
      ws1: {
        paused: false,
        pausedAt: 0,
        entries: [{
          id: "q-failed",
          wsId: "ws1",
          proposalId: "one-add-x",
          proposalDir: xDir,
          button: { name: "Apply", prompt: "apply one-add-x" },
          enqueuedAt: 1,
          state: "failed",
          stateAt: 1,
          reason: "turn-error",
          message: "回合错误"
        }]
      }
    }
  }, null, 2));

  /* 三动作条 = 三种门控形态（warp-direct-bypass-dependency-gate）：
     Apply 直航（依赖旁路，D2 直投执行）、ApplyQueue 转投（依赖等待呈现 + 收尾沿转投）、
     ApplyGated 直航 + preState 不匹配（非依赖原因置灰：等待子态禁止性断言）。 */
  const buttons = [
    { name: "Apply", prompt: "执行 Apply", autoSend: true },
    { name: "ApplyQueue", prompt: "执行 ApplyQueue", autoSend: true },
    { name: "ApplyGated", prompt: "执行 ApplyGated", preState: "executed" }
  ];
  const config = {
    buttons,
    warpPlan: {
      bars: [{ name: "Apply" }, { name: "ApplyQueue", rule: "queue" }, { name: "ApplyGated" }]
    }
  };

  let handler = null;
  const listeners = [];
  const sessionCalls = [];
  const sessionController = {
    async create(...args) {
      sessionCalls.push({ method: "create", args });
      return { sessionId: "sess-new" };
    },
    async selectModel() {
      return { selected: true };
    },
    async rename(args) {
      sessionCalls.push({ method: "rename", args });
      return { title: args?.[0]?.title ?? "", seq: 1 };
    },
    async prompt(...args) {
      sessionCalls.push({ method: "prompt", args });
      return { accepted: true };
    },
    async list() {
      return { items: [] };
    }
  };
  const ctx = {
    logger: { warn() {} },
    effect(fn) {
      return fn();
    },
    inject() {},
    on(event, listener, listenerOptions) {
      const record = { event, listener, listenerOptions };
      listeners.push(record);
      return () => {
        const index = listeners.indexOf(record);
        if (index >= 0) listeners.splice(index, 1);
      };
    },
    webServer: {
      register(definition) {
        handler = definition.handler;
        return () => {};
      }
    },
    workspaceRegistry: {
      list: () => workspaces,
      get archivedSessionIds() {
        return new Set();
      }
    },
    agents: { get: () => null },
    sessions: { get: () => null },
    sessionController,
    tools: null,
    listeners
  };
  apply(ctx, config, {});
  assert.ok(handler, "apply 注册了 API handler");

  const captureJson = () => {
    const state = { status: 0, body: null };
    state.res = {
      writeHead(status) {
        state.status = status;
      },
      write() {},
      end(chunk) {
        try {
          state.body = JSON.parse(String(chunk ?? ""));
        } catch {
          state.body = null;
        }
      },
      on() {}
    };
    return state;
  };
  const getJson = async (url) => {
    const state = captureJson();
    await handler({ method: "GET", url }, state.res);
    return state;
  };
  const postJson = async (path, body) => {
    const state = captureJson();
    const chunks = [Buffer.from(JSON.stringify(body ?? {}), "utf8")];
    await handler({
      method: "POST",
      url: "/api/dsh-v-cosmos" + path,
      async *[Symbol.asyncIterator]() {
        for (const chunk of chunks) yield chunk;
      }
    }, state.res);
    return state;
  };

  /* D1. 附着：deps 快照定格进条目（磁盘可见；直航条目同样入册「存而不用」） */
  const attached = await postJson("/warp/attach", { wsId: "ws1", targetKind: "proposal", targetKey: "two-add-y" });
  assert.equal(attached.status, 200, "附着 200");
  assert.equal(attached.body.ok, true, "附着 ok");
  const warpDoc = JSON.parse(readFileSync(join(home, "storages", "dsh-v-cosmos.warp.json"), "utf8"));
  assert.equal(warpDoc.warps.ws1.entries.length, 3, "计划三条动作条全部附着");
  assert.deepEqual(
    warpDoc.warps.ws1.entries.map((entry) => entry.rule),
    ["direct", "queue", "direct"],
    "分流规则快照（Apply / ApplyQueue / ApplyGated）"
  );
  for (const entry of warpDoc.warps.ws1.entries) {
    assert.deepEqual(
      entry.deps,
      [{ slug: "one-add-x", state: "executed" }],
      "附着时刻解析并定格 deps 快照（" + entry.button.name + "）"
    );
  }

  /* D2. /warp 呈现（真谓词 warpGate / warpWaitOf + 显式声明依赖）：
        - Apply（直航）→ 依赖旁路：复查点亮并投递执行，不呈等待子态；
        - ApplyQueue（转投）→ 置灰 + 等待依赖子态（前置 failed → 等修复原因）；
        - ApplyGated（直航 + preState 不匹配）→ 非依赖原因置灰，等待子态禁止。 */
  await sleep(20);
  const warpSnapshot = await getJson("/api/dsh-v-cosmos/warp");
  const warpSnapshotEntries = warpSnapshot.body.warp.warps.ws1.entries;
  const warpEntryOf = (buttonName) => warpSnapshotEntries.find((entry) => entry.buttonName === buttonName);

  const directEntry = warpEntryOf("Apply");
  assert.equal(directEntry.state, "executing", "直航条目旁路显式声明依赖 → 复查点亮并投递执行");
  assert.equal(directEntry.subState ?? null, null, "直航条目 MUST NOT 呈等待依赖子态");
  assert.equal(directEntry.waiting ?? null, null, "快照不带等待信息");
  assert.equal(directEntry.reason ?? null, null, "点火复验未标 skipped（直航路径无 dependency-drift）");

  const queueEntry = warpEntryOf("ApplyQueue");
  assert.equal(queueEntry.state, "grayed", "转投条目依赖未达标 → 置灰等待");
  assert.equal(queueEntry.subState, "waiting-dependency", "queue 条目呈等待依赖子态");
  assert.deepEqual(queueEntry.waiting, { dep: "one-add-x", reason: "repair" }, "等待目标 + 等修复原因");

  const gatedEntry = warpEntryOf("ApplyGated");
  assert.equal(gatedEntry.state, "grayed", "直航条目因前置状态不匹配置灰");
  assert.equal(gatedEntry.subState ?? null, null, "直航条目因非依赖原因置灰同样 MUST NOT 呈等待依赖子态");
  assert.equal(gatedEntry.waiting ?? null, null, "快照不带等待信息（呈现值域收窄）");

  /* D3. 入队预警：未达标仍允许入队（不拒绝、不落残态、条目模型零改动） */
  const enqueued = await postJson("/queue/enqueue", { wsId: "ws1", proposalId: "two-add-y", buttonName: "Apply" });
  assert.equal(enqueued.status, 200, "依赖未达标入队 200（不拒绝）");
  assert.equal(enqueued.body.ok, true, "入队成功");
  assert.deepEqual(enqueued.body.warning, { dependency: "one-add-x", requiredState: "executed" }, "预警信息透出");
  assert.equal(enqueued.body.entry.state, "queued", "落 queued（无残态）");
  assert.equal(enqueued.body.entry.subState, "waiting-dependency", "入队响应即带等待依赖子态");
  assert.deepEqual(enqueued.body.entry.waiting, { dep: "one-add-x", reason: "repair" }, "等待原因 = 等修复");

  /* D4. /queue 队列级呈现：闲置态（非暂停）+ 无下一执行 */
  const queueSnapshot = await getJson("/api/dsh-v-cosmos/queue");
  const queue = queueSnapshot.body.queue.queues.ws1;
  assert.equal(queue.paused, false, "闲置态不是暂停（暂停标志不动）");
  assert.equal(queue.idle, true, "全部等待依赖 → 闲置态");
  assert.equal(queue.nextExecution, null, "全等待 → 无下一执行指示");
  assert.equal(queue.entries.find((entry) => entry.proposalId === "two-add-y").state, "queued", "等待条目保持 queued");

  /* D5. 依赖会话收尾沿 → 整体重扫 → 依赖达标条目启动 */
  writeFileSync(join(xDir, ".state.json"), JSON.stringify({ version: 1, state: "executed", setBy: "test", at: 2 }));
  await sleep(450); // 观察快照 TTL 过期（下一帧读到当刻磁盘事实）
  const statusListener = listeners.find((record) => record.event === "agent/status");
  assert.ok(statusListener, "agent/status 监听已挂");
  statusListener.listener({ agent: { id: "sess-x" }, status: "running" });
  await sleep(5);
  statusListener.listener({ agent: { id: "sess-x" }, status: "idle" });
  await sleep(20);
  const afterSettle = await getJson("/api/dsh-v-cosmos/queue");
  const afterQueue = afterSettle.body.queue.queues.ws1;
  const started = afterQueue.entries.find((entry) => entry.proposalId === "two-add-y");
  assert.ok(
    started && (started.state === "executing" || started.state === "launching"),
    "依赖会话收尾沿唤醒 → 整体重扫启动达标条目（实际 " + started?.state + "）"
  );
  assert.equal(afterQueue.idle, false, "有可执行条目后闲置态解除");
  assert.equal(afterQueue.paused, false, "重扫不改变暂停标志");

  /* D6. 曲率等待者同批唤醒（反向索引）：转投条目达标 → 转投出队；直航条目全程无等待子态 */
  const warpAfter = await getJson("/api/dsh-v-cosmos/warp");
  const warpAfterEntries = warpAfter.body.warp.warps.ws1.entries;
  assert.equal(
    warpAfterEntries.some((entry) => entry.buttonName === "ApplyQueue"),
    false,
    "等待者经反向索引触发沿唤醒 → 依赖达标 → 转投落定即出队（曲率侧零跟踪）"
  );
  const directAfter = warpAfterEntries.find((entry) => entry.buttonName === "Apply");
  assert.equal(directAfter?.state, "executing", "直航条目执行不受依赖门控影响（旁路全程一致）");
  assert.equal(directAfter?.subState ?? null, null, "直航条目无等待依赖子态");
  const gatedAfter = warpAfterEntries.find((entry) => entry.buttonName === "ApplyGated");
  assert.equal(gatedAfter?.state, "grayed", "前置状态不匹配仍置灰");
  assert.equal(gatedAfter?.subState ?? null, null, "deps 未达标场景直航条目不呈等待依赖子态");
  assert.equal(
    warpAfterEntries.some((entry) => entry.subState === "waiting-dependency"),
    false,
    "等待依赖子态已消失"
  );
} finally {
  for (const dir of cleanupDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
}

/* ────────────────────────────────────────────────────────────────────────────
 * E. 呈现投影与词典（3.1–3.3）
 * ──────────────────────────────────────────────────────────────────────────── */

{
  const grayedEntry = {
    id: "w1",
    wsId: "ws1",
    targetKey: "two-add-y",
    targetKind: "proposal",
    targetLabel: "two-add-y",
    buttonName: "Apply",
    /* 等待依赖子态仅 queue 条目成立（warp-direct-bypass-dependency-gate）：夹具翻转为
       转投形态（D7 面板投影前提翻新）。 */
    rule: "queue",
    state: "grayed",
    subState: "waiting-dependency",
    waiting: { dep: "one-add-x", reason: "repair" },
    enqueuedAt: 1000
  };
  const warpPanel = projectWarpPanel({
    warp: { entries: [grayedEntry], counts: { total: 1 } },
    wsId: "ws1",
    now: 2000,
    waitLabels: { dependency: "等待依赖", repair: "等修复" }
  });
  const warpRow = warpPanel.rows[0];
  assert.equal(warpRow.badgeKey, "waiting-dependency", "曲率等待依赖徽标键");
  assert.equal(warpRow.badgeLabel, "等待依赖 one-add-x", "徽标文案 = 等待依赖 <前置提案名>");
  assert.equal(warpRow.waitingDep, "one-add-x", "等待目标透出");
  assert.equal(warpRow.waitingDetail, "等修复", "等待原因（等修复）行内可见");
  assert.ok(String(warpRow.rowTitle).includes("等修复"), "rowTitle 含等待原因");

  /* 直航 + 等待子态禁止（warp-direct-bypass-dependency-gate / spec「直航条目无等待依赖
     子态」）：服务端 `warpWaitOf` 对非 queue 条目恒 null（子态与等待字段不进快照），面板
     徽标由 `subState` 二次分派、MUST NOT 从 `waiting` 字段自行合成「等待依赖」。 */
  const directGrayed = {
    ...grayedEntry,
    id: "w1-direct",
    rule: "direct",
    waiting: { dep: "one-add-x" }
  };
  delete directGrayed.subState;
  const directPanel = projectWarpPanel({
    warp: { entries: [directGrayed], counts: { total: 1 } },
    wsId: "ws1",
    now: 2000,
    waitLabels: { dependency: "等待依赖", repair: "等修复" }
  });
  assert.equal(directPanel.rows[0].badgeKey, "grayed", "直航条目徽标为置灰");
  assert.notEqual(directPanel.rows[0].badgeKey, "waiting-dependency", "直航条目不呈等待依赖子态");

  const queuedEntry = {
    id: "q1",
    wsId: "ws1",
    proposalId: "two-add-y",
    buttonName: "Apply",
    state: "queued",
    subState: "waiting-dependency",
    waiting: { dep: "one-add-x" },
    enqueuedAt: 1000
  };
  const queuePanel = projectQueuePanel({
    queue: {
      paused: false,
      counts: { total: 1, queued: 1, launching: 0, executing: 0, failed: 0, skipped: 0, active: 1 },
      entries: [queuedEntry],
      nextExecution: { proposalId: "two-add-y", buttonName: "Apply" },
      idle: true
    },
    wsId: "ws1",
    now: 2000,
    waitLabels: { dependency: "等待依赖", repair: "等修复" }
  });
  assert.equal(queuePanel.rows[0].badgeKey, "waiting-dependency", "脉冲等待依赖徽标键");
  assert.equal(queuePanel.rows[0].badgeLabel, "等待依赖 one-add-x", "脉冲条目徽标文案");
  assert.equal(queuePanel.rows[0].waitingDetail, null, "正常等待无原因（零布局）");
  assert.equal(queuePanel.idle, true, "闲置态透传");
  assert.deepEqual(queuePanel.nextExecution, { proposalId: "two-add-y", buttonName: "Apply" }, "下一执行指示透传");

  /* 词典增量（zh / en 各一份，无残留重复）+ 组件与 CSS 钩子存在性。 */
  const clientSource = readFileSync(new URL("../src/client.jsx", import.meta.url), "utf8");
  for (const [key, zh, en] of [
    ["cosmos.queue.waitDep", "等待依赖", "Waiting for"],
    ["cosmos.queue.waitRepair", "等修复", "awaiting fix"],
    ["cosmos.queue.idle", "全部等待依赖", "All waiting on dependencies"],
    ["cosmos.queue.nextExecution", "下一执行", "Next"],
    ["cosmos.queue.depWarning", "依赖 {dep} 未达标，该条目将在队列中等待", "Dependency {dep} is not satisfied; this entry will wait in the queue"]
  ]) {
    assert.ok(clientSource.includes("\"" + key + "\": \"" + zh + "\""), `zh 词典增量 ${key}`);
    assert.ok(clientSource.includes("\"" + key + "\": \"" + en + "\""), `en 词典增量 ${key}`);
    assert.equal(
      clientSource.split("\"" + key + "\"").length - 1,
      3,
      `词典键 ${key} 恰为 zh + en + 一处使用（无残留重复）`
    );
  }
  assert.ok(clientSource.includes("data-cosmos-queue-idle"), "闲置态标识挂载点");
  assert.ok(clientSource.includes("data-cosmos-queue-next"), "下一执行指示挂载点");
  assert.ok(clientSource.includes("data-badge=waiting-dependency"), "等待依赖徽标样式钩子");
  assert.ok(clientSource.includes("data-cosmos-warp-wait-reason"), "曲率等待原因行挂载点");
  assert.ok(clientSource.includes("data-cosmos-queue-wait-reason"), "脉冲等待原因行挂载点");
}

console.log("dependency-gating-smoke: all assertions passed");
