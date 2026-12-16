/**
 * 配置快照导入/导出冒烟（add-cosmos-config-import-export 1.5 / spec cosmos-config-transfer）：
 *  - 导出组装保真（三节恒在、`paths` 恒排除、`model` / `warpPlan.bars` 原样）；
 *  - 导出自检：漂移值拒绝（D7）、悬空 `warpPlan` 拒绝（可回放保证）；
 *  - 形状门拒绝集：非法 JSON / kind / version / sections / 未知节 / 节形状；
 *  - 导入归一化：重复名整节拒绝、替换后视图交叉校验（含缺 `buttons` 节场景）、`paths` 忽略；
 *  - 模型目录裁决三场景（模型缺失、等级漂移、目录不可达）+ 键序稳定断言；
 *  - 控制器：导出 → 预览 → 一次 `writeSections`（缺席节 null）→ 报告；CAS 冲突保留预览；
 *    通道不可写 / 无多节能力的降级；取消零写入；
 *  - settings-ui / client / settings-seam 源锚点（入口、两段式确认、注入面、词典 zh/en）。
 * 运行：node test/config-transfer-smoke.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CONFIG_SNAPSHOT_KIND,
  CONFIG_SNAPSHOT_VERSION,
  CONFIG_TRANSFER_SECTIONS,
  ConfigTransferError,
  adjudicateModelBindings,
  buildConfigSnapshot,
  buildImportPatch,
  createConfigTransferController,
  interpolateTemplate,
  normalizeSnapshotSections,
  parseConfigSnapshot,
  snapshotCountsOf,
  snapshotFilename
} from "../src/config-transfer.mjs";

const FIXED = Date.UTC(2026, 11, 5, 4, 5, 6);

/** 目录桩：anthropic/opus 带 low·high 两级；deepseek/chat 无等级元数据。 */
const CATALOG = {
  status: "ready",
  groups: [
    {
      id: "anthropic",
      name: "Anthropic",
      models: [
        { id: "opus", name: "Opus", reasoning: { efforts: [{ id: "low" }, { id: "high" }] } },
        { id: "haiku", name: "Haiku", reasoning: { efforts: [] } }
      ]
    },
    { id: "deepseek", name: "DeepSeek", models: [{ id: "chat", name: "Chat" }] }
  ]
};

const button = (over = {}) => ({ name: "审查", prompt: "请审查", autoSend: true, newSession: true, ...over });
const snapshotText = (sections) => JSON.stringify({
  kind: CONFIG_SNAPSHOT_KIND,
  version: CONFIG_SNAPSHOT_VERSION,
  exportedAt: new Date(FIXED).toISOString(),
  sections
});

/* ── 1. 导出组装保真（spec「导出内容保真」） ── */
{
  const value = {
    buttons: [button({ model: { provider: "anthropic", model: "opus", reasoningEffort: "high" } })],
    constellationButtons: [{ name: "星座A", prompt: "星座提示词", autoSend: false, newSession: true }],
    warpPlan: { bars: [{ name: "审查", rule: "queue" }] },
    paths: { openspecPath: "C:\\openspec", cosmosSpecDir: "C:\\cosmos-spec" }
  };
  const snap = buildConfigSnapshot(value, FIXED);
  assert.equal(snap.kind, CONFIG_SNAPSHOT_KIND, "kind 固定");
  assert.equal(snap.version, CONFIG_SNAPSHOT_VERSION, "version 固定 1");
  assert.equal(snap.exportedAt, new Date(FIXED).toISOString(), "exportedAt = 导出时刻 ISO");
  assert.deepEqual(Object.keys(snap.sections), ["buttons", "constellationButtons", "warpPlan"], "三节恒输出且顺序固定");
  assert.deepEqual(snap.sections.buttons, [{
    name: "审查",
    prompt: "请审查",
    autoSend: true,
    newSession: true,
    model: { provider: "anthropic", model: "opus", reasoningEffort: "high" }
  }], "按钮保真（model 原样保留）");
  assert.deepEqual(snap.sections.constellationButtons, [
    { name: "星座A", prompt: "星座提示词", autoSend: false, newSession: true }
  ], "星座动作保真");
  assert.deepEqual(snap.sections.warpPlan, { bars: [{ name: "审查", rule: "queue" }] }, "曲率计划保真（bar 顺序/rule 原样）");
  assert.equal("paths" in snap.sections, false, "paths 恒排除");
  assert.equal(JSON.stringify(snap).includes("openspecPath"), false, "导出文本不含机器路径");
  /* 下载文本可回放：parse → normalize 逐字段一致。 */
  const roundTrip = normalizeSnapshotSections(parseConfigSnapshot(JSON.stringify(snap)).sections);
  assert.deepEqual(roundTrip, snap.sections, "导出文本可被导入链路原样解析");
}

/* ── 2. 空配置导出（spec「空配置导出」） ── */
{
  const snap = buildConfigSnapshot({}, FIXED);
  assert.deepEqual(snap.sections, { buttons: [], constellationButtons: [], warpPlan: { bars: [] } }, "空配置三节仍存在");
  const snapNull = buildConfigSnapshot(null, FIXED);
  assert.deepEqual(snapNull.sections, { buttons: [], constellationButtons: [], warpPlan: { bars: [] } }, "value 缺席按空配置");
}

/* ── 3. 漂移配置拒绝导出（spec「漂移配置拒绝导出」/ design D7） ── */
{
  assert.throws(
    () => buildConfigSnapshot({ buttons: [button({ preState: "bogus" })] }, FIXED),
    (error) => error instanceof ConfigTransferError && error.code === "drift",
    "枚举外 preState → 拒绝导出（drift）"
  );
  assert.throws(
    () => buildConfigSnapshot({ buttons: [button({ shortcut: "KeyZ" })] }, FIXED),
    (error) => error instanceof ConfigTransferError && error.code === "drift",
    "池外 shortcut → 拒绝导出（drift）"
  );
  assert.throws(
    () => buildConfigSnapshot({ buttons: [button({ team: "yes" })] }, FIXED),
    (error) => error instanceof ConfigTransferError && error.code === "drift",
    "非布尔 team → 拒绝导出（drift）"
  );
  /* 悬空曲率计划同样不可回放 → 拒绝导出（导出/导入同款交叉校验）。 */
  assert.throws(
    () => buildConfigSnapshot({ buttons: [button()], warpPlan: { bars: [{ name: "归档" }] } }, FIXED),
    (error) => error instanceof ConfigTransferError && error.code === "dangling-warp-plan" && error.bar === "归档",
    "悬空 warpPlan → 拒绝导出（附条名）"
  );
}

/* ── 4. 文件名与模板插值 ── */
{
  assert.equal(snapshotFilename(new Date(2026, 11, 5)), "dsh-v-cosmos-config-20261205.json", "文件名 = 本地 yyyymmdd");
  assert.equal(snapshotFilename(new Date(2026, 0, 9)), "dsh-v-cosmos-config-20260109.json", "月/日补零");
  assert.equal(interpolateTemplate("a {x} b {y}", { x: 1 }), "a 1 b {y}", "占位替换（未提供原样保留）");
  assert.equal(interpolateTemplate(null, { x: 1 }), "", "空模板安全");
}

/* ── 5. 形状门拒绝集（spec「导入形状门与归一化」） ── */
{
  const codeOf = (fn) => {
    try {
      fn();
      return "ok";
    } catch (error) {
      assert.ok(error instanceof ConfigTransferError, "形状门只抛 ConfigTransferError");
      return error.code;
    }
  };
  assert.equal(codeOf(() => parseConfigSnapshot("{not json")), "invalid-json", "非法 JSON");
  assert.equal(codeOf(() => parseConfigSnapshot("[]")), "invalid-kind", "非对象根");
  assert.equal(codeOf(() => parseConfigSnapshot(JSON.stringify({ kind: "other", version: 1, sections: {} }))), "invalid-kind", "kind 不符");
  assert.equal(codeOf(() => parseConfigSnapshot(JSON.stringify({ kind: CONFIG_SNAPSHOT_KIND, version: 2, sections: {} }))), "invalid-version", "版本不符");
  assert.equal(codeOf(() => parseConfigSnapshot(JSON.stringify({ kind: CONFIG_SNAPSHOT_KIND, version: "1", sections: {} }))), "invalid-version", "版本类型不符（不隐式转换）");
  assert.equal(codeOf(() => parseConfigSnapshot(JSON.stringify({ kind: CONFIG_SNAPSHOT_KIND, version: 1 }))), "invalid-sections", "sections 缺席");
  assert.equal(codeOf(() => parseConfigSnapshot(JSON.stringify({ kind: CONFIG_SNAPSHOT_KIND, version: 1, sections: [] }))), "invalid-sections", "sections 非对象");
  assert.equal(
    codeOf(() => parseConfigSnapshot(snapshotText({ buttons: [], buttonz: [] }))),
    "unknown-section",
    "未知节拒绝（防节名笔误静默清空）"
  );
  assert.equal(
    codeOf(() => parseConfigSnapshot(snapshotText({ buttons: { buttons: [] } }))),
    "invalid-sections",
    "数组节形状非法"
  );
  assert.equal(
    codeOf(() => parseConfigSnapshot(snapshotText({ warpPlan: [] }))),
    "invalid-sections",
    "warpPlan 必须是对象"
  );
  /* paths 是唯一允许出现但被忽略的键。 */
  const withPaths = parseConfigSnapshot(snapshotText({ buttons: [], paths: { openspecPath: "C:\\x" } }));
  assert.deepEqual(Object.keys(withPaths.sections), ["buttons", "paths"], "paths 通过形状门");
  assert.deepEqual(normalizeSnapshotSections(withPaths.sections), { buttons: [] }, "paths 不参与归一化/写入");
}

/* ── 6. 导入归一化与替换后视图交叉校验（design D3b） ── */
{
  assert.throws(
    () => normalizeSnapshotSections({ buttons: [button(), button()] }),
    (error) => error.code === "invalid-section" && error.section === "buttons" && /duplicated/.test(error.message),
    "重复名整节拒绝"
  );
  assert.throws(
    () => normalizeSnapshotSections({ warpPlan: { bars: [{ name: "审查" }] } }),
    (error) => error.code === "dangling-warp-plan",
    "缺 buttons 节 + 非空 warpPlan → 替换后视图为空集 → 拒绝"
  );
  assert.throws(
    () => normalizeSnapshotSections({ buttons: [{ name: "a", prompt: "p", newSession: false }] }),
    (error) => error.code === "invalid-section" && /newSession/.test(error.message),
    "严格归一化与保存路径同款（newSession 非法拒绝）"
  );
  const normalized = normalizeSnapshotSections({
    buttons: [button(), button({ name: "归档", prompt: "归档" })],
    warpPlan: { bars: [{ name: "审查" }, { name: "归档", rule: "queue" }] }
  });
  assert.deepEqual(normalized.warpPlan, { bars: [{ name: "审查" }, { name: "归档", rule: "queue" }] }, "bar 命中替换后按钮名集");
  const absent = normalizeSnapshotSections({ buttons: null, warpPlan: { bars: [] }, constellationButtons: null });
  assert.deepEqual(absent, { warpPlan: { bars: [] } }, "null 节 = 缺席（导入侧按 null unset）");
  assert.deepEqual(Object.keys(normalizeSnapshotSections({})), [], "空快照 → 空载荷（三节全清）");
}

/* ── 7. 模型目录裁决三场景 + 键序稳定（spec「导入期模型目录裁决与回退」/ D6b） ── */
{
  const bound = (model, over = {}) => button({
    model,
    preState: "created",
    shortcut: "Digit1",
    ...over
  });
  const sections = {
    buttons: [
      bound({ provider: "anthropic", model: "opus", reasoningEffort: "high" }), // 合法
      bound({ provider: "nope", model: "ghost" }, { name: "缺失" }), // 模型缺失
      bound({ provider: "anthropic", model: "opus", reasoningEffort: "max" }, { name: "等级漂移" }),
      button({ name: "无绑定" })
    ],
    constellationButtons: [
      { name: "星座缺失", prompt: "p", autoSend: false, newSession: true, model: { provider: "nope", model: "ghost" } }
    ]
  };
  const normalized = normalizeSnapshotSections(sections);
  const { sections: adjudicated, report } = adjudicateModelBindings(normalized, CATALOG);
  assert.equal(report.degraded, false, "目录 ready → 非降级");
  /* 合法绑定原样（同引用）保留。 */
  assert.equal(adjudicated.buttons[0], normalized.buttons[0], "合法绑定条目原样保留（零改写）");
  /* 模型缺失 → 删 model 键，其余键序逐字不变。 */
  assert.deepEqual(Object.keys(adjudicated.buttons[1]), ["name", "prompt", "autoSend", "newSession", "preState", "shortcut"], "删 model 不重排其余键");
  assert.equal("model" in adjudicated.buttons[1], false, "模型缺失 → 绑定删除（跟随会话语义）");
  /* 等级漂移 → 仅删等级键、保留模型。 */
  assert.deepEqual(adjudicated.buttons[2].model, { provider: "anthropic", model: "opus" }, "等级漂移仅删 reasoningEffort");
  assert.deepEqual(Object.keys(adjudicated.buttons[2]), ["name", "prompt", "autoSend", "newSession", "model", "preState", "shortcut"], "model 键位不变");
  assert.deepEqual(Object.keys(adjudicated.buttons[2].model), ["provider", "model"], "模型键序 provider → model");
  /* 报告：逐条明细（列表名 / 按钮名 / 原绑定）。 */
  assert.equal(report.modelFallbacks.length, 2, "模型回退计数（提案 + 星座）");
  assert.deepEqual(report.modelFallbacks.map((item) => [item.list, item.name, item.provider + "/" + item.model]), [
    ["buttons", "缺失", "nope/ghost"],
    ["constellationButtons", "星座缺失", "nope/ghost"]
  ], "模型回退明细");
  assert.equal(report.levelFallbacks.length, 1, "等级回退计数");
  assert.deepEqual(
    { list: report.levelFallbacks[0].list, name: report.levelFallbacks[0].name, effort: report.levelFallbacks[0].reasoningEffort },
    { list: "buttons", name: "等级漂移", effort: "max" },
    "等级回退明细"
  );
  /* 目录不可达：原样返回 + degraded（不静默改写）。 */
  for (const catalog of [null, { status: "error", groups: [] }, { status: "loading", groups: [] }]) {
    const result = adjudicateModelBindings(normalized, catalog);
    assert.equal(result.report.degraded, true, "目录非 ready → degraded");
    assert.equal(result.sections, normalized, "目录非 ready → 三节原样返回（同引用）");
    assert.deepEqual(result.report.modelFallbacks, [], "降级不产出回退明细");
  }
  /* 目录 ready 但空表：全部绑定回退（合法绑定也失去目录依据）。 */
  const emptyCatalog = adjudicateModelBindings(normalized, { status: "ready", groups: [] });
  assert.equal(emptyCatalog.report.modelFallbacks.length, 4, "空目录 → 全部模型绑定回退");
  /* 无等级元数据的模型：任何已存等级都漂移。 */
  const noEffort = adjudicateModelBindings(
    normalizeSnapshotSections({ buttons: [bound({ provider: "deepseek", model: "chat", reasoningEffort: "high" })] }),
    CATALOG
  );
  assert.deepEqual(noEffort.sections.buttons[0].model, { provider: "deepseek", model: "chat" }, "等级表为空 → 删等级键");
  assert.equal(noEffort.report.levelFallbacks.length, 1, "计入等级回退");
}

/* ── 8. 条数 / 导入补丁 ── */
{
  assert.deepEqual(
    snapshotCountsOf({ buttons: [1, 2], constellationButtons: [1], warpPlan: { bars: [{ name: "a" }] } }),
    { buttons: 2, constellationButtons: 1, bars: 1 },
    "三节条数"
  );
  assert.deepEqual(snapshotCountsOf({}), { buttons: 0, constellationButtons: 0, bars: 0 }, "缺失节计 0");
  assert.deepEqual(
    buildImportPatch({ buttons: [button()], warpPlan: { bars: [{ name: "审查" }] } }),
    { buttons: [button()], constellationButtons: null, warpPlan: { bars: [{ name: "审查" }] } },
    "补丁三节恒携带（缺席 = null unset）"
  );
  assert.deepEqual(CONFIG_TRANSFER_SECTIONS, ["buttons", "constellationButtons", "warpPlan"], "传输节顺序");
}

/* ── 9. 控制器：导出 / 预览 / 一次 CAS 写入 / 冲突 / 降级 / 取消 ── */
function transferScope(options = {}) {
  const listeners = new Set();
  const calls = [];
  let state = {
    status: options.status ?? "ready",
    value: options.value ?? {
      buttons: [button()],
      constellationButtons: [],
      warpPlan: { bars: [] }
    },
    writable: options.writable !== false,
    revision: 1
  };
  const emit = () => {
    for (const listener of [...listeners]) listener();
  };
  const scope = {
    calls,
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: async () => {
      throw new Error("single-section set MUST NOT be used for import");
    },
    unset: async () => {
      throw new Error("single-section unset MUST NOT be used for import");
    }
  };
  if (options.sections !== false) {
    scope.supportsWriteSections = () => true;
    scope.refresh = async () => {
      calls.push({ op: "refresh" });
    };
    scope.writeSections = async (sections) => {
      calls.push({ op: "writeSections", baseRevision: state.revision, sections });
      if (options.failWriteOnce === true && calls.filter((call) => call.op === "writeSections").length === 1) {
        state = { ...state, revision: state.revision + 1 };
        emit();
        throw new Error("dsh-v-cosmos: settings save conflict (revision changed elsewhere)");
      }
      state = { ...state, revision: state.revision + 1 };
      emit();
    };
  }
  return scope;
}

function transferController(scope, options = {}) {
  const notices = [];
  const face = createConfigTransferController({
    getScope: () => scope,
    getCatalog: () => (options.catalog === undefined ? CATALOG : options.catalog),
    notify: (text, isError) => notices.push({ text, isError }),
    summarizeImport: ({ counts, report }) => `imported:${counts.buttons}/${counts.constellationButtons}/${counts.bars}/${report.modelFallbacks.length}/${report.levelFallbacks.length}`,
    now: () => FIXED
  });
  return { face, notices };
}

/* 9a. 导出 → 预览 → 确认：一次 writeSections，缺席节 null。 */
{
  const scope = transferScope();
  const { face, notices } = transferController(scope);
  assert.equal(face.getSnapshot().canExport, true, "可写通道 → 导出可用");
  const exported = face.exportSnapshot();
  assert.equal(exported.ok, true, "导出成功");
  assert.match(exported.filename, /^dsh-v-cosmos-config-\d{8}\.json$/, "导出文件名");
  const parsed = JSON.parse(exported.text);
  assert.equal(parsed.kind, CONFIG_SNAPSHOT_KIND, "导出文本 kind");
  assert.deepEqual(parsed.sections, { buttons: [button()], constellationButtons: [], warpPlan: { bars: [] } }, "导出 = 当前生效值");

  /* 只含 buttons 节的快照：预览显示将清空两节。 */
  const prepared = await face.prepareImport(JSON.stringify({
    kind: CONFIG_SNAPSHOT_KIND,
    version: 1,
    sections: { buttons: [button({ name: "新按钮" })] }
  }));
  assert.equal(prepared.ok, true, "形状门通过");
  const state = face.getSnapshot();
  assert.equal(state.phase, "preview", "进入预览（确认前零写入）");
  assert.deepEqual(state.preview.counts, { buttons: 1, constellationButtons: 0, bars: 0 }, "预览条数");
  assert.deepEqual(state.preview.cleared, ["constellationButtons", "warpPlan"], "预览将清空的节");
  assert.deepEqual(scope.calls, [], "确认前零写入、零刷新");

  const confirmed = await face.confirmImport();
  assert.equal(confirmed.ok, true, "确认写入成功");
  assert.deepEqual(scope.calls.map((call) => call.op), ["refresh", "writeSections"], "先刷新 revision、再一次 CAS 写入");
  assert.equal(scope.calls[1].baseRevision, 1, "以导入前取得的 baseRevision 写入");
  assert.deepEqual(scope.calls[1].sections, {
    buttons: [button({ name: "新按钮" })],
    constellationButtons: null,
    warpPlan: null
  }, "整份替换：缺席节以 null unset");
  assert.equal(notices.length, 1, "成功 toast 一次");
  assert.equal(notices[0].isError, false, "成功 toast 非错误基调");
  assert.equal(notices[0].text, "imported:1/0/0/0/0", "toast 汇报条数与回退计数");
  assert.deepEqual(face.getSnapshot().lastResult.counts, { buttons: 1, constellationButtons: 0, bars: 0 }, "结果报告留存");
  assert.equal(face.getSnapshot().phase, "idle", "写入后回到空闲态");
  assert.equal(face.getSnapshot().preview, null, "预览清空");
}

/* 9b. 漂移导出失败 / 不可写降级 / 无多节能力降级。 */
{
  const scope = transferScope({ value: { buttons: [button({ preState: "bogus" })] } });
  const { face } = transferController(scope);
  const outcome = face.exportSnapshot();
  assert.equal(outcome.ok, false, "漂移值拒绝导出");
  assert.equal(face.getSnapshot().error.code, "drift", "错误码 drift（UI 提示先修复）");
  assert.equal(scope.calls.length, 0, "导出零写入");

  const readonly = transferScope({ writable: false });
  const readonlyFace = transferController(readonly).face;
  assert.equal(readonlyFace.getSnapshot().canExport, false, "只读通道 → 导出不可用（降级占位）");
  assert.equal(readonlyFace.exportSnapshot().ok, false, "只读导出被拒绝");
  assert.equal(readonlyFace.getSnapshot().error.code, "not-writable", "错误码 not-writable");

  const legacy = transferScope({ sections: false });
  const legacyFace = transferController(legacy).face;
  assert.equal(legacyFace.getSnapshot().canImport, false, "无多节原子写入 → 导入不可用（仅导出）");
  assert.equal(legacyFace.getSnapshot().supportsSections, false, "能力判据如实宣告");
  await legacyFace.prepareImport(snapshotText({ buttons: [] }));
  const blocked = await legacyFace.confirmImport();
  assert.equal(blocked.ok, false, "无能力通道确认被拒");
  assert.equal(blocked.error.code, "not-supported", "错误码 not-supported");
  assert.equal(legacy.calls.length, 0, "未执行任何写入");

  /* 首取未归（loading）：入口禁用 + 导出被拒（初始 writable 尚不可信）。 */
  const loading = transferScope({ status: "loading" });
  const loadingFace = transferController(loading).face;
  assert.equal(loadingFace.getSnapshot().canExport, false, "读取中 → 导出禁用");
  assert.equal(loadingFace.getSnapshot().canImport, false, "读取中 → 导入禁用");
  assert.equal(loadingFace.exportSnapshot().ok, false, "读取中导出被拒");
  assert.equal(loadingFace.getSnapshot().error.code, "unavailable", "错误码 unavailable");
}

/* 9c. CAS 冲突：预览与文件保留，重试成功。 */
{
  const scope = transferScope({ failWriteOnce: true });
  const { face } = transferController(scope);
  await face.prepareImport(snapshotText({ buttons: [button({ name: "冲突后重试" })] }));
  const first = await face.confirmImport();
  assert.equal(first.ok, false, "第一次写入冲突");
  assert.equal(first.error.code, "conflict", "409 归一为 conflict");
  assert.equal(face.getSnapshot().phase, "preview", "冲突后保留预览（文件选择保留可重试）");
  assert.ok(face.getSnapshot().preview !== null, "预览仍在");
  const second = await face.confirmImport();
  assert.equal(second.ok, true, "重试成功");
  assert.equal(face.getSnapshot().error, null, "成功后错误清除");
}

/* 9d. 目录不可达：预览标 degraded，原样写入。 */
{
  const scope = transferScope();
  const { face } = transferController(scope, { catalog: { status: "error", groups: [] } });
  const sections = { buttons: [button({ model: { provider: "nope", model: "ghost" } })] };
  await face.prepareImport(snapshotText(sections));
  const state = face.getSnapshot();
  assert.equal(state.preview.report.degraded, true, "目录不可达 → degraded 预览提示");
  assert.deepEqual(state.preview.report.modelFallbacks, [], "未裁决（零回退明细）");
  await face.confirmImport();
  const written = scope.calls.find((call) => call.op === "writeSections").sections;
  assert.deepEqual(written.buttons[0].model, { provider: "nope", model: "ghost" }, "原样导入（不静默改写）");
}

/* 9e. 取消 / 坏快照 / 预览细节 / 销毁。 */
{
  const scope = transferScope();
  const { face } = transferController(scope);
  const invalid = await face.prepareImport("{oops");
  assert.equal(invalid.ok, false, "非法 JSON 拒绝");
  assert.equal(face.getSnapshot().error.code, "invalid-json", "错误码 invalid-json");
  assert.equal(face.getSnapshot().phase, "idle", "失败不进入预览");
  await face.prepareImport(snapshotText({ buttons: [] }));
  assert.equal(face.cancelImport(), true, "取消成功");
  assert.equal(face.getSnapshot().preview, null, "取消清预览");
  assert.equal(face.getSnapshot().phase, "idle", "取消回空闲");
  assert.equal(scope.calls.length, 0, "取消零写入（零副作用）");
  assert.equal(await face.confirmImport().then((result) => result.ok), false, "无预览时确认被拒（no-preview）");

  /* 销毁后订阅不再触发（不抛错即可）。 */
  let notifications = 0;
  face.subscribe(() => {
    notifications += 1;
  });
  face.dispose();
  scope.getSnapshot();
  assert.equal(notifications, 0, "销毁后不再发布");
}

/* ── 10. UI / 接线源锚点（settings-ui · client · settings-seam） ── */
{
  const settingsUi = readFileSync(new URL("../src/settings-ui.jsx", import.meta.url), "utf8");
  assert.ok(settingsUi.includes("export function CosmosConfigTransferSection"), "配置快照区组件存在");
  for (const anchor of [
    'data-plugin-anchor="dsh-v-cosmos:settings-general-transfer"',
    'data-action="export"',
    'data-action="import"',
    'data-action="confirm"',
    'data-action="cancel"',
    'data-role="transfer-file"',
    'type="file"',
    'accept=".json,application/json"',
    "data-transfer-unavailable",
    "data-transfer-error",
    "data-transfer-fallback"
  ]) {
    assert.ok(settingsUi.includes(anchor), "settings-ui 源锚点：" + anchor);
  }
  assert.ok(
    settingsUi.includes("<CosmosConfigTransferSection t={t} transfer={props.transfer ?? null} />"),
    "通用页签挂载配置快照区"
  );
  const client = readFileSync(new URL("../src/client.jsx", import.meta.url), "utf8");
  assert.ok(client.includes("createConfigTransferController({"), "client 创建传输控制器");
  assert.ok(client.includes("transfer: transferFace"), "通用页签注入 transfer face");
  assert.ok(client.includes("transferFace.dispose()"), "fiber 卸载释放传输 face");
  assert.ok(client.includes("getCatalog: () => modelsStore.getSnapshot().catalog"), "模型裁决读共享目录桥");
  assert.equal(
    (client.match(/"cosmos\.settings\.configTransferImported":/g) ?? []).length,
    2,
    "成功报告词典键中英双语登记"
  );
  const seam = readFileSync(new URL("../src/settings-seam.mjs", import.meta.url), "utf8");
  assert.ok(seam.includes("writeSections: (sections) => write(sections)"), "API 通道暴露多节一次 CAS 写入");
  assert.ok(seam.includes("supportsWriteSections"), "活动作用域宣告多节写入能力");
  assert.ok(seam.includes("refresh: () => readSnapshot().then(settle)"), "API 通道支持导入前刷新 revision");
}

console.log("config-transfer-smoke: all assertions passed");
