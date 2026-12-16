/**
 * 配置快照端到端回放（add-cosmos-config-import-export 4.2 的自动化口径）：
 * 以**真实 configstore**（临时目录 + 真锁/备份轮转/CAS）跑
 * 「导出 → 改动配置 → 导入回放逐字段一致」与模型回退三场景：
 *  1. 模型缺失 → 导入条目无 `model` 键（跟随会话）；
 *  2. 等级漂移 → 仅删 `reasoningEffort`、保留模型；
 *  3. 目录不可达 → 原样导入（不静默改写）。
 * 另断言：`paths` 节导入前后不变、文件缺席节以 null unset（清空）、
 * 陈旧 baseRevision 的 CAS 写入被拒绝（存储不变）。
 *
 * 真机走查项（浏览器内点击导出/导入、下载文件名、toast 文案）见 walkthrough.md 的交接清单。
 * 运行：node test/config-transfer-e2e.mjs
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConfigStore } from "../src/configstore.mjs";
import {
  CONFIG_SNAPSHOT_KIND,
  adjudicateModelBindings,
  buildConfigSnapshot,
  buildImportPatch,
  normalizeSnapshotSections,
  parseConfigSnapshot
} from "../src/config-transfer.mjs";

const CATALOG = {
  status: "ready",
  groups: [
    {
      id: "anthropic",
      name: "Anthropic",
      models: [{ id: "opus", name: "Opus", reasoning: { efforts: [{ id: "low" }, { id: "high" }] } }]
    }
  ]
};

const BASE_VIEW = {
  buttons: [],
  constellationButtons: [],
  paths: { openspecPath: null, cosmosSpecDir: null },
  warpPlan: { bars: [] }
};

/** 临时存储夹具（每个场景独立目录，避免锁/备份互相干扰）。 */
function withStore(run) {
  const dir = mkdtempSync(join(tmpdir(), "cosmos-config-transfer-"));
  const store = createConfigStore({ filePath: join(dir, "dsh-v-cosmos.config.json"), home: dir });
  return Promise.resolve()
    .then(() => run(store))
    .finally(() => {
      rmSync(dir, { recursive: true, force: true });
    });
}

/** 快照文件文本（与设置页下载同形：pretty JSON + 末尾换行）。 */
const snapshotTextOf = (value) => `${JSON.stringify(buildConfigSnapshot(value, Date.UTC(2026, 11, 5)), null, 2)}\n`;

/** 导入链路（与设置页 face 同源：形状门 → 严格归一化 → 模型裁决 → 补丁）。 */
function importPlanOf(text, catalog) {
  const parsed = parseConfigSnapshot(text);
  const normalized = normalizeSnapshotSections(parsed.sections);
  const adjudicated = adjudicateModelBindings(normalized, catalog);
  return { patch: buildImportPatch(adjudicated.sections), report: adjudicated.report, sections: adjudicated.sections };
}

/* ── 1. 导出 → 改动配置 → 导入回放：三节逐字段一致，paths 不受影响 ── */
await withStore(async (store) => {
  const initialButtons = [
    {
      name: "审查",
      prompt: "请审查",
      autoSend: true,
      newSession: true,
      model: { provider: "anthropic", model: "opus", reasoningEffort: "high" },
      preState: "created",
      shortcut: "Digit1"
    },
    { name: "总结", prompt: "请总结", autoSend: false, newSession: true }
  ];
  await store.writeSections({
    baseRevision: 0,
    sections: {
      buttons: initialButtons,
      constellationButtons: [{ name: "星座A", prompt: "星座提示词", autoSend: false, newSession: true }],
      warpPlan: { bars: [{ name: "审查" }, { name: "总结", rule: "queue" }] },
      paths: { openspecPath: "C:\\orig-openspec", cosmosSpecDir: null }
    }
  });
  const exported = store.snapshot(BASE_VIEW).value;
  const text = snapshotTextOf(exported);
  assert.equal(JSON.parse(text).sections.paths, undefined, "导出文本不含 paths 节");
  assert.deepEqual(
    JSON.parse(text).sections.buttons,
    initialButtons,
    "导出 = 生效值（model / preState / shortcut 保真）"
  );

  /* 改动配置：按钮整节替换 + 路径改成另一台机器的值。 */
  await store.writeSections({
    baseRevision: store.revision(),
    sections: {
      buttons: [{ name: "别的", prompt: "x", autoSend: false, newSession: true }],
      paths: { openspecPath: "D:\\host-new", cosmosSpecDir: "D:\\cosmos-spec" }
    }
  });
  const pathsBeforeImport = store.snapshot(BASE_VIEW).value.paths;
  assert.deepEqual(pathsBeforeImport, { openspecPath: "D:\\host-new", cosmosSpecDir: "D:\\cosmos-spec" }, "改动已落盘");

  /* 导入回放：一次 CAS 整份替换。 */
  const plan = importPlanOf(text, CATALOG);
  assert.deepEqual(plan.report, { degraded: false, modelFallbacks: [], levelFallbacks: [] }, "有效目录下绑定全部命中");
  await store.writeSections({ baseRevision: store.revision(), sections: plan.patch });
  const replayed = store.snapshot(BASE_VIEW).value;
  assert.deepEqual(replayed.buttons, JSON.parse(text).sections.buttons, "回放：buttons 逐字段一致");
  assert.deepEqual(replayed.constellationButtons, JSON.parse(text).sections.constellationButtons, "回放：constellationButtons 逐字段一致");
  assert.deepEqual(replayed.warpPlan, JSON.parse(text).sections.warpPlan, "回放：warpPlan 逐字段一致");
  assert.deepEqual(replayed.paths, pathsBeforeImport, "paths 节导入前后不变");

  /* 缺节快照：缺席节以 null unset（清空），paths 仍不受影响。 */
  const partial = JSON.stringify({
    kind: CONFIG_SNAPSHOT_KIND,
    version: 1,
    sections: { buttons: [{ name: "仅按钮", prompt: "p", autoSend: true, newSession: true }] }
  });
  const partialPlan = importPlanOf(partial, CATALOG);
  assert.deepEqual(
    Object.keys(partialPlan.patch).sort(),
    ["buttons", "constellationButtons", "warpPlan"],
    "补丁三节恒携带"
  );
  assert.equal(partialPlan.patch.constellationButtons, null, "缺席节 = null unset");
  assert.equal(partialPlan.patch.warpPlan, null, "缺席节 = null unset（曲率计划）");
  await store.writeSections({ baseRevision: store.revision(), sections: partialPlan.patch });
  const cleared = store.snapshot(BASE_VIEW).value;
  assert.deepEqual(cleared.constellationButtons, [], "星座动作被清空（null unset → 回落空）");
  assert.deepEqual(cleared.warpPlan, { bars: [] }, "曲率计划被清空");
  assert.deepEqual(cleared.paths, pathsBeforeImport, "paths 仍不受影响");

  /* CAS 冲突：陈旧 revision 的写入被拒绝，存储不变。 */
  const staleRevision = store.revision();
  await store.writeSections({ baseRevision: staleRevision, sections: { buttons: [] } });
  const beforeConflict = store.snapshot(BASE_VIEW).value;
  await assert.rejects(
    store.writeSections({ baseRevision: staleRevision, sections: { buttons: [{ name: "迟到", prompt: "p", autoSend: false, newSession: true }] } }),
    (error) => error?.code === "conflict",
    "陈旧 baseRevision → CAS conflict"
  );
  assert.deepEqual(store.snapshot(BASE_VIEW).value, beforeConflict, "冲突写入零落地");
});

/* ── 2. 模型回退三场景（真实存储 + 真实归一化） ── */
await withStore(async (store) => {
  const value = {
    buttons: [
      { name: "缺模型", prompt: "p", autoSend: false, newSession: true, model: { provider: "nope", model: "ghost", reasoningEffort: "high" } },
      { name: "等级漂移", prompt: "p", autoSend: false, newSession: true, model: { provider: "anthropic", model: "opus", reasoningEffort: "max" } }
    ]
  };
  const text = snapshotTextOf(value);
  const plan = importPlanOf(text, CATALOG);
  assert.equal(plan.report.modelFallbacks.length, 1, "场景①：模型缺失计入回退");
  assert.equal(plan.report.levelFallbacks.length, 1, "场景②：等级漂移计入回退");
  assert.equal("model" in plan.sections.buttons[0], false, "场景①：导入条目无 model 键（跟随会话）");
  assert.deepEqual(plan.sections.buttons[1].model, { provider: "anthropic", model: "opus" }, "场景②：保留 provider/model、无 reasoningEffort");
  /* 键序稳定（客户端 JSON.stringify 草稿比较依赖）。 */
  assert.deepEqual(Object.keys(plan.sections.buttons[0]), ["name", "prompt", "autoSend", "newSession"], "删键不重排");
  assert.deepEqual(Object.keys(plan.sections.buttons[1]), ["name", "prompt", "autoSend", "newSession", "model"], "保留键位");

  await store.writeSections({ baseRevision: 0, sections: plan.patch });
  const written = store.snapshot(BASE_VIEW).value.buttons;
  assert.equal("model" in written[0], false, "落盘：模型缺失 → 无绑定（执行链路零改动）");
  assert.deepEqual(written[1].model, { provider: "anthropic", model: "opus" }, "落盘：等级漂移 → 仅删等级键");

  /* 场景③：目录不可达 → 原样导入 + degraded。 */
  const degradedPlan = importPlanOf(snapshotTextOf({
    buttons: [{ name: "原样", prompt: "p", autoSend: false, newSession: true, model: { provider: "nope", model: "ghost" } }]
  }), null);
  assert.equal(degradedPlan.report.degraded, true, "场景③：目录不可达 → degraded 标记");
  assert.deepEqual(degradedPlan.sections.buttons[0].model, { provider: "nope", model: "ghost" }, "场景③：绑定原样保留");
  await store.writeSections({ baseRevision: store.revision(), sections: degradedPlan.patch });
  assert.deepEqual(
    store.snapshot(BASE_VIEW).value.buttons[0].model,
    { provider: "nope", model: "ghost" },
    "落盘：目录不可达 → 原样导入（不静默改写）"
  );
});

console.log("config-transfer-e2e: all assertions passed");
