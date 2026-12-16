/**
 * DSH Web 路由准入策略纯逻辑（fix-cosmos-webroute-auth 1.1/1.2 / design D1–D4）。
 *
 * 宿主契约（DSH 0.3.0-rc.2 `dsh-host-webserver` 源码实证）：
 *  - `WebRoute.auth` 缺省 `required`（`auth ?? 'required'`）；可给固定策略或
 *    同步选择器 `(request: WebAuthRequest) => WebAuthPolicy`
 *    （`WebAuthPolicy = 'anonymous' | 'required' | 'deny'`）。
 *  - `WebAuthRequest.headers` 为 `Headers | Readonly<Record<string, string | readonly string[] | undefined>>`；
 *    `WebAuthRequest.url` 的 hostname 是占位值（`http://x` 基座），MUST NOT 作判定依据。
 *  - `'anonymous'` 准入下 handler 不接收 `peer`（宿主现状；插件端点不依赖 `peer`）。
 *
 * 判定：读请求头 `host`（去端口后的 host 部分）∈ loopback 集合
 * （`127.0.0.1` / `::1` / `[::1]` / `localhost`）→ `'anonymous'`（免凭据放行，
 * 本机技能链路与工具脚本可达）；其余（含缺失 / 非法）→ `'required'`
 * （远端无凭据仍 401，宁严勿宽）。
 * 零 node 内建依赖：宿主半区与冒烟直测共用。
 */

/** loopback authority 主机名集合（小写比较；IPv6 方括号形态独立收录）。 */
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1", "[::1]", "localhost"]);

/**
 * 取 `host` 请求头原始值（`Headers` 对象与宿主 `Record` 形双兼容；头名大小写不敏感）。
 * @param {Headers | Readonly<Record<string, string | readonly string[] | undefined>> | null | undefined} headers
 * @returns {string | null}
 */
function readHostHeader(headers) {
  if (headers === null || headers === undefined || typeof headers !== "object") return null;
  if (typeof headers.get === "function") {
    const value = headers.get("host");
    return typeof value === "string" ? value : null;
  }
  if (Array.isArray(headers)) return null;
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() !== "host") continue;
    const raw = headers[key];
    if (typeof raw === "string") return raw;
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (typeof item === "string") return item;
      }
    }
    return null;
  }
  return null;
}

/**
 * 从 `host` 请求头值解析 authority 的 host 部分；格式非法返回 null。
 * HTTP host 语法：`host[:port]`，IPv6 为 `[host][:port]`；端口段必须为 1–5 位
 * 数字。裸 IPv6（无方括号）与带端口形态有歧义，故只接受精确的 `::1`。
 * @param {string} value
 * @returns {string | null}
 */
function hostOfAuthority(value) {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("[")) {
    const close = trimmed.indexOf("]");
    if (close < 0) return null;
    const inner = trimmed.slice(1, close).toLowerCase();
    if (inner !== "::1") return null;
    const rest = trimmed.slice(close + 1);
    if (rest !== "" && !/^:\d{1,5}$/.test(rest)) return null;
    return "[::1]";
  }
  if (trimmed === "::1") return "::1";
  const colon = trimmed.indexOf(":");
  if (colon >= 0) {
    if (trimmed.indexOf(":", colon + 1) >= 0) return null;
    const host = trimmed.slice(0, colon).toLowerCase();
    const port = trimmed.slice(colon + 1);
    if (!host || !/^\d{1,5}$/.test(port)) return null;
    return host;
  }
  return trimmed.toLowerCase();
}

/**
 * 请求来源 authority 是否为 loopback（design D2：只认请求头 host）。
 * @param {Headers | Readonly<Record<string, string | readonly string[] | undefined>> | null | undefined} headers
 * @returns {boolean}
 */
export function isLoopbackAuthority(headers) {
  const raw = readHostHeader(headers);
  if (raw === null) return false;
  const host = hostOfAuthority(raw);
  return host !== null && LOOPBACK_HOSTS.has(host);
}

/**
 * 路由准入策略选择器工厂（design D1/D3）。
 * 输出值域锁定宿主 `WebAuthPolicy` 两枚举：loopback → `'anonymous'`，
 * 其余 → `'required'`（MUST NOT 返回 `'deny'`）。
 * @returns {(request: { headers?: unknown } | null | undefined) => "anonymous" | "required"}
 */
export function routeAuthSelector() {
  return (request) => {
    const headers = request !== null && typeof request === "object" ? request.headers : undefined;
    return isLoopbackAuthority(headers) ? "anonymous" : "required";
  };
}
