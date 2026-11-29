/**
 * T9 挂载编排与 L 型壳冒烟（src/constellation-t9.mjs + src/client.jsx 壳 CSS，
 * stage4-cosmos-v9-lshape 1.1–1.4 / 2.x / 3.4 / 4.3；second-cosmos-lshape-swapped-layout）。
 *
 * 锁 design D4/D5 与 spec「V9 入口与桥能力探测」「L 型布局壳与卡片零位移」
 * 「L 型态溢出与滚动约束」的**可纯逻辑直测**部分：
 *  - 桥读取矩阵：缺席 / 非对象 / 无 embedPanel → null；旧版 → legacy；新版 → parts；
 *  - 挂载选路：parts 双容器挂载（candidates/input 分别透传、options 原样）、legacy 单容器、
 *    容器缺失 / 桥拒绝（返回 null）/ 桥抛错 → null（不产生半挂载），onError 诊断回调；
 *  - 内容变体门控（second）：capabilities.variant 严格 true 且 parts 可用 → "swapped"，
 *    标记缺席 / 非严格 true / legacy-only → null（不传参）；mountT9Panel 纯搬运 variant，
 *    legacy 路径不下发（混版部署未知字段零泄漏）；
 *  - 释放链路：单句柄幂等 dispose（二次调用不再触发）、异常吞并、非法句柄安全；
 *  - 组件接线锚点：t9View 单一状态源（mode + variant 一并锁定）、data-t9-mode /
 *    data-cos-t9-variant、双容器 / 旧容器的条件渲染、单句柄释放；
 *  - L 型壳 CSS 不变量：宽度同源 / 键盘列绝对右列等高 / 移除壳 max-height + overflow visible /
 *    备选限幅 + 内部滚动 / 宽度与高度兜底断点与收缩下限**数值成对自洽**；
 *  - swapped 变体 CSS（second）：备选容器组合行居中、候选条回槽位负外边距（净增量 18px =
 *    条高 44 − 组合行槽位 26，键区锚点零位移）、候选条内在宽度 containment；并对照断言
 *    键区锚定 / 底边对齐 / 键帽自适应声明与 standard **零差异**（不新增尺寸钩子）。
 *
 * 真机几何（零位移 / 同宽 / 等高 / 底对齐 / 折行 / 旧版回退）由浏览器工装验收：
 * `.dsh-v-explorer/lshape-swapped-harness/run.mjs`（headless Chrome + CDP + 真实 t9ime
 * parts 面板 + 真实壳 CSS；standard / swapped 键位逐像素对照）。
 *
 * 运行：node test/t9-mount-smoke.mjs
 */
import { readFileSync } from "node:fs";
import {
  disposeT9Handle,
  mountT9Panel,
  readT9Bridge,
  t9ContentVariantOf,
  t9EmbedModeOf
} from "../src/constellation-t9.mjs";

function assert(cond, msg) {
  if (!cond) {
    console.error("t9-mount-smoke FAIL:", msg);
    process.exit(1);
  }
}
function assertEq(a, b, msg) {
  assert(a === b, `${msg}（got ${JSON.stringify(a)}, want ${JSON.stringify(b)}）`);
}

/** 假容器（桥契约只要求「可被宿主给定」，本模块不触 DOM）。 */
const CONTAINERS = Object.freeze({
  candidates: { kind: "candidates" },
  input: { kind: "input" },
  legacy: { kind: "legacy" }
});

/** 记录型假桥：返回句柄带 dispose 计数，可注入拒绝/抛错。 */
function fakeBridge(options = {}) {
  const calls = { parts: [], legacy: [], partsDisposed: 0, legacyDisposed: 0 };
  const bridge = {
    embedPanel(container, panelOptions) {
      calls.legacy.push({ container, panelOptions });
      if (options.throwLegacy === true) throw new Error("legacy boom");
      return options.legacyHandle !== undefined ? options.legacyHandle : { dispose() { calls.legacyDisposed += 1; } };
    }
  };
  if (options.withParts === true) {
    bridge.embedPanelParts = (panelOptions) => {
      calls.parts.push(panelOptions);
      if (options.throwParts === true) throw new Error("parts boom");
      return options.partsHandle !== undefined
        ? options.partsHandle
        : { dispose() { calls.partsDisposed += 1; } };
    };
  }
  return { bridge, calls };
}

/* ── ① 桥读取矩阵（无桥不呈现：浮窗零噪音的判据） ── */
assertEq(readT9Bridge(null), null, "readT9Bridge(null) → null");
assertEq(readT9Bridge(undefined), null, "readT9Bridge(undefined) → null");
assertEq(readT9Bridge({}), null, "无 __dshVT9IME__ → null");
assertEq(readT9Bridge({ __dshVT9IME__: null }), null, "桥为 null → null");
assertEq(readT9Bridge({ __dshVT9IME__: "x" }), null, "桥非对象 → null");
assertEq(readT9Bridge({ __dshVT9IME__: {} }), null, "桥缺 embedPanel → null");
const legacyBridge = { embedPanel() {} };
assertEq(readT9Bridge({ __dshVT9IME__: legacyBridge }), legacyBridge, "旧版桥被读出");
const partsBridge = { embedPanel() {}, embedPanelParts() {} };
assertEq(readT9Bridge({ __dshVT9IME__: partsBridge }), partsBridge, "新版桥被读出");
/* 全局对象缺省（浏览器 window 同口径）：Node 无 __dshVT9IME__ → null。 */
assertEq(readT9Bridge(), null, "readT9Bridge() 缺省 scope → null");

/* ── ② 路径探测矩阵（能力探测以函数存在性为准） ── */
assertEq(t9EmbedModeOf(null), null, "无桥 → null");
assertEq(t9EmbedModeOf({}), null, "无函数 → null");
assertEq(t9EmbedModeOf({ embedPanel() {} }), "legacy", "只有 embedPanel → legacy");
assertEq(t9EmbedModeOf({ embedPanel() {}, embedPanelParts() {} }), "parts", "embedPanelParts 可用 → parts");
assertEq(t9EmbedModeOf({ embedPanelParts() {} }), null, "只有 parts 无 embedPanel → null（非 t9ime 桥）");
assertEq(t9EmbedModeOf({ embedPanel: 1 }), null, "embedPanel 非函数 → null");
/* 探测只读函数存在性，不呼叫桥（零副作用）。 */
let probed = false;
t9EmbedModeOf({ embedPanel() { probed = true; }, embedPanelParts() { probed = true; } });
assertEq(probed, false, "探测不调用桥函数");

/* ── ②′ 内容变体门控（second-cosmos-lshape-swapped-layout：版本偏斜防护） ── */
assertEq(t9ContentVariantOf(null), null, "无桥 → 无变体");
assertEq(t9ContentVariantOf(undefined), null, "undefined 桥 → 无变体");
assertEq(t9ContentVariantOf({}), null, "无桥函数 → 无变体");
assertEq(t9ContentVariantOf({ embedPanel() {} }), null, "旧版单容器桥 → 无变体（legacy 不下发）");
assertEq(t9ContentVariantOf({ embedPanel() {}, embedPanelParts() {} }), null,
  "parts 可用但无 capabilities → 无变体（旧版面板回落 standard）");
assertEq(t9ContentVariantOf({ embedPanel() {}, embedPanelParts() {}, capabilities: null }), null,
  "capabilities 为 null → 无变体");
assertEq(t9ContentVariantOf({ embedPanel() {}, embedPanelParts() {}, capabilities: {} }), null,
  "capabilities 无 variant 字段 → 无变体");
assertEq(t9ContentVariantOf({ embedPanel() {}, embedPanelParts() {}, capabilities: { parts: true } }), null,
  "只有 parts 标记（stage3 桥）→ 无变体");
assertEq(t9ContentVariantOf({ embedPanel() {}, embedPanelParts() {}, capabilities: { parts: true, variant: true } }),
  "swapped", "parts + capabilities.variant: true → swapped（opt-in）");
assertEq(t9ContentVariantOf({ embedPanel() {}, embedPanelParts() {}, capabilities: { variant: 1 } }), null,
  "非严格 true（truthy）标记 → 无变体（只认严格能力标记）");
assertEq(t9ContentVariantOf({ embedPanel() {}, embedPanelParts() {}, capabilities: { variant: "true" } }), null,
  "字符串 true → 无变体（能力标记类型严格）");
assertEq(t9ContentVariantOf({ embedPanelParts() {}, capabilities: { variant: true } }), null,
  "无 embedPanel（非 t9ime 桥）→ 无变体");
/* 探测只读能力标记，不改写桥对象（零副作用；宿主可反复调用）。 */
{
  const bridge = { embedPanel() {}, embedPanelParts() {}, capabilities: { variant: true } };
  t9ContentVariantOf(bridge);
  assertEq(bridge.capabilities.variant, true, "变体探测不改写桥能力标记");
  assertEq(Object.keys(bridge).length, 3, "变体探测不新增桥字段");
}

/* ── ③ parts 双容器挂载（L 型） ── */
{
  const { bridge, calls } = fakeBridge({ withParts: true });
  const panelOptions = { sessionId: "s1", instanceId: "cosmos-float", adapter: {}, onClose() {} };
  const handle = mountT9Panel({
    bridge,
    mode: "parts",
    containers: CONTAINERS,
    panelOptions
  });
  assert(handle !== null && typeof handle.dispose === "function", "parts 挂载返回句柄");
  assertEq(calls.parts.length, 1, "parts 挂载调用一次 embedPanelParts");
  assertEq(calls.legacy.length, 0, "parts 路径不触达 embedPanel（互不渗透）");
  const passed = calls.parts[0];
  assertEq(passed.candidates, CONTAINERS.candidates, "备选容器原样透传");
  assertEq(passed.input, CONTAINERS.input, "输入容器原样透传");
  assertEq(passed.sessionId, "s1", "sessionId 透传");
  assertEq(passed.instanceId, "cosmos-float", "instanceId 透传");
  assertEq(passed.adapter, panelOptions.adapter, "adapter 原样透传（单一草稿源）");
  assertEq(passed.onClose, panelOptions.onClose, "onClose 透传");
  assertEq(disposeT9Handle(handle), true, "首释放成功");
  assertEq(calls.partsDisposed, 1, "句柄 dispose 被调用一次");
}

/* ── ③′ 变体纯搬运：mountT9Panel 不解释语义、只在 parts 路径并入 options ── */
{
  /* variant = "swapped"：并入 parts 挂载 options（面板侧据其兑换内容）。 */
  const { bridge, calls } = fakeBridge({ withParts: true });
  const panelOptions = { sessionId: "s1b" };
  mountT9Panel({ bridge, mode: "parts", containers: CONTAINERS, panelOptions, variant: "swapped" });
  assertEq(calls.parts[0].variant, "swapped", "parts + variant: swapped → 透传到 embedPanelParts");
  assertEq(calls.parts[0].sessionId, "s1b", "并入变体不影响其余 options");
  assertEq(panelOptions.variant, undefined, "不写回宿主 panelOptions（纯搬运、无副作用）");

  /* variant = null（门控未通过 / 旧版）：MUST NOT 传字段（面板回落 standard）。 */
  const gated = fakeBridge({ withParts: true });
  mountT9Panel({ bridge: gated.bridge, mode: "parts", containers: CONTAINERS, variant: null });
  assertEq("variant" in gated.calls.parts[0], false, "variant 缺席 → 不传字段（standard 降级）");
  const absent = fakeBridge({ withParts: true });
  mountT9Panel({ bridge: absent.bridge, mode: "parts", containers: CONTAINERS });
  assertEq("variant" in absent.calls.parts[0], false, "variant 未提供 → 不传字段");

  /* legacy 路径：即使调用方给了 variant 也不下发（旧版 embedPanel 无此契约）。 */
  const legacyCall = fakeBridge();
  mountT9Panel({ bridge: legacyCall.bridge, mode: "legacy", containers: CONTAINERS, variant: "swapped" });
  assertEq(legacyCall.calls.legacy[0].panelOptions.variant, undefined,
    "legacy 路径不下发 variant（混版零未知字段）");
}

/* ── ④ legacy 单容器挂载（旧版回退，现状零变化） ── */
{
  const { bridge, calls } = fakeBridge();
  const panelOptions = { sessionId: "s2" };
  const handle = mountT9Panel({ bridge, mode: "legacy", containers: CONTAINERS, panelOptions });
  assert(handle !== null, "legacy 挂载返回句柄");
  assertEq(calls.legacy.length, 1, "legacy 调用一次 embedPanel");
  assertEq(calls.legacy[0].container, CONTAINERS.legacy, "单容器原样透传");
  assertEq(calls.legacy[0].panelOptions, panelOptions, "options 原样透传");
  assertEq(calls.parts.length, 0, "legacy 路径不触达 embedPanelParts");
  assertEq(disposeT9Handle(handle), true, "legacy 句柄释放成功");
  assertEq(calls.legacyDisposed, 1, "legacy 句柄 dispose 被调用一次");
}

/* ── ⑤ 挂载失败矩阵：容器缺失 / 桥拒绝 / 抛错 → null（不产生半挂载） ── */
{
  const { bridge, calls } = fakeBridge({ withParts: true });
  assertEq(mountT9Panel({ bridge, mode: "parts", containers: { candidates: CONTAINERS.candidates } }), null,
    "缺输入容器 → null");
  assertEq(mountT9Panel({ bridge, mode: "parts", containers: { input: CONTAINERS.input } }), null,
    "缺备选容器 → null");
  assertEq(mountT9Panel({ bridge, mode: "legacy", containers: {} }), null, "legacy 缺容器 → null");
  assertEq(calls.parts.length, 0, "容器缺失不调桥");
  assertEq(calls.legacy.length, 0, "容器缺失不调桥（legacy）");

  const legacyOnly = fakeBridge().bridge;
  assertEq(mountT9Panel({ bridge: legacyOnly, mode: "parts", containers: CONTAINERS }), null,
    "旧版桥 + parts 路径 → null（降级由探测保证，不误调）");

  const rejecting = { embedPanel: () => null, embedPanelParts: () => null };
  assertEq(mountT9Panel({ bridge: rejecting, mode: "parts", containers: CONTAINERS }), null, "桥返回 null → null");
  assertEq(mountT9Panel({ bridge: rejecting, mode: "legacy", containers: CONTAINERS }), null, "桥返回 null → null（legacy）");

  const errors = [];
  const throwing = fakeBridge({ withParts: true, throwParts: true });
  assertEq(mountT9Panel({
    bridge: throwing.bridge,
    mode: "parts",
    containers: CONTAINERS,
    onError: (error) => errors.push(error)
  }), null, "桥抛错 → null");
  assertEq(errors.length, 1, "桥抛错 → onError 收到一次");
  assert(String(errors[0]?.message).includes("parts boom"), "onError 收到原始异常");

  /* 诊断回调自身抛错必须吞并（不把宿主浮窗带崩）。 */
  assertEq(mountT9Panel({
    bridge: throwing.bridge,
    mode: "parts",
    containers: CONTAINERS,
    onError: () => { throw new Error("onError boom"); }
  }), null, "onError 自身抛错仍返回 null");

  /* 未知/缺失 mode → null（宿主未锁定路径时不猜）。 */
  assertEq(mountT9Panel({ bridge: fakeBridge({ withParts: true }).bridge, mode: null, containers: CONTAINERS }), null,
    "mode 缺失 → null");
}

/* ── ⑥ 释放链路：幂等 / 异常吞并 / 非法句柄 ── */
{
  let disposed = 0;
  const handle = { dispose() { disposed += 1; } };
  assertEq(disposeT9Handle(handle), true, "首释放 true");
  assertEq(disposeT9Handle(handle), false, "重复释放 false（幂等）");
  assertEq(disposed, 1, "dispose 只被调用一次");

  assertEq(disposeT9Handle({ dispose() { throw new Error("dispose boom"); } }), false, "dispose 抛错 → false");
  assertEq(disposeT9Handle(null), false, "null 句柄安全");
  assertEq(disposeT9Handle(undefined), false, "undefined 句柄安全");
  assertEq(disposeT9Handle({}), false, "无 dispose 句柄安全");
  assertEq(disposeT9Handle("handle"), false, "非对象句柄安全");

  /* 桥返回的 null/undefined 不会被当作句柄。 */
  assertEq(disposeT9Handle(mountT9Panel({
    bridge: { embedPanel: () => undefined },
    mode: "legacy",
    containers: CONTAINERS
  })), false, "桥返回 undefined → 无句柄可释放");
}

/* ── ⑦ 组件接线锚点（client.jsx：单一状态源 + 双容器条件渲染 + 单句柄释放） ── */
const source = readFileSync(new URL("../src/client.jsx", import.meta.url), "utf8");
assert(source.includes('from "./constellation-t9.mjs"'), "client 引用 T9 编排模块");
assert(source.includes("const handle = mountT9Panel({"), "挂载经 mountT9Panel 编排");
assert(source.includes("if (handle === null) {"), "挂载失败 → 收起 V9（无空壳）");
assert(source.includes("disposeT9Handle(handle);"), "effect cleanup 经单句柄释放");
assert(!source.includes("bridge.embedPanelParts"), "client 不直接调用 embedPanelParts（逻辑收敛）");
assert(!source.includes("bridge.embedPanel("), "client 不直接调用 embedPanel（逻辑收敛）");
assert(source.includes('data-t9-mode={t9View === null ? undefined : t9View.mode}'), "壳输出 data-t9-mode（路径锁定可见）");
assert(source.includes('aria-pressed={t9View !== null}'), "V9 钮 aria-pressed 随单一状态源");
assert(source.includes("onClick={toggleT9}"), "V9 钮经 toggleT9（打开瞬间锁定路径）");
assert(source.includes("const closeT9 = () => setT9View(null);"), "onClose / 关闭收敛于 closeT9");
assert(source.includes('className="dsh-cosmos-const-float-t9-candidates"'), "备选容器渲染");
assert(source.includes('className="dsh-cosmos-const-float-t9-input"'), "输入容器渲染");
assert(source.includes('className="dsh-cosmos-const-float-t9"'), "旧版单容器渲染（并排回退）");
assert(source.includes('ref={t9CandidatesRef}') && source.includes('ref={t9InputRef}') && source.includes('ref={t9ContainerRef}'),
  "三块容器各自持 ref（路径互不渗透）");
/* 变体门控接线（second-cosmos-lshape-swapped-layout 1.1）：探测与路径同点锁定、壳属性可见。 */
assert(source.includes("t9ContentVariantOf") && source.includes('from "./constellation-t9.mjs"'),
  "client 引用变体门控探测（纯逻辑收敛在 constellation-t9.mjs）");
assert(source.includes('const variant = mode === "parts" ? t9ContentVariantOf(bridge) : null;'),
  "打开瞬间锁定变体门控：仅 parts 路径探测 capabilities.variant");
assert(source.includes("return { mode, variant };"), "mode 与 variant 同源缓存（t9View 单一状态源）");
assert(source.includes('variant: t9View.mode === "parts" ? t9View.variant : null'),
  "挂载传参取锁定变体（legacy 路径不下发）");
assert(source.includes('data-cos-t9-variant={t9View === null ? undefined : t9View.variant ?? undefined}'),
  "壳输出 data-cos-t9-variant（门控通过才落属性，旧版 t9ime 零生效）");

/* ── ⑧ L 型壳 CSS 不变量 ── */
const ruleOf = (selector) => {
  const at = source.indexOf(selector + "{");
  assert(at >= 0, `CSS 缺少规则：${selector}`);
  const end = source.indexOf("}", at);
  return source.slice(at, end + 1);
};
const shellBase = ruleOf(".dsh-cosmos-const-float-shell");
assert(shellBase.includes("--cos-float-w:min(560px,100%)"), "宽度同源变量 --cos-float-w");
assert(shellBase.includes("--cos-t9-cand-h:calc(var(--t9-cand-strip-h,44px) + 12px)"),
  "备选高度 = 候选条高令牌引用（t9ime stage6 钩子 + parts 本体上下内边距）");
assert(!/clamp\(\s*120px/.test(shellBase), "备选区不再使用视口相关限幅（旧限幅退役）");
/* 钩子缺席（t9ime 未升级 / 旧版多行网格）惰性兜底：44px + 12px = 56px 恒高，不随视口变化。 */
const candHFallback = (() => {
  const match = shellBase.match(/--cos-t9-cand-h:calc\(var\(--t9-cand-strip-h,(\d+)px\) \+ (\d+)px\)/);
  assert(match !== null, "备选高度公式 = calc(条高钩子 + 内边距)");
  return Number(match[1]) + Number(match[2]);
})();
assertEq(candHFallback, 56, "钩子缺席兜底 = 44px + 12px = 56px（恒高，不随视口）");
assert(!/clamp\(\s*120px/.test(source), "全文件无旧视口限幅口径残留（120px 下限已退役）");

const partsRule = ruleOf(".dsh-cosmos-const-float-shell[data-t9-mode=parts]");
assert(partsRule.includes("width:var(--cos-float-w)"), "L 型壳宽锚定卡片（同源变量）");
assert(partsRule.includes("max-height:none"), "L 型态移除壳自身 max-height");
assert(!partsRule.includes("max-height:calc"), "L 型态 MUST NOT 保留受限 max-height");
assert(partsRule.includes("overflow:visible"), "L 型态 overflow 可见（键盘列溢出不被裁剪）");
assert(partsRule.includes("margin-bottom:calc(-1 * (12px + var(--cos-t9-cand-h)))"),
  "垂直锚定：负 margin 抵消备选区增量（开合零位移）");
assert(ruleOf(".dsh-cosmos-const-float-shell[data-t9-mode=parts] .dsh-cosmos-const-float-card")
  .includes("width:var(--cos-float-w)"), "L 型卡片宽 = 同源变量");

const candRule = ruleOf(".dsh-cosmos-const-float-t9-candidates");
assert(candRule.includes("width:100%"), "备选容器宽 = 壳宽（= 卡片宽）");
assert(candRule.includes("height:var(--cos-t9-cand-h)"), "备选容器高度走恒高令牌（缺省 56px）");
assert(candRule.includes("overflow-y:auto"), "overflow-y 保留为版本错配防御性兜底（恒高条下不触发）");
assert(source.includes("降级为版本错配防御性兜底"), "备选容器注释记录兜底语义（旧版多行网格承接为容器内滚动）");

const inputRule = ruleOf(".dsh-cosmos-const-float-t9-input");
assert(inputRule.includes("position:absolute"), "键盘列绝对定位");
assert(inputRule.includes("left:calc(100% + 12px)"), "键盘列贴卡片右缘 + 12px");
assert(inputRule.includes("top:0"), "键盘列顶边 = 卡片顶边");
assert(inputRule.includes("height:auto") && inputRule.includes("min-height:100%"),
  "键盘列高 = max(壳内容高, 键盘自然高)（键帽放大时向下生长，不裁切）");
assert(inputRule.includes("min-width:max-content"), "键盘列宽不小于键区自然宽（键区不裁切）");
assert(inputRule.includes("width:clamp(256px,calc(50vw - 316px),max(var(--t9-input-w,320px),calc(5 * var(--t9-key-h,44px) + 36px)))"),
  "键盘列定宽基线保持 + 跟随 t9ime 键帽边长（5 列键区）+ 中段视口自适应收缩（宿主可覆写 --t9-input-w）");
assert(partsRule.includes("transform:translateX(min(0px,calc((50vw - 316px) - (5 * var(--t9-key-h,44px) + 36px))))"),
  "键盘放不下时 L 型整体左移补齐（键盘完整优先于卡片居中）");

/* 断点与收缩下限成对自洽（数值强耦合，tasks 2.4 ↔ 2.5）：
   宽度断点 1144px ⟹ 50vw - 316px = 256px（5 × 44px 键列 + gap + 内边距 + 余量）；
   高度断点 = 垂直居中折行阈值（零余量口径）：卡片上限 448 + 2 × (间距 12 + 恒高备选 56)
   + 外层 padding 48 = 632px（备选高每减 1px 阈值降 2px；旧限幅 120px 时即 760px；
   纯加和 448 + 12 + 56 + 48 = 564 会低估阈值，禁用）。 */
const widthFold = source.match(/@media \(max-width:(\d+)px\),\(max-height:(\d+)px\)\{/);
assert(widthFold !== null, "两维度同构兜底断点存在");
const foldW = Number(widthFold[1]);
const foldH = Number(widthFold[2]);
assertEq(foldW / 2 - 316, 256, "宽度断点与收缩下限成对（1144/2 - 316 = 256）");
assertEq((foldH - 448 - 48) / 2 - 12, candHFallback, "高度断点按居中公式与恒高备选成对（(632-448-48)/2 - 12 = 56）");
assertEq(foldH, 632, "高度兜底断点 = 632px（零余量居中口径）");
const foldRule = ruleOf("@media (max-width:" + foldW + "px),(max-height:" + foldH + "px)");
assert(source.includes(".dsh-cosmos-const-float-t9-input{position:static"), "兜底折行：输入列回归文档流");
assert(source.includes(".dsh-cosmos-const-float-t9-candidates{height:auto;max-height:none}"),
  "兜底折行：备选容器高度回归自适应（height:auto）");
assert(foldRule.includes("margin-bottom:0"), "兜底折行：取消垂直锚定负 margin");
assert(foldRule.includes("transform:none"), "兜底折行：取消 L 型整体左移");
assert(source.includes("width:100%;min-width:0;height:auto;min-height:0;flex:0 0 auto"),
  "兜底折行：输入列占满卡片宽、宽高回归文档流（重置 min-width / min-height）");

/* 旧版并排（legacy）既有口径保留：窄屏 ≤980px 折行。 */
const legacyFoldAt = source.indexOf("@media (max-width:980px){");
assert(legacyFoldAt >= 0, "旧版并排窄屏断点保留");
assert(source.slice(legacyFoldAt, legacyFoldAt + 400).includes("[data-t9-mode=legacy]"), "旧版窄屏折行仅作用于 legacy 路径");
assert(ruleOf(".dsh-cosmos-const-float-t9").includes("max-width:360px"), "旧版单容器宽 360px（现状）");

/* ── ⑨ swapped 内容变体 CSS（second-cosmos-lshape-swapped-layout 2.1/2.2/2.4） ──
   断言面 = 备选容器「组合行垂直居中」+ 输入右列「候选条回组合行槽位」+ 宽度 containment，
   以及对 standard 键区锚定 / 底边对齐 / 键帽自适应声明**零差异**（不重声明、不新增令牌）。 */
const swapMark = "/* ── swapped 内容变体（second-cosmos-lshape-swapped-layout）";
const swapStart = source.indexOf(swapMark);
assert(swapStart >= 0, "swapped 变体 CSS 段存在");
const swapEnd = source.indexOf("/* 旧版并排（legacy）", swapStart);
assert(swapEnd > swapStart, "swapped 变体 CSS 段边界可定位");
const swapCss = source.slice(swapStart, swapEnd);
const swapBody = swapCss.slice(swapCss.indexOf("*/") + 2);
assertEq((swapCss.match(/\[data-cos-t9-variant=swapped\]/g) ?? []).length, 4,
  "swapped 变体恰 4 条规则（备选居中 ×2 / 候选条回槽位 / 宽度 containment）");

const swappedRules = [...swapBody.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map((match) => ({ selector: match[1].trim(), body: match[2] }));
assertEq(swappedRules.length, 4, "swapped 规则可解析（4 条）");
for (const rule of swappedRules) {
  assert(rule.selector.startsWith(".dsh-cosmos-const-float-shell[data-cos-t9-variant=swapped]"),
    `swapped 规则必须由壳级变体属性门控（旧版 t9ime 无属性 → 零生效）：${rule.selector}`);
  assert(rule.body.trim().length > 0, `swapped 规则体非空：${rule.selector}`);
}
const ruleFor = (needle) => swappedRules.find((rule) => rule.selector.includes(needle)) ?? null;

/* 2.1 备选容器 = 预编辑组合行（22px 行在恒高容器内容区垂直居中；恒高令牌语义不变）。 */
const centering = ruleFor(".dsh-cosmos-const-float-t9-candidates .dsh-v-t9ime-candidates-col");
assert(centering !== null && centering.body.includes("justify-content:center"),
  "备选容器内容流垂直居中（candidates-col 居中对齐）");
const preeditReset = ruleFor(".dsh-v-t9ime-preedit");
assert(preeditReset !== null && preeditReset.body.includes("margin:0"),
  "组合行下边距归零（22px 行在 44px 内容区正中，容器高度不变）");
assert(candRule.includes("height:var(--cos-t9-cand-h)"), "备选容器恒高令牌语义不变（swapped 不重声明高度）");
assert(shellBase.includes("--cos-t9-cand-h:calc(var(--t9-cand-strip-h,44px) + 12px)"),
  "备选高度公式语义不变（条高钩子 + parts 内边距）");

/* 2.2 输入右列 = 候选条 + 键区组：候选条负外边距回槽位（净占位 = 组合行槽位 26px）。 */
const stripSlot = ruleFor(".dsh-v-t9ime-cand-key-group .dsh-v-t9ime-candidates");
assert(stripSlot !== null, "候选条回槽位规则存在（输入右列候选条）");
assert(stripSlot.body.includes("margin-top:calc(13px - var(--t9-cand-strip-h,44px) / 2)"),
  "候选条上外边距按条高推导（默认 44px → −9px）");
assert(stripSlot.body.includes("margin-bottom:calc(13px - var(--t9-cand-strip-h,44px) / 2)"),
  "候选条下外边距对称（净占位 = 条高 − 18px）");
/* 数值自证（硬门禁的可计算形态）：单侧 −9px × 2 = −18px = 条高 44 − 组合行槽位 26
   （t9ime 组合行恒高 22px + 行下边距 4px；键区锚点 = 面板内容顶 + 22 + 4 + 4 = 30px 不变）。 */
const slotHalfDefault = 13 - 44 / 2;
assertEq(slotHalfDefault, -9, "默认条高 44px 下单侧外边距 = −9px");
assertEq(slotHalfDefault * 2, 26 - 44, "净增量回收 = 组合行槽位 26 − 条高 44 = −18px（键区锚点不动）");
/* 2.2 宽度 containment：候选条内在宽度不参与右列 min-width:max-content（键区不横移）。 */
const containment = ruleFor(".dsh-cosmos-const-float-t9-input .dsh-v-t9ime-candidates");
assert(containment !== null && containment.body.includes("contain:inline-size"),
  "候选条内在宽度 containment（右列宽只由键区自然宽决定，键区不横移）");

/* 2.4 键区零位移对照断言：swapped 段 MUST NOT 重声明任何锚定 / 底边对齐 / 键帽自适应 /
   外框几何声明（与 standard 逐像素同锚点的充分静态条件——真机逐像素由浏览器工装复核）。 */
const declaresInSwap = (declaration) => new RegExp(
  "(^|[;{\\s])" + declaration.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
).test(swapBody);
for (const property of [
  "position:", "top:", "left:", "right:", "height:", "min-height:", "width:", "min-width:",
  "max-height:", "transform:", "padding:", "--t9-key-h", "--cos-t9-cand-h:", "--cos-float-w"
]) {
  assert(!declaresInSwap(property), `swapped 段 MUST NOT 重声明 ${property}（键区锚定零差异）`);
}
for (const needle of ["dsh-v-t9ime-keypad", "dsh-v-t9ime-key ", "dsh-v-t9ime-key{", "[data-t9-key]"]) {
  assert(!swapBody.includes(needle), `swapped 段 MUST NOT 选择键区/键帽（键帽显示不动）：${needle}`);
}
assert(!/--(?:t9|cos|dsw)-[a-z0-9-]+\s*:/.test(swapBody), "swapped 段零新增令牌声明（12 枚钩子契约 / 尺寸令牌不变）");
assertEq((source.match(/position:absolute;left:calc\(100% \+ 12px\);top:0/g) ?? []).length, 1,
  "键盘列锚定声明唯一（swapped 不重声明绝对右列锚点）");
assertEq((source.match(/min-height:100%;/g) ?? []).length, 1,
  "键盘列等高声明唯一（swapped 不重声明底边对齐参考线）");
assert((source.match(/--t9-key-h,44px/g) ?? []).length >= 2,
  "键帽自适应声明原样保留（整体左移 + 右列定宽两处，swapped 零改动）");

console.log("t9-mount-smoke: all assertions passed");
