#!/bin/zsh
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
APP_DIR="/Users/hmc/Desktop/my workspace/vocalcheck-ai"
URL="http://127.0.0.1:3456"

if lsof -i :3456 >/dev/null 2>&1; then
  echo "VocalCheck AI 已在运行，正在打开浏览器..."
  open "$URL"
  exit 0
fi

echo "正在启动 VocalCheck AI..."
(sleep 1 && open "$URL") &
exec node "$APP_DIR/server.js"
