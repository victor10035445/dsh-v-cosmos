/**
 * 提案级模型绑定解析冒烟（add-proposal-model-binding 1.3 / 4.1 投影）：
 *  - 优先级 `提案绑定 ?? 按钮绑定 ?? undefined`；
 *  - 形状容错（非对象 / 缺 provider 或 model / 空串 / effort 非非空字符串）；
 *  - 读盘异常（读回调抛错 / 缺失 / 非法 JSON）兜底未绑定且吞错；
 *  - 徽章文本 `provider · model[/effort]`；
 *  - scanProposal 可选 model 投影（合法才落键、追加于既有键序之后）。
 * 运行：node test/proposal-model-smoke.mjs
 */
import assert from "node:assert/strict";
import {
  modelBadgeLabel,
  normalizeModelBinding,
  proposalModelOfDoc,
  proposalModelOfState,
  readProposalModel,
  resolveExecutionModel,
  resolveModelFromRead
} from "../src/proposal-model.mjs";
import { scanProposal } from "../src/scan.mjs";

/* ── 1. 形状容错 + 归一化 ── */
{
  const proposal = { provider: "deepseek", model: "deepseek-chat", reasoningEffort: "max" };
  const low = { provider: "zhipu", model: "glm-4", reasoningEffort: "low" };
  assert.deepEqual(resolveExecutionModel({ proposal, button: low }), proposal, "提案绑定覆盖按钮绑定");
  assert.deepEqual(resolveExecutionModel({ proposal: undefined, button: low }), low, "无提案绑定 → 按钮绑定");
  assert.deepEqual(
    resolveExecutionModel({ proposal: { provider: "", model: "broken" }, button: low }),
    low,
    "提案绑定形状非法 → 按未绑定，按钮绑定照旧"
  );
  assert.deepEqual(
    resolveExecutionModel({ proposal: { provider: "p", model: "" }, button: low }),
    low,
    "提案绑定 model 空串 → 未绑定"
  );
  assert.deepEqual(
    resolveExecutionModel({ proposal: { provider: "p", model: "m" }, button: { provider: "b", model: "n" } }),
    { provider: "p", model: "m" },
    "无 effort 不落 reasoningEffort 键"
  );
  assert.equal(resolveExecutionModel({}), undefined, "两者皆无 → undefined");
  assert.equal(resolveExecutionModel({ proposal: "str", button: null }), undefined, "非法类型 → undefined");
  assert.equal(resolveExecutionModel(null), undefined, "无参数/空输入容错");

  assert.deepEqual(
    normalizeModelBinding({ provider: " p ", model: " m ", reasoningEffort: " high " }),
    { provider: "p", model: "m", reasoningEffort: "high" },
    "三键 trim 归一、键序固定"
  );
  assert.deepEqual(
    normalizeModelBinding({ provider: "p", model: "m", reasoningEffort: 7 }),
    { provider: "p", model: "m" },
    "reasoningEffort 非字符串 → 丢 effort 键、保留模型"
  );
  assert.deepEqual(
    normalizeModelBinding({ provider: "p", model: "m", reasoningEffort: "   " }),
    { provider: "p", model: "m" },
    "reasoningEffort 纯空白 → 视为缺省"
  );
  assert.deepEqual(
    normalizeModelBinding({ provider: "p", model: "m", extra: 1 }),
    { provider: "p", model: "m" },
    "未知键不进入解析结果"
  );
  for (const bad of [null, undefined, 42, "p/m", [], {}, { provider: "p" }, { model: "m" }, { provider: " ", model: "m" }, { provider: "p", model: ["m"] }]) {
    assert.equal(normalizeModelBinding(bad), undefined, "非法形状 → undefined");
  }
}

/* ── 2. 徽章文本 ── */
{
  assert.equal(modelBadgeLabel({ provider: "deepseek", model: "deepseek-chat", reasoningEffort: "max" }), "deepseek · deepseek-chat/max");
  assert.equal(modelBadgeLabel({ provider: "deepseek", model: "deepseek-chat" }), "deepseek · deepseek-chat");
  assert.equal(modelBadgeLabel({ provider: "", model: "x" }), null, "非法形状 → null（不渲染）");
  assert.equal(modelBadgeLabel(null), null);
}

/* ── 3. 状态/锚点文档宽容读取 ── */
{
  const model = { provider: "deepseek", model: "deepseek-chat", reasoningEffort: "high" };
  const doc = { version: 1, state: "created", setBy: "x", at: 1, model };
  assert.deepEqual(proposalModelOfDoc(doc), model, "文档对象读取 model");
  assert.equal(proposalModelOfDoc({ ...doc, model: "bad" }), undefined, "非法 model 按无键");
  assert.equal(proposalModelOfDoc(null), undefined);
  assert.deepEqual(proposalModelOfState(JSON.stringify(doc)), model, ".state.json 原文读取");
  assert.equal(proposalModelOfState("{broken"), undefined, "非法 JSON → 未绑定");
  assert.equal(proposalModelOfState(JSON.stringify([model])), undefined, "数组 → 未绑定");
  assert.equal(proposalModelOfState(JSON.stringify({ ...doc, model: { provider: "p" } })), undefined, "缺 model 字段 → 未绑定");
  assert.equal(proposalModelOfState(null), undefined);
}

/* ── 4. 读盘异常兜底（吞错） ── */
{
  const button = { provider: "button-p", model: "button-m" };
  let reads = 0;
  const throwing = () => {
    reads += 1;
    throw new Error("EACCES");
  };
  assert.equal(readProposalModel(throwing, "C:/ws/openspec/changes/add-x"), undefined, "读盘异常 → 未绑定且不外抛");
  assert.equal(reads, 1);
  assert.deepEqual(resolveModelFromRead(throwing, "C:/x", button), button, "读盘异常 → 回落按钮绑定");
  assert.equal(readProposalModel(() => "not json", "C:/x"), undefined, "非法 JSON → 未绑定");
  assert.deepEqual(resolveModelFromRead(() => JSON.stringify({ version: 1, state: "created", model: { provider: "proposal-p", model: "proposal-m" } }), "C:/x", button), { provider: "proposal-p", model: "proposal-m" }, "读成功 → 提案覆盖按钮");
  assert.equal(readProposalModel(() => "", ""), undefined, "空目录 → 未读盘");
  assert.equal(readProposalModel(null, "C:/x"), undefined, "回调缺席 → 未绑定");
}

/* ── 5. scanProposal 可选 model 投影（4.1） ── */
{
  const model = { provider: "deepseek", model: "deepseek-chat", reasoningEffort: "high" };
  const withModel = scanProposal("add-x", "/x", () => "- [ ] a", () => 7, () => JSON.stringify({ version: 1, state: "reviewed", setBy: "cosmos-review", at: 123, model }));
  assert.deepEqual(withModel.model, model, "合法 model 投影进恒星记录");
  assert.deepEqual(
    Object.keys(withModel),
    ["id", "name", "lifecycle", "setBy", "at", "tasks", "birthMs", "model"],
    "既有 lifecycle 投影键序不变，model 可选追加在末尾"
  );
  const without = scanProposal("add-y", "/y", () => "- [ ] a", () => 7, () => JSON.stringify({ version: 1, state: "created", setBy: "x", at: 1 }));
  assert.equal("model" in without, false, "无 model 不落键");
  const invalid = scanProposal("add-z", "/z", () => "", () => 7, () => JSON.stringify({ version: 1, state: "created", model: { provider: "p" } }));
  assert.equal("model" in invalid, false, "非法 model 不投影");
  const broken = scanProposal("add-b", "/b", () => "", () => 7, () => "{broken");
  assert.equal("model" in broken, false, "坏 JSON 不投影");
}

console.log("proposal-model-smoke: all assertions passed");
