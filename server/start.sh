#!/usr/bin/env bash
# Anki Web NG 同步转发服务器（relay）启动脚本。
# 说明：relay 只是 HTTP 转发代理——把请求转发到用户指定的上游同步服务器（如 AnkiWeb 或自建同步服务），
#       不存储数据、不解析同步协议、不做认证。产品后端只有 server/relay.mjs。
#
# 默认：监听 127.0.0.1:8081；目标由请求路径 /t/<base64url(target)>/...、X-Anki-Target 头或 RELAY_TARGET 指定。
# 用法：
#   ./server/start.sh
#   ./server/start.sh --port 8081 --target https://sync.ankiweb.net
#   RELAY_PORT=8081 RELAY_TARGET=https://sync.ankiweb.net ./server/start.sh
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NODE_BIN="${NODE:-node}"

usage() {
  cat <<'EOF'
用法: ./server/start.sh [选项]

Anki Web NG 同步转发服务器（relay，仅转发；不是同步服务器，不存储数据）

选项:
  --host <地址>              设置 RELAY_HOST（默认 127.0.0.1）
  --port <端口>              设置 RELAY_PORT（默认 8081；0 表示随机端口）
  --target <url>             设置 RELAY_TARGET（默认上游，http/https 绝对 URL；默认空）
  --allowed-hosts <列表>     设置 RELAY_ALLOWED_HOSTS（逗号分隔 host 白名单；默认空=任意）
  --max-body-bytes <字节>    设置 RELAY_MAX_BODY_BYTES（默认 268435456 = 256MB；0=不限制）
  --upstream-timeout-ms <ms> 设置 RELAY_UPSTREAM_TIMEOUT_MS（默认 120000；0=不限制）
  --insecure-tls             设置 RELAY_INSECURE_TLS=1（跳过上游 HTTPS 证书校验，仅用于自签证书测试）
  -h, --help                 显示本帮助

目标选择优先级：/t/<base64url(targetBase)>/<rest> 路径 > X-Anki-Target 请求头 > RELAY_TARGET。
客户端 endpoint 约定：http://127.0.0.1:8081/t/<base64url(targetBase)>/

示例:
  ./server/start.sh
  ./server/start.sh --port 8081 --target https://sync.ankiweb.net
  RELAY_TARGET=https://sync.example.com/anki ./server/start.sh
  RELAY_ALLOWED_HOSTS=sync.ankiweb.net,sync.example.com ./server/start.sh
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --host)
      [[ $# -ge 2 ]] || { echo "错误: --host 需要一个参数" >&2; exit 2; }
      export RELAY_HOST="$2"; shift 2 ;;
    --port)
      [[ $# -ge 2 ]] || { echo "错误: --port 需要一个参数" >&2; exit 2; }
      export RELAY_PORT="$2"; shift 2 ;;
    --target)
      [[ $# -ge 2 ]] || { echo "错误: --target 需要一个参数" >&2; exit 2; }
      export RELAY_TARGET="$2"; shift 2 ;;
    --allowed-hosts)
      [[ $# -ge 2 ]] || { echo "错误: --allowed-hosts 需要一个参数" >&2; exit 2; }
      export RELAY_ALLOWED_HOSTS="$2"; shift 2 ;;
    --max-body-bytes)
      [[ $# -ge 2 ]] || { echo "错误: --max-body-bytes 需要一个参数" >&2; exit 2; }
      export RELAY_MAX_BODY_BYTES="$2"; shift 2 ;;
    --upstream-timeout-ms)
      [[ $# -ge 2 ]] || { echo "错误: --upstream-timeout-ms 需要一个参数" >&2; exit 2; }
      export RELAY_UPSTREAM_TIMEOUT_MS="$2"; shift 2 ;;
    --insecure-tls) export RELAY_INSECURE_TLS=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "错误: 未知参数 $1" >&2; usage >&2; exit 2 ;;
  esac
done

if ! command -v "$NODE_BIN" >/dev/null 2>&1; then
  echo "错误: 找不到 Node.js（需要 Node 18+）；可用 NODE=/path/to/node ./server/start.sh 指定" >&2
  exit 1
fi

export RELAY_HOST="${RELAY_HOST:-127.0.0.1}"
export RELAY_PORT="${RELAY_PORT:-8081}"

cd "$SCRIPT_DIR"
exec "$NODE_BIN" "$SCRIPT_DIR/relay.mjs"
