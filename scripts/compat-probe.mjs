#!/usr/bin/env node
/**
 * DSH 兼容探针（harden-cosmos-dsh-compat-contract 2.1/2.2 / design D2）
 *
 * 用法：
 *   node scripts/compat-probe.mjs --base http://127.0.0.1:<port>
 *   DSH_WEB_URL=http://127.0.0.1:<port> node scripts/compat-probe.mjs
 *
 * 宿主段（自动断言；任一失败输出实际值与期望差异并非零退出）：
 *   - GET <base>/api/dsh-v-cosmos/scene  非 401 且响应 { ok: true }
 *   - GET <base>/api/dsh-v-cosmos/queue  返回 200
 *   - GET <base>/api/dsh-v-cosmos/config 返回 200
 *   三端点均为插件自有路由（/api/dsh-v-cosmos/ 前缀），MUST NOT 误指宿主级同名面。
 *   base 必须显式给出（--base 或 DSH_WEB_URL）；缺省拒绝运行（不猜测端口）。
 *
 * 客户端段（人工核查清单，如实标注人工，MUST NOT 伪装自动断言）：
 *   探针末尾打印浏览器 remote 面的人工核查清单与判定口径。
 *
 * 零新增依赖（仅 Node 内建 fetch）；不进 `npm test` 默认链（需运行中的实例）。
 */

import http from "node:http";
import https from "node:https";

const TIMEOUT_MS = 8000;

/** 解析 base：--base 参数优先于 DSH_WEB_URL；返回去尾斜杠的规范串或 null。 */
function resolveBase(argv) {
  let argBase = "";
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--base") {
      argBase = i + 1 < argv.length ? argv[i + 1] : "";
      i += 1;
    } else if (typeof arg === "string" && arg.startsWith("--base=")) {
      argBase = arg.slice("--base=".length);
    }
  }
  const raw = (argBase.trim() || String(process.env.DSH_WEB_URL ?? "").trim()).replace(/\/+$/, "");
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return raw;
  } catch {
    return null;
  }
}

/**
 * 单次 GET：{ kind: "response", status, body, text } 或 { kind: "network", message }。
 * 用 node:http(s) 且 `agent: false`（短连接，无残留 keep-alive 句柄——Windows 下
 * fetch/undici 与 process.exit 组合会触发 libuv 断言，故不用 fetch）。
 */
function probeGet(urlText) {
  return new Promise((resolve) => {
    let url;
    try {
      url = new URL(urlText);
    } catch (error) {
      resolve({ kind: "network", message: String(error?.message ?? error) });
      return;
    }
    const lib = url.protocol === "https:" ? https : http;
    const req = lib.request(
      url,
      { method: "GET", timeout: TIMEOUT_MS, agent: false },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let body = null;
          try {
            body = JSON.parse(text);
          } catch {
            body = null;
          }
          resolve({ kind: "response", status: res.statusCode ?? 0, body, text });
        });
        res.on("error", (error) => resolve({ kind: "network", message: String(error?.message ?? error) }));
      }
    );
    req.on("timeout", () => {
      req.destroy(new Error("timed out"));
    });
    req.on("error", (error) => resolve({ kind: "network", message: String(error?.message ?? error) }));
    req.end();
  });
}

/** 响应体摘要（失败输出用）。 */
function bodyHint(body, text) {
  if (body !== null && typeof body === "object") return "body.ok = " + JSON.stringify(body.ok);
  return text.length > 0 ? "响应非 JSON：" + JSON.stringify(text.slice(0, 80)) : "响应体为空";
}

/** 三项宿主断言（顺序固定，逐项给出实际 vs 期望）。 */
async function runHostChecks(base) {
  const checks = [];
  const scene = await probeGet(base + "/api/dsh-v-cosmos/scene");
  if (scene.kind === "network") {
    checks.push({
      name: "scene",
      pass: false,
      detail: "网络失败：" + scene.message + "；期望：非 401 且响应 { ok: true }"
    });
  } else {
    const non401 = scene.status !== 401;
    const bodyOk = scene.body !== null && typeof scene.body === "object" && scene.body.ok === true;
    checks.push({
      name: "scene",
      pass: non401 && bodyOk,
      detail:
        non401 && bodyOk
          ? "HTTP " + scene.status + "，body.ok = true"
          : "实际 HTTP " + scene.status + "（" + bodyHint(scene.body, scene.text) + "）；期望：非 401 且响应 { ok: true }"
    });
  }
  for (const [name, path] of [
    ["queue", "/api/dsh-v-cosmos/queue"],
    ["config", "/api/dsh-v-cosmos/config"]
  ]) {
    const res = await probeGet(base + path);
    if (res.kind === "network") {
      checks.push({ name, pass: false, detail: "网络失败：" + res.message + "；期望：HTTP 200" });
    } else {
      checks.push({
        name,
        pass: res.status === 200,
        detail: res.status === 200 ? "HTTP 200" : "实际 HTTP " + res.status + "；期望：HTTP 200"
      });
    }
  }
  return checks;
}

/** 客户端面人工核查清单（如实标注人工；不参与退出码）。 */
function printManualChecklist() {
  console.log("");
  console.log("=== 客户端面人工核查清单（人工；MUST NOT 当作自动断言） ===");
  console.log("浏览器 remote 面无法无浏览器依赖地断言——请人工在运行中的 DSH GUI 逐项确认：");
  console.log("");
  console.log("[人工] 1. 浮窗模型选择器候选非空");
  console.log("  判定口径：打开 Cosmos 浮窗的模型选择器下拉；候选列表非空（至少 1 个模型项），无「模型目录不可用」降级注记。");
  console.log("[人工] 2. 设置页「快捷动作」下拉非空且级别缺省最高");
  console.log("  判定口径：Cosmos 设置页 → 快捷动作；模型下拉候选非空；为按钮选择带等级元数据的模型后级别下拉可见且候选非空，级别缺省取该模型最高级（如 max/xhigh）。");
  console.log("[人工] 3. 设置页「星座动作」下拉非空且级别缺省最高");
  console.log("  判定口径：Cosmos 设置页 → 星座动作；同上口径（模型下拉非空；级别下拉可见且非空，缺省最高级）。");
}

async function main() {
  const base = resolveBase(process.argv.slice(2));
  if (base === null) {
    console.error(
      "compat-probe: 缺少 base——请通过 --base <url> 或 DSH_WEB_URL 环境变量指定运行中实例的 Web 地址（不猜测端口）"
    );
    process.exitCode = 2;
    return;
  }
  console.log("DSH 兼容探针：base = " + base);
  console.log("宿主段（自动断言；/api/dsh-v-cosmos/ 前缀插件自有路由）：");
  const checks = await runHostChecks(base);
  let failed = 0;
  for (const check of checks) {
    if (check.pass) {
      console.log("  [PASS] " + check.name + "：" + check.detail);
    } else {
      failed += 1;
      console.log("  [FAIL] " + check.name + "：" + check.detail);
    }
  }
  console.log("宿主段结果：" + (failed === 0 ? "全部通过（退出码 0）" : failed + " 项失败（退出码 1）"));
  printManualChecklist();
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error("compat-probe: 未预期错误：" + String(error?.stack ?? error));
  process.exitCode = 1;
});
