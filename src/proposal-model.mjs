/**
 * 提案级模型绑定解析（add-proposal-model-binding 1.1/1.2）。
 *
 * 契约（cosmos-spec/CONTRACT.md §2/§3）可选 `model` 键与按钮模型同构：
 * `{ provider, model, reasoningEffort? }`。本模块是形状容错与优先级链的**唯一实现**：
 *
 *   resolveExecutionModel(input) = 提案绑定 ?? 按钮绑定 ?? undefined
 *
 * 读取容错（读取方恒不抛错）：
 *  - 非对象 / 缺 `provider` 或 `model` / 任一为空串或纯空白 → 未绑定；
 *  - `reasoningEffort` 非非空字符串（缺失、空串、数字、对象…）→ 仅丢弃 effort 键，保留模型；
 *  - 产出键序固定 provider → model → reasoningEffort（无 effort 不落该键）。
 *
 * **v1 无点火期目录校验**：模型目录只在浏览器半区可得，服务端投递路径没有目录读面。
 * 这里只做形状容错 + 优先级；目录外模型由既有 `selectModel` 失败语义显式暴露。
 * 未来若目录快照管道可得，通过本函数第二可选入参 `catalogSnapshot` 接入即可（v1 不使用），
 * 不改变现有 `(input)` 调用方与契约。
 *
 * 读盘异常（文件缺失 / 已归档 / 非法 JSON / 权限异常）→ 未绑定并吞错（按钮绑定照旧）。
 */

/**
 * 单键宽容归一：非法/空形状 → undefined；只保留契约三键（无 effort 不输出该键）。
 * @param {unknown} raw `.state.json` / 锚点 / 按钮里的 `model` 原值
 * @returns {{provider: string, model: string, reasoningEffort?: string}|undefined}
 */
export function normalizeModelBinding(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const provider = typeof raw.provider === "string" ? raw.provider.trim() : "";
  const id = typeof raw.model === "string" ? raw.model.trim() : "";
  if (!provider || !id) return undefined;
  const effort = typeof raw.reasoningEffort === "string" ? raw.reasoningEffort.trim() : "";
  return effort ? { provider, model: id, reasoningEffort: effort } : { provider, model: id };
}

/**
 * 执行期模型优先级解析（唯一实现）：提案绑定 ?? 按钮绑定 ?? undefined。
 * `catalogSnapshot` 是未来目录校验扩展点；v1 明确不读、不做目录过滤。
 * @param {{proposal?: unknown, button?: unknown}} [input]
 * @param {unknown} [catalogSnapshot] 预留（v1 不参与判定）
 * @returns {{provider: string, model: string, reasoningEffort?: string}|undefined}
 */
export function resolveExecutionModel(input = {}, catalogSnapshot = null) {
  void catalogSnapshot; // v1：无点火期目录校验（见文件头）
  return normalizeModelBinding(input?.proposal) ?? normalizeModelBinding(input?.button);
}

/**
 * 文档对象 → 提案 `model`（锚点 / `.state.json` 读取方共用）。
 * 文档形状是否满足整个状态契约由各自调用方决定；本函数只宽容读取 `model` 键。
 * @param {unknown} doc JSON 解析后的对象
 * @returns {{provider: string, model: string, reasoningEffort?: string}|undefined}
 */
export function proposalModelOfDoc(doc) {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return undefined;
  return normalizeModelBinding(doc.model);
}

/**
 * `.state.json` 原文 → 提案 `model`。非法 JSON / 非对象 / 非法 `model` → undefined。
 * @param {unknown} text `.state.json` 全文
 * @returns {{provider: string, model: string, reasoningEffort?: string}|undefined}
 */
export function proposalModelOfState(text) {
  if (typeof text !== "string") return undefined;
  try {
    return proposalModelOfDoc(JSON.parse(text));
  } catch {
    return undefined;
  }
}

/**
 * 读盘并解析提案绑定：回调缺失/抛错/目录为空 → 未绑定；任何失败恒吞错、SHALL NOT 外抛。
 * @param {((proposalDir: string) => unknown)|null|undefined} readState 宿主注入读回调
 * @param {unknown} proposalDir 提案目录
 * @returns {{provider: string, model: string, reasoningEffort?: string}|undefined}
 */
export function readProposalModel(readState, proposalDir) {
  const dir = typeof proposalDir === "string" ? proposalDir.trim() : "";
  if (!dir || typeof readState !== "function") return undefined;
  let text = null;
  try {
    text = readState(dir);
  } catch {
    return undefined;
  }
  return proposalModelOfState(text);
}

/**
 * 读 `.state.json` → 按「提案绑定 ?? 按钮绑定」解析；读盘/解析失败按提案未绑定兜底。
 * @param {((proposalDir: string) => unknown)|null|undefined} readState
 * @param {unknown} proposalDir
 * @param {unknown} buttonModel
 * @returns {{provider: string, model: string, reasoningEffort?: string}|undefined}
 */
export function resolveModelFromRead(readState, proposalDir, buttonModel) {
  return resolveExecutionModel({
    proposal: readProposalModel(readState, proposalDir),
    button: buttonModel
  });
}

/**
 * 徽章文本（投影/呈现共用）：`provider · model[/effort]`；未绑定 → null（不渲染）。
 * @param {unknown} raw 模型绑定原值（内部宽容归一）
 * @returns {string|null}
 */
export function modelBadgeLabel(raw) {
  const model = normalizeModelBinding(raw);
  if (model === undefined) return null;
  return `${model.provider} · ${model.model}${model.reasoningEffort === undefined ? "" : "/" + model.reasoningEffort}`;
}
