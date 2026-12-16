/**
 * 配置快照导入/导出（add-cosmos-config-import-export 1.1–1.4 / spec cosmos-config-transfer
 * 「配置快照导出」「导入形状门与归一化」「导入整份替换」「导入期模型目录裁决与回退」）。
 *
 * 独立纯逻辑模块（零 DOM、零 node 内建、零 React）：
 *  - 导出组装：生效值三节（`buttons` / `constellationButtons` / `warpPlan`）→ 自描述快照
 *    `{ kind, version, exportedAt, sections }`；`paths` 机器特定绝对路径**恒排除**；
 *  - 导出自检：以导入同款严格归一化（无读面容错）+ 替换后视图 `warpPlan → buttons`
 *    交叉校验，含漂移值 / 悬空引用 → 拒绝导出（design D7 / 保真纪律：不静默剥除改写）；
 *  - 导入形状门：JSON 解析 + `kind` / `version` / `sections` 白名单门；`paths` 键忽略
 *    （不参与校验、不参与写入）；未知节拒绝（版本门外的节名一律视为坏快照）；
 *  - 导入归一化：三节走保存路径同款严格归一化（重复名 / 超上限 / 非法形状整节拒绝），
 *    随后按**替换后视图**做 `warpPlan → buttons` 交叉校验（design D3b：快照含 `buttons`
 *    节 → 该节校验后名单；缺席节 → 空集，因为导入将 unset 清空——与宿主保存面
 *    「patch 无键 = 保留」口径不同，MUST NOT 直接复用其对照集合）；
 *  - 模型目录裁决（design D4/D6b）：`provider/model` 不在目录 → 删该条 `model` 键（语义 =
 *    「跟随会话（默认）」）；在目录但 `reasoningEffort` 不在该模型等级表 → 仅删等级键；
 *    目录非 ready → 原样返回并标 `degraded`；删键 MUST NOT 重排其余键（客户端
 *    `JSON.stringify` 草稿比较依赖键序稳定）；
 *  - 控制器：导出（自检 + 文件名 + 文本）、导入两段式（`prepareImport` 预览 → 确认后
 *    一次 `writeSections` CAS 整份替换；文件缺席节以 `null` unset）、失败保留预览可重试。
 *
 * 测试：test/config-transfer-smoke.mjs 直测纯函数与控制器（fake scope）；
 * test/config-transfer-e2e.mjs 以真实 configstore 跑「导出 → 改动 → 导入回放」端到端。
 */

import { normalizeButtons } from "./buttons.mjs";
import { normalizeConstButtons } from "./const-buttons.mjs";
import { catalogOptions } from "./model-catalog.mjs";
import { normalizeWarpPlan } from "./warp-plan.mjs";

/** 快照形状标识（`kind` 形状门；任意 JSON 误导入的第一道门）。 */
export const CONFIG_SNAPSHOT_KIND = "dsh-v-cosmos.config";
/** 快照形状版本（`version` 形状门；不支持版本一律拒绝，不猜语义）。 */
export const CONFIG_SNAPSHOT_VERSION = 1;
/** 参与传输的节（顺序即快照字段顺序）：`paths` 机器特定绝对路径恒排除。 */
export const CONFIG_TRANSFER_SECTIONS = Object.freeze(["buttons", "constellationButtons", "warpPlan"]);

/** 各节严格归一化器（与宿主保存路径同款：重复名 / 超上限 / 非法形状整节拒绝）。 */
const SECTION_NORMALIZERS = Object.freeze({
  buttons: (raw) => normalizeButtons(raw),
  constellationButtons: (raw) => normalizeConstButtons(raw),
  warpPlan: (raw) => normalizeWarpPlan(raw)
});

/** 各节空形态（导出三节恒输出；缺失节按空值补齐）。 */
const EMPTY_SECTIONS = Object.freeze({
  buttons: () => [],
  constellationButtons: () => [],
  warpPlan: () => ({ bars: [] })
});

/**
 * 传输语义错误：`code` 是稳定分类（UI 词典按 code 映射文案），`detail` 是诊断原文
 * （TypeError 的英文原因等，供预览/错误行附注），`section` / `bar` 是可选的定位信息。
 */
export class ConfigTransferError extends Error {
  /**
   * @param {string} code 稳定错误分类
   * @param {string} message 诊断原文
   * @param {{section?: string, bar?: string}} [extra] 定位信息
   */
  constructor(code, message, extra = {}) {
    super(message);
    this.name = "ConfigTransferError";
    this.code = code;
    if (typeof extra?.section === "string" && extra.section) this.section = extra.section;
    if (typeof extra?.bar === "string" && extra.bar) this.bar = extra.bar;
  }
}

/** 词典模板插值（`{name}` → vars.name；未提供的占位原样保留，便于暴露漏键）。 */
export function interpolateTemplate(template, vars = {}) {
  return String(template ?? "").replace(/\{([A-Za-z0-9_]+)\}/g, (match, name) => (
    vars !== null && typeof vars === "object" && name in vars ? String(vars[name]) : match
  ));
}

/** 快照文件名（本地日期 `dsh-v-cosmos-config-<yyyymmdd>.json`；design D1 的下载名）。 */
export function snapshotFilename(date = new Date()) {
  const value = date instanceof Date && Number.isFinite(date.getTime()) ? date : new Date();
  const pad = (number) => String(number).padStart(2, "0");
  return `dsh-v-cosmos-config-${value.getFullYear()}${pad(value.getMonth() + 1)}${pad(value.getDate())}.json`;
}

/** 节值形状门（快照形状：数组节认数组、`warpPlan` 认普通对象；`null`/缺省 = 缺席）。 */
function sectionShapeOk(key, value) {
  if (key === "warpPlan") return value !== null && typeof value === "object" && !Array.isArray(value);
  return Array.isArray(value);
}

/**
 * 导入形状门：JSON 解析 + `kind` / `version` / `sections` 白名单门。
 *
 * - 非对象根 / `kind` 不符 → `invalid-kind`；`version` 非 1 → `invalid-version`；
 * - `sections` 非普通对象 → `invalid-sections`；节名不在三节白名单 → `unknown-section`
 *   （`paths` 是唯一允许出现但被忽略的键——它不参与校验也不参与写入）；
 * - 节值形状非法（数组节非数组 / `warpPlan` 非对象，`null` 除外）→ `invalid-sections`。
 *
 * 只做形状门，**不做**节内容校验（内容归一化在 `normalizeSnapshotSections`）。
 * @param {string} text 快照文件文本
 * @returns {{sections: Record<string, unknown>}} 原始三节载荷（含被忽略的 `paths`）
 * @throws {ConfigTransferError} invalid-json | invalid-kind | invalid-version |
 *         invalid-sections | unknown-section
 */
export function parseConfigSnapshot(text) {
  let document;
  try {
    document = JSON.parse(String(text ?? ""));
  } catch {
    throw new ConfigTransferError("invalid-json", "config snapshot is not valid JSON");
  }
  if (document === null || typeof document !== "object" || Array.isArray(document)) {
    throw new ConfigTransferError("invalid-kind", "config snapshot root must be an object");
  }
  if (document.kind !== CONFIG_SNAPSHOT_KIND) {
    throw new ConfigTransferError("invalid-kind", `config snapshot kind must be "${CONFIG_SNAPSHOT_KIND}"`);
  }
  if (document.version !== CONFIG_SNAPSHOT_VERSION) {
    throw new ConfigTransferError("invalid-version", `config snapshot version must be ${CONFIG_SNAPSHOT_VERSION}`);
  }
  const sections = document.sections;
  if (sections === null || typeof sections !== "object" || Array.isArray(sections)) {
    throw new ConfigTransferError("invalid-sections", "config snapshot sections must be an object");
  }
  for (const key of Object.keys(sections)) {
    if (key === "paths") continue;
    if (!CONFIG_TRANSFER_SECTIONS.includes(key)) {
      throw new ConfigTransferError("unknown-section", `config snapshot has an unknown section: ${key}`, { section: key });
    }
    const value = sections[key];
    if (value === undefined || value === null) continue;
    if (!sectionShapeOk(key, value)) {
      throw new ConfigTransferError("invalid-sections", `config snapshot section ${key} has an invalid shape`, { section: key });
    }
  }
  return { sections };
}

/**
 * 替换后视图 `warpPlan → buttons` 交叉校验（design D3b）：
 * 名集 = 本节拍生效后的 `buttons`（缺席 → 空集，导入会 unset 清空）。
 * @param {{buttons?: Array<object>, warpPlan?: {bars?: Array<object>}}} sections
 * @throws {ConfigTransferError} dangling-warp-plan
 */
function assertWarpPlanNames(sections) {
  const bars = Array.isArray(sections?.warpPlan?.bars) ? sections.warpPlan.bars : [];
  if (bars.length === 0) return;
  const known = new Set((Array.isArray(sections?.buttons) ? sections.buttons : []).map((button) => button.name));
  for (const bar of bars) {
    if (known.has(bar.name)) continue;
    throw new ConfigTransferError(
      "dangling-warp-plan",
      `warpPlan bar "${bar.name}" has no matching button after import`,
      { bar: bar.name }
    );
  }
}

/**
 * 导入三节严格归一化 + 替换后视图交叉校验。
 *
 * 缺席节（`undefined` / `null`）**不**出现在返回值里（导入侧据此写 `null` = unset）；
 * `paths` 与未知键忽略。返回条目为保存路径同款归一化输出（键序恒定的新对象）。
 * @param {Record<string, unknown>} sections 形状门通过后的 `sections`
 * @param {{fillMissing?: boolean}} [options] `fillMissing` = true 时三节恒输出（导出路径）
 * @returns {{buttons?: Array<object>, constellationButtons?: Array<object>,
 *            warpPlan?: {bars: Array<object>}}}
 * @throws {ConfigTransferError} invalid-section | dangling-warp-plan
 */
export function normalizeSnapshotSections(sections, options = {}) {
  const fillMissing = options?.fillMissing === true;
  const source = sections !== null && typeof sections === "object" ? sections : {};
  const out = {};
  for (const key of CONFIG_TRANSFER_SECTIONS) {
    const raw = source[key];
    const present = raw !== undefined && raw !== null;
    if (!present) {
      if (fillMissing) out[key] = EMPTY_SECTIONS[key]();
      continue;
    }
    try {
      out[key] = SECTION_NORMALIZERS[key](raw);
    } catch (error) {
      throw new ConfigTransferError("invalid-section", String(error?.message || error), { section: key });
    }
  }
  assertWarpPlanNames(out);
  return out;
}

/**
 * 导出快照组装（spec「配置快照导出」/ design D1–D2/D7）：生效值 → 自描述快照。
 *
 * 三节恒输出（缺失按空值）；`paths` 恒排除；导出前以导入同款严格归一化自检——
 * 漂移值（读面容错保留、保存路径会拒绝的值）→ `drift`；`warpPlan` 悬空引用 →
 * `dangling-warp-plan`（不静默剥除/改写，保证任何导出文件都可回放）。
 * @param {unknown} value `GET /config` 的生效值（`snapshot.value`）
 * @param {number} [nowMs] 导出时刻（毫秒；测试注入）
 * @returns {{kind: string, version: number, exportedAt: string,
 *            sections: {buttons: Array<object>, constellationButtons: Array<object>,
 *                       warpPlan: {bars: Array<object>}}}}
 * @throws {ConfigTransferError} drift | dangling-warp-plan
 */
export function buildConfigSnapshot(value, nowMs = Date.now()) {
  const source = value !== null && typeof value === "object" ? value : {};
  let sections;
  try {
    sections = normalizeSnapshotSections(source, { fillMissing: true });
  } catch (error) {
    if (error instanceof ConfigTransferError && error.code === "dangling-warp-plan") throw error;
    throw new ConfigTransferError("drift", String(error?.message || error), { section: error?.section });
  }
  return {
    kind: CONFIG_SNAPSHOT_KIND,
    version: CONFIG_SNAPSHOT_VERSION,
    exportedAt: new Date(Number.isFinite(nowMs) ? nowMs : Date.now()).toISOString(),
    sections
  };
}

/**
 * 模型目录裁决（spec「导入期模型目录裁决与回退」/ design D4/D6b）。
 *
 * 只改传入三节的**绑定键**，其余键（含条目键序）原样保留：
 *  - `provider/model` 不在目录 → 删该条 `model` 键（=「跟随会话（默认）」）并计入
 *    `report.modelFallbacks`；
 *  - 在目录但 `reasoningEffort` 不在该模型等级表 → 仅删 `reasoningEffort` 键、保留模型，
 *    计入 `report.levelFallbacks`；
 *  - 目录非 ready（null / status !== "ready"）→ `report.degraded = true`、三节原样返回
 *    （不静默改写，与 drift「回显不可用」纪律一致）。
 * @param {{buttons?: Array<object>, constellationButtons?: Array<object>,
 *          warpPlan?: {bars: Array<object>}}} sections 归一化后的三节
 * @param {{status?: string, groups?: Array}|null} catalog 模型目录快照
 * @returns {{sections: object, report: {degraded: boolean,
 *            modelFallbacks: Array<object>, levelFallbacks: Array<object>}}}
 */
export function adjudicateModelBindings(sections, catalog) {
  const source = sections !== null && typeof sections === "object" ? sections : {};
  const report = { degraded: false, modelFallbacks: [], levelFallbacks: [] };
  const ready = catalog !== null && typeof catalog === "object" && catalog.status === "ready";
  if (!ready) {
    report.degraded = true;
    return { sections: source, report };
  }
  const { byKey } = catalogOptions(catalog.groups);
  const out = { ...source };
  for (const list of ["buttons", "constellationButtons"]) {
    const entries = source[list];
    if (!Array.isArray(entries)) continue;
    out[list] = entries.map((entry) => {
      const binding = entry !== null && typeof entry === "object" ? entry.model : undefined;
      if (binding === undefined || binding === null || typeof binding !== "object") return entry;
      const key = `${binding.provider}/${binding.model}`;
      const known = byKey.get(key);
      if (known === undefined) {
        report.modelFallbacks.push({
          list,
          name: entry.name,
          provider: binding.provider,
          model: binding.model,
          ...(typeof binding.reasoningEffort === "string" && binding.reasoningEffort
            ? { reasoningEffort: binding.reasoningEffort }
            : {})
        });
        /* 删键不重排：先浅拷贝再 delete，其余键相对顺序逐字保留。 */
        const next = { ...entry };
        delete next.model;
        return next;
      }
      const effort = binding.reasoningEffort;
      if (typeof effort !== "string" || effort === "") return entry;
      if (known.efforts.some((item) => item.id === effort)) return entry;
      report.levelFallbacks.push({
        list,
        name: entry.name,
        provider: binding.provider,
        model: binding.model,
        reasoningEffort: effort
      });
      return { ...entry, model: { provider: binding.provider, model: binding.model } };
    });
  }
  return { sections: out, report };
}

/** 三节条数（预览 / 结果报告用；缺失节计 0）。 */
export function snapshotCountsOf(sections) {
  const source = sections !== null && typeof sections === "object" ? sections : {};
  return {
    buttons: Array.isArray(source.buttons) ? source.buttons.length : 0,
    constellationButtons: Array.isArray(source.constellationButtons) ? source.constellationButtons.length : 0,
    bars: Array.isArray(source.warpPlan?.bars) ? source.warpPlan.bars.length : 0
  };
}

/**
 * 导入补丁（design D3）：三节恒携带——文件缺席的节以 `null` 交宿主 unset（清空）；
 * `paths` 不在补丁白名单（不受导入影响）。
 * @param {{buttons?: Array<object>, constellationButtons?: Array<object>,
 *          warpPlan?: {bars: Array<object>}}} sections 裁决后的导入节
 * @returns {{buttons: Array<object>|null, constellationButtons: Array<object>|null,
 *            warpPlan: object|null}}
 */
export function buildImportPatch(sections) {
  const source = sections !== null && typeof sections === "object" ? sections : {};
  const patch = {};
  for (const key of CONFIG_TRANSFER_SECTIONS) {
    patch[key] = key in source ? source[key] : null;
  }
  return patch;
}

/** 稳定错误分类 → `{code, detail, section?, bar?}`（UI 词典据 code 映射）。 */
function transferErrorOf(thrown) {
  if (thrown instanceof ConfigTransferError) {
    return {
      code: thrown.code,
      detail: thrown.message,
      ...(thrown.section ? { section: thrown.section } : {}),
      ...(thrown.bar ? { bar: thrown.bar } : {})
    };
  }
  return { code: "write-failed", detail: String(thrown?.message || thrown) };
}

/**
 * 配置快照传输控制器（设置页「配置快照」区 face）。
 *
 * 两段式导入（design D5）：`prepareImport` 完成形状门 + 归一化 + 交叉校验 + 模型裁决后
 * 先发布**预览**（条数 / 回退明细 / 将被清空的节），确认前零写入；`confirmImport` 才
 * 一次 `writeSections` CAS 整份替换。CAS 409 / 写失败 → 预览与已选文件保留，可重试。
 *
 * 依赖注入（全部可缺省，缺省即恒降级）：
 *  - `getScope`：设置作用域（`getSnapshot/subscribe`；多节原子写入需要 `writeSections`，
 *    可选 `refresh` / `supportsWriteSections`）；
 *  - `getCatalog`：模型目录快照（`{status, groups}`）；
 *  - `notify(text, isError)`：页面外 toast 通道；
 *  - `summarizeImport({counts, report}) → string`：成功 toast 文案（词典在调用方）；
 *  - `now()`：时钟（导出时刻 / 文件名）。
 * @param {object} [options]
 * @returns {object} face：getSnapshot/subscribe + exportSnapshot/prepareImport/
 *          confirmImport/cancelImport/clearError/dispose
 */
export function createConfigTransferController(options = {}) {
  const getScope = typeof options.getScope === "function" ? options.getScope : () => options.scope ?? null;
  const getCatalog = typeof options.getCatalog === "function" ? options.getCatalog : () => options.catalog ?? null;
  const notify = typeof options.notify === "function" ? options.notify : null;
  const summarizeImport = typeof options.summarizeImport === "function" ? options.summarizeImport : null;
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  const listeners = new Set();

  let busy = false;
  let phase = "idle"; // idle | preview | importing
  let preview = null; // {counts, cleared, report}
  let pendingSections = null; // 裁决后的导入节（确认写入的唯一载荷）
  let error = null; // {code, detail, section?, bar?}
  let lastResult = null; // {counts, report}
  let lastExport = null; // {filename, at, counts}
  let state = null;

  const scopeSnapshot = () => {
    try {
      const scope = getScope();
      return scope !== null && scope !== undefined && typeof scope.getSnapshot === "function" ? scope.getSnapshot() : null;
    } catch {
      return null;
    }
  };
  const supportsSections = () => {
    const scope = getScope();
    if (scope === null || scope === undefined || typeof scope.writeSections !== "function") return false;
    if (typeof scope.supportsWriteSections === "function") {
      try {
        return scope.supportsWriteSections() !== false;
      } catch {
        return false;
      }
    }
    return true;
  };
  const resetPreview = () => {
    phase = "idle";
    preview = null;
    pendingSections = null;
  };

  const publish = () => {
    const snapshot = scopeSnapshot();
    const status = typeof snapshot?.status === "string" ? snapshot.status : "ready";
    const writable = snapshot?.writable === true;
    /* `loading` = 首取未归（API 通道初始快照的 writable 尚不可信）→ 入口禁用。 */
    const ready = status !== "loading";
    const supported = supportsSections();
    state = Object.freeze({
      status,
      loading: !ready,
      writable,
      supportsSections: supported,
      canExport: writable && ready && !busy,
      canImport: writable && ready && supported && !busy,
      busy,
      phase,
      error,
      preview,
      lastResult,
      lastExport,
      revision: snapshot?.revision
    });
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (failure) {
        console.error("[dsh-v-cosmos] config transfer listener failed:", failure);
      }
    }
  };

  const unsubscribe = (() => {
    const scope = getScope();
    if (scope === null || scope === undefined || typeof scope.subscribe !== "function") return () => {};
    try {
      const off = scope.subscribe(publish);
      return typeof off === "function" ? off : () => {};
    } catch {
      return () => {};
    }
  })();
  publish();

  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /**
     * 导出：严格自检 + 组装快照，返回 `{filename, text}` 供调用方下载（DOM 留在 UI 层）。
     * 失败 → `{ok:false, error}` 且 `state.error` 置位（漂移值 / 悬空引用拒绝导出）。
     */
    exportSnapshot() {
      const snapshot = scopeSnapshot();
      if (snapshot === null || snapshot.writable !== true) {
        error = { code: "not-writable", detail: "" };
        publish();
        return { ok: false, error };
      }
      if (snapshot.status === "loading") {
        error = { code: "unavailable", detail: "" };
        publish();
        return { ok: false, error };
      }
      try {
        const at = now();
        const document = buildConfigSnapshot(snapshot.value, at);
        const filename = snapshotFilename(new Date(at));
        const text = `${JSON.stringify(document, null, 2)}\n`;
        error = null;
        lastExport = { filename, at, counts: snapshotCountsOf(document.sections) };
        publish();
        return { ok: true, filename, text, counts: lastExport.counts };
      } catch (failure) {
        error = transferErrorOf(failure);
        publish();
        return { ok: false, error };
      }
    },
    /**
     * 导入第一段：形状门 → 严格归一化 → 替换后视图交叉校验 → 模型裁决 → 预览。
     * 任何失败只置位 `error`（存储零变化），成功进入 `phase: "preview"` 等待确认。
     * @param {string} text 快照文件文本
     */
    async prepareImport(text) {
      if (busy) return { ok: false, error: { code: "busy", detail: "" } };
      busy = true;
      error = null;
      lastResult = null;
      resetPreview();
      publish();
      try {
        const { sections: rawSections } = parseConfigSnapshot(text);
        const normalized = normalizeSnapshotSections(rawSections);
        const { sections, report } = adjudicateModelBindings(normalized, getCatalog());
        const counts = snapshotCountsOf(sections);
        const cleared = CONFIG_TRANSFER_SECTIONS.filter((key) => !(key in normalized));
        pendingSections = sections;
        preview = { counts, cleared, report };
        phase = "preview";
        return { ok: true, preview };
      } catch (failure) {
        error = transferErrorOf(failure);
        resetPreview();
        return { ok: false, error };
      } finally {
        busy = false;
        publish();
      }
    },
    /**
     * 导入第二段：刷新 revision → 一次 `writeSections` CAS 整份替换（缺席节 = null）。
     * 409 → `error.code = "conflict"`（「保存未生效，请重试」），预览保留可重试。
     */
    async confirmImport() {
      if (busy) return { ok: false, error: { code: "busy", detail: "" } };
      if (phase !== "preview" || pendingSections === null) return { ok: false, error: { code: "no-preview", detail: "" } };
      const scope = getScope();
      const snapshot = scopeSnapshot();
      if (snapshot === null || snapshot.writable !== true) {
        error = { code: "not-writable", detail: "" };
        publish();
        return { ok: false, error };
      }
      if (snapshot.status === "loading") {
        error = { code: "unavailable", detail: "" };
        publish();
        return { ok: false, error };
      }
      if (!supportsSections()) {
        error = { code: "not-supported", detail: "" };
        publish();
        return { ok: false, error };
      }
      busy = true;
      phase = "importing";
      error = null;
      publish();
      try {
        /* 导入前取得 baseRevision（design D3）：先 GET 刷新，再以最新 revision CAS 写入。 */
        if (typeof scope.refresh === "function") await scope.refresh();
        await scope.writeSections(buildImportPatch(pendingSections));
        lastResult = { counts: preview.counts, report: preview.report };
        if (notify !== null && summarizeImport !== null) {
          try {
            notify(summarizeImport(lastResult), false);
          } catch (failure) {
            console.error("[dsh-v-cosmos] config transfer notify failed:", failure);
          }
        }
        resetPreview();
        return { ok: true, ...lastResult };
      } catch (failure) {
        const detail = String(failure?.message || failure);
        error = /conflict|409/i.test(detail)
          ? { code: "conflict", detail }
          : { code: "write-failed", detail };
        /* 预览与已选文件保留：改配置 / 重试无需重选文件。 */
        phase = "preview";
        return { ok: false, error };
      } finally {
        busy = false;
        publish();
      }
    },
    /** 取消导入：清预览与错误（确认前零写入，取消零副作用）。 */
    cancelImport() {
      if (busy) return false;
      resetPreview();
      error = null;
      publish();
      return true;
    },
    /** 清除错误提示（保留预览，便于修正外部状态后重试）。 */
    clearError() {
      error = null;
      publish();
    },
    dispose() {
      unsubscribe?.();
      listeners.clear();
    }
  };
}
