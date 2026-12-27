#!/usr/bin/env bash
# 墨阶 InkLadder — macOS 构建脚本（无需 Xcode 工程，SwiftPM 编译 + 手工组装 .app）
#   用法：bash macos/build.sh              （本机架构）
#         UNIVERSAL=1 bash macos/build.sh  （arm64 + x86_64 通用二进制，CI 用）
#   产物：macos/dist/InkLadder.app 与 macos/dist/InkLadder-macOS.zip
set -euo pipefail
cd "$(dirname "$0")"

APP_NAME="InkLadder"
CONFIG="release"

echo "[1/4] swift build ($CONFIG) ..."
if [ "${UNIVERSAL:-0}" = "1" ]; then
  swift build -c "$CONFIG" --arch arm64 --arch x86_64
else
  swift build -c "$CONFIG"
fi

BIN=""
for c in \
  ".build/apple/Products/Release/$APP_NAME" \
  ".build/release/$APP_NAME" \
  ".build/arm64-apple-macosx/release/$APP_NAME" \
  ".build/x86_64-apple-macosx/release/$APP_NAME"; do
  if [ -f "$c" ]; then BIN="$c"; break; fi
done
if [ -z "$BIN" ]; then
  echo "找不到编译产物（.build 下无 $APP_NAME）" >&2
  exit 1
fi

echo "[2/4] 组装 InkLadder.app ..."
DIST="$PWD/dist"
APPDIR="$DIST/$APP_NAME.app"
rm -rf "$APPDIR"
mkdir -p "$APPDIR/Contents/MacOS" "$APPDIR/Contents/Resources/web"
cp "$BIN" "$APPDIR/Contents/MacOS/$APP_NAME"
cp "Info.plist" "$APPDIR/Contents/Info.plist"
cp "AppIcon.icns" "$APPDIR/Contents/Resources/AppIcon.icns"
printf 'APPL????' > "$APPDIR/Contents/PkgInfo"

# 内嵌与网页版/WPF 完全相同的前端（排除 tests/ 与 tools/）
rsync -a --delete \
  --exclude 'tests' --exclude 'tools' --exclude 'start-server.bat' \
  ../web/ "$APPDIR/Contents/Resources/web/"

echo "[3/4] ad-hoc 签名 ..."
codesign --force --deep --sign - "$APPDIR" >/dev/null 2>&1 || echo "（codesign 跳过：不影响本机运行）"

echo "[4/4] 打包 zip ..."
( cd "$DIST" && rm -f "$APP_NAME-macOS.zip" && ditto -c -k --keepParent "$APP_NAME.app" "$APP_NAME-macOS.zip" )

echo "完成："
echo "  $APPDIR"
echo "  $DIST/$APP_NAME-macOS.zip"