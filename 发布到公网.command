#!/bin/zsh
set -e
cd "/Users/hmc/Desktop/my workspace/vocalcheck-ai"

echo "1/4 检查前端 JS 语法..."
for f in public/*.js; do
  node --check "$f"
done

echo "2/4 执行 0 密钥安全审计..."
if grep -rnE "AIza[0-9A-Za-z_-]{20,}|sk-[0-9A-Za-z]{20,}|gho_[0-9A-Za-z]{20,}" public server.js README.md; then
  echo "❌ 检测到疑似明文密钥，已中止发布！"
  exit 1
fi
echo "✅ 安全审计通过（0 密钥泄露）"

echo "3/4 提交 main 分支并推送到 GitHub..."
git add -A
if ! git diff --cached --quiet; then
  git commit -m "Update VocoFix $(date '+%Y-%m-%d %H:%M')"
fi
git push origin main

echo "4/4 更新 gh-pages 公网静态站点..."
git branch -D gh-pages 2>/dev/null || true
git subtree split --prefix=public -b gh-pages
git push origin gh-pages --force

echo ""
echo "🎉 发布完成！等待 20 秒后刷新公网地址："
echo "👉 https://x573447800-star.github.io/vocofix/"
