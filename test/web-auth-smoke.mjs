/**
 * 路由准入策略冒烟（fix-cosmos-webroute-auth 1.3 / spec「自有 API 路由准入声明」）：
 *  - loopback 四形态（127.0.0.1 / ::1 / [::1] / localhost）命中与端口剥离；
 *  - IPv6 方括号形态与 host 头大小写不敏感；
 *  - 局域网 IP / 远端主机名拒绝；
 *  - host 缺失 / 空串 / 非法回落 false（required，宁严勿宽）；
 *  - Headers 与 Record 两种请求头形等价；
 *  - routeAuthSelector 输出两枚举值、逐请求求值。
 * 运行：node test/web-auth-smoke.mjs
 */
import assert from "node:assert/strict";
import { isLoopbackAuthority, routeAuthSelector } from "../src/web-auth.mjs";

/** Record 形请求头（宿主 WebAuthRequest.headers 的 Record 分支）。 */
const record = (host) => ({ host });

/* ── 1. Record 请求头形：loopback 四形态 + 端口剥离 + 大小写 ── */
assert.equal(isLoopbackAuthority(record("127.0.0.1")), true, "127.0.0.1 命中");
assert.equal(isLoopbackAuthority(record("::1")), true, "::1 命中");
assert.equal(isLoopbackAuthority(record("[::1]")), true, "[::1] 命中（IPv6 方括号形态）");
assert.equal(isLoopbackAuthority(record("localhost")), true, "localhost 命中");
assert.equal(isLoopbackAuthority(record("127.0.0.1:3080")), true, "127.0.0.1:port 剥离命中");
assert.equal(isLoopbackAuthority(record("[::1]:3080")), true, "[::1]:port 剥离命中");
assert.equal(isLoopbackAuthority(record("localhost:3080")), true, "localhost:port 剥离命中");
assert.equal(isLoopbackAuthority(record("LOCALHOST:3080")), true, "host 大小写不敏感");
assert.equal(isLoopbackAuthority({ Host: "127.0.0.1:3080" }), true, "头名大小写不敏感（Host 键）");
assert.equal(isLoopbackAuthority({ host: ["127.0.0.1:3080"] }), true, "Record 数组值取首个字符串");

/* ── 2. 非 loopback 拒绝：局域网 IP / 远端主机名 / 仿冒后缀 ── */
assert.equal(isLoopbackAuthority(record("192.168.1.23")), false, "局域网 IP 拒绝");
assert.equal(isLoopbackAuthority(record("10.0.0.5:8080")), false, "局域网 IP:port 拒绝");
assert.equal(isLoopbackAuthority(record("example.com")), false, "远端主机名拒绝");
assert.equal(isLoopbackAuthority(record("cosmos.example.com:443")), false, "远端主机名:port 拒绝");
assert.equal(isLoopbackAuthority(record("evil.localhost")), false, "仿冒 localhost 后缀拒绝");
assert.equal(isLoopbackAuthority(record("[::2]")), false, "非 loopback IPv6 拒绝");

/* ── 3. host 缺失 / 空串 / 非法 → false（回落 required） ── */
assert.equal(isLoopbackAuthority(null), false, "null 请求头 → false");
assert.equal(isLoopbackAuthority(undefined), false, "undefined 请求头 → false");
assert.equal(isLoopbackAuthority({}), false, "host 缺失 → false");
assert.equal(isLoopbackAuthority(record("")), false, "host 空串 → false");
assert.equal(isLoopbackAuthority(record("   ")), false, "host 空白 → false");
assert.equal(isLoopbackAuthority(record("127.0.0.1:abc")), false, "非法端口 → false");
assert.equal(isLoopbackAuthority(record("[::1]junk")), false, "方括号后垃圾 → false");
assert.equal(isLoopbackAuthority(record(":8080")), false, "空 host 带端口 → false");
assert.equal(isLoopbackAuthority(record("::1:3080")), false, "裸 IPv6 带端口（无方括号）→ false");
assert.equal(isLoopbackAuthority(record("not a host")), false, "含空白主机名 → false");

/* ── 4. Headers 与 Record 两形等价（真 / 假两侧） ── */
const headersOf = (host) => new Headers({ host });
assert.equal(
  isLoopbackAuthority(headersOf("127.0.0.1:3080")),
  isLoopbackAuthority(record("127.0.0.1:3080")),
  "Headers ≡ Record（loopback 带端口）"
);
assert.equal(isLoopbackAuthority(headersOf("[::1]")), true, "Headers [::1] 命中");
assert.equal(isLoopbackAuthority(headersOf("localhost")), true, "Headers localhost 命中");
assert.equal(
  isLoopbackAuthority(headersOf("192.168.1.23")),
  isLoopbackAuthority(record("192.168.1.23")),
  "Headers ≡ Record（远端）"
);
assert.equal(isLoopbackAuthority(new Headers()), false, "空 Headers → false");
assert.equal(isLoopbackAuthority(headersOf("")), false, "Headers host 空串 → false");

/* ── 5. 选择器：输出两枚举值、逐请求求值（同一实例按请求分流） ── */
const selector = routeAuthSelector();
assert.equal(typeof selector, "function", "routeAuthSelector 返回函数");
const req = (headers) => ({ headers, url: new URL("http://x/api/dsh-v-cosmos/scene"), method: "GET" });
assert.equal(selector(req(record("127.0.0.1:3080"))), "anonymous", "loopback → anonymous");
assert.equal(selector(req(headersOf("localhost"))), "anonymous", "Headers localhost → anonymous");
assert.equal(selector(req(record("192.168.1.23"))), "required", "局域网 → required");
assert.equal(selector(req({})), "required", "host 缺失 → required");
assert.equal(selector(req(new Headers())), "required", "空 Headers → required");
assert.equal(selector(null), "required", "空 request → required");
assert.equal(selector(undefined), "required", "undefined request → required");
assert.equal(selector({}), "required", "无 headers → required");
for (const input of [
  req(record("127.0.0.1")),
  req(record("10.0.0.1")),
  req({}),
  req(null),
  null,
  undefined
]) {
  const out = selector(input);
  assert.ok(out === "anonymous" || out === "required", "输出值域锁定 WebAuthPolicy 两枚举（不发 deny）");
  assert.notEqual(out, "deny", "MUST NOT 输出 deny");
}

console.log("web-auth-smoke: all assertions passed");
