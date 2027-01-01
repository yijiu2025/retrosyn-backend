#!/usr/bin/env python3
"""5007 管理后台静态站与后端 API 链路探针（纯标准库，兼容 Python 3.6+）。

部署后由 scripts/server-deploy/retrosyn-deploy.sh 调用，用于拦截以下回归：
  1. /challenge.html 引用的 chunk 404（前端挑战页起不来）；
  2. 5007 缺少 /api/ 反代，POST /api/firewall/v1/challenge/issue 落到静态文件返回 405；
  3. /api/ 反代绕公网而非本机回环，导致后端把所有用户当成同一 IP；
  4. HTTP 部署下 fw_verified 仍带 Secure，浏览器丢弃 cookie 造成验证死循环。

用法：
    python3 probe_admin_link.py [--base http://127.0.0.1:5007] [--conf /www/server/panel/vhost/nginx/retrosyn-admin.conf]
"""
import argparse
import json
import re
import sys
import urllib.error
import urllib.request
from urllib.parse import urljoin

ASSET_RE = re.compile(r'(?:src|href)="(\./assets/[A-Za-z0-9_.-]+\.(?:js|css))"')


def request(base, path, method="GET", data=None):
    url = urljoin(base.rstrip("/") + "/", path.lstrip("/"))
    req = urllib.request.Request(url, data=data, method=method)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            return resp.status, resp.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read().decode("utf-8", errors="replace")
    except Exception as exc:  # noqa: BLE001
        return 0, "%s: %s" % (type(exc).__name__, exc)


def check_conf(path):
    try:
        with open(path, encoding="utf-8") as f:
            text = f.read()
    except OSError as exc:
        return ["无法读取 nginx 配置 %s：%s" % (path, exc)]
    m = re.search(r"location\s+/api/\s*\{([^{}]*)\}", text)
    if not m:
        return ["nginx 配置缺少 location /api/（挑战页同源接口将 405）"]
    block = m.group(1)
    out = []
    if "proxy_pass http://127.0.0.1:8388;" not in block:
        out.append("location /api/ 未反代到本机回环 127.0.0.1:8388（绕公网会丢失真实客户端 IP）")
    if "proxy_cookie_flags fw_verified nosecure;" not in block:
        out.append("location /api/ 缺少 proxy_cookie_flags fw_verified nosecure（HTTP 下 Secure cookie 会被丢弃）")
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:5007")
    ap.add_argument("--conf", default="")
    args = ap.parse_args()

    issues = []

    status, _ = request(args.base, "/")
    if status != 200:
        issues.append("GET / 期望 200，实际 %s" % status)

    status, body = request(args.base, "/challenge.html?return=%2F")
    if status != 200:
        issues.append("GET /challenge.html 期望 200，实际 %s" % status)
    else:
        assets = sorted(set(ASSET_RE.findall(body)))
        if not assets:
            issues.append("/challenge.html 未解析到任何 JS/CSS 引用")
        for ref in assets:
            st, _ = request(args.base, urljoin("/challenge.html", ref))
            if st != 200:
                issues.append("挑战页资源 %s 期望 200，实际 %s" % (ref, st))

    status, body = request(args.base, "/api/firewall/v1/challenge/issue", "POST", b"{}")
    # 200（已被挑战 / 回环受信任）或 403（公网未被挑战）都可能，只要响应是后端
    # challenge 服务的 JSON（含 ok 字段），即证明 /api/ 反代生效；缺反代会返回 nginx 405 HTML。
    if status not in (200, 403):
        issues.append("POST /api/firewall/v1/challenge/issue 期望 200/403，实际 %s（缺 /api/ 反代会返回 405）" % status)
    else:
        try:
            data = json.loads(body)
        except ValueError:
            issues.append("challenge/issue 响应非 JSON（未到达后端服务）")
        else:
            if not isinstance(data, dict) or "ok" not in data:
                issues.append("challenge/issue 响应结构异常：%s" % body[:120])

    if args.conf:
        issues.extend(check_conf(args.conf))

    if issues:
        for it in issues:
            print("FAIL:", it)
        return 1
    print("PASS: %s 静态站 + 挑战页 + /api 反代链路完整" % args.base)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
