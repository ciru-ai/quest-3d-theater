#!/usr/bin/env bash
# Builds the Windows download on Linux: Theater.exe, the 3D Blu-ray converter, and the zip with everything in it.
# Everything it fetches is a fixed version checked by its fingerprint. Needs: bash, curl, tar, unzip, zip, npm.
set -euo pipefail
cd "$(dirname "$0")/.."; root=$PWD; out=$root/build; get=$out/get; mkdir -p "$get"
version=$(node -p 'require("./package.json").version')

fetch() { # url sha256 file
  [ -f "$get/$3" ] && echo "$2  $get/$3" | sha256sum -c --quiet 2>/dev/null && return
  echo "Fetching $3"; curl -fsSL -o "$get/$3" "$1"; echo "$2  $get/$3" | sha256sum -c --quiet
}
fetch https://github.com/mstorsjo/llvm-mingw/releases/download/20261215/llvm-mingw-20261215-ucrt-ubuntu-22.04-x86_64.tar.xz 7f4e94c4c3a22644d55d161c15c3c0cb4aae2373a83af87e460bb8c0af7058be mingw.tar.xz &
fetch https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/1.0.4443.33 a570cb0767db31c525040c4f889aa32cedbd71ff92d5fc2e0e98b85f9530d44b webview2.zip &
fetch https://nodejs.org/dist/v26.15.1/win-x64/node.exe b1ace379282a421fdd144e7b4b6870bec23daba268f8919e3405b307d7c5500e node.exe &
fetch https://raw.githubusercontent.com/nodejs/node/v26.15.1/LICENSE 1566d3e45ef9276ddbf693d9eb7e4fa60d25261c13f9feebb800158294d88cc8 node-LICENSE &
wait
[ -d "$out/mingw" ] || { mkdir -p "$out/mingw"; tar xf "$get/mingw.tar.xz" -C "$out/mingw" --strip-components=1; }
[ -d "$out/webview2" ] || unzip -qo "$get/webview2.zip" -d "$out/webview2"
cc=$out/mingw/bin/x86_64-w64-mingw32-clang; obj=$out/obj; mkdir -p "$obj"

# The 3D decoder is built twice, for older and for newer processors, and picks the right one when it starts.
cd "$root/tools/disc3d"; flags="-std=gnu11 -O3 -flax-vector-conversions -Wno-override-init"
$cc $flags -march=x86-64-v2 -DHAS_X86_64_V3 -c edge264/src/edge264.c -o "$obj/edge264.o" &
$cc $flags -march=x86-64-v3 -DVARIANT=X86_64_V3 '-DADD_VARIANT(f)=f##_v3' -c edge264/src/edge264.c -o "$obj/edge264_v3.o" &
u=libudfread/src; mkdir -p "$obj/udf"
printf '#define HAVE_FCNTL_H 1\n#define HAVE_UNISTD_H 1\n#define HAVE_SYS_STAT_H 1\n' > "$obj/udf/config.h"
sed -e 's/@[A-Z_]*MAJOR@/1/' -e 's/@[A-Z_]*MINOR@/3/' -e 's/@[A-Z_]*MICRO@/0/' $u/udfread-version.h.in > "$obj/udf/udfread-version.h"
for f in ecma167 udf_fs udf_volume udfread default_blockinput udfread-version; do $cc -std=gnu11 -O2 -I"$obj/udf" -I$u -DHAVE_CONFIG_H -include "$obj/udf/config.h" -c $u/$f.c -o "$obj/udf/$f.o" & done; wait
mkdir -p "$root/bin"; $cc -std=gnu11 -O3 -march=x86-64-v2 -I. -static -s disc3d.c "$obj"/edge264.o "$obj"/edge264_v3.o "$obj"/udf/*.o -lshell32 -lpthread -o "$root/bin/disc3d.exe"

mkdir -p "$obj/inc"; echo '#include <eventtoken.h>' > "$obj/inc/EventToken.h"   # Linux tells upper and lower case apart
cd "$root/windows"; "$out/mingw/bin/x86_64-w64-mingw32-windres" Theater.rc -O coff -o "$obj/res.o"
"$cc++" -std=c++17 -O2 -s -static -municode -mwindows -Wall -Wno-missing-field-initializers -isystem "$obj/inc" -isystem "$out/webview2/build/native/include" Theater.cpp "$obj/res.o" "$out/webview2/build/native/x64/WebView2Loader.dll.lib" -lole32 -lshell32 -luser32 -lgdi32 -ldwmapi -lcomctl32 -loleaut32 -luuid -o "$obj/Theater.exe"

# Put the download together.
name="Quest 3D Theater"; d="$out/stage/$name"; rm -rf "$out/stage"; mkdir -p "$d/app/bin" "$d/licenses"
cp "$obj/Theater.exe" "$out/webview2/build/native/x64/WebView2Loader.dll" "$d/"; cp "$get/node.exe" "$root/package.json" "$root/package-lock.json" "$d/app/"; cp "$root/bin/disc3d.exe" "$d/app/bin/"
cp -r "$root/server" "$root/public" "$root/desk" "$d/app/"; (cd "$d/app" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --silent)
# Of three.js only the parts the theater uses.
t="$d/app/node_modules/three"; find "$t" -type f ! -path '*/build/three.module.js' ! -path '*/build/three.core.js' ! -path '*/geometries/RoundedBoxGeometry.js' ! -name LICENSE ! -path "$t/package.json" -delete; find "$t" -type d -empty -delete
cp "$root/LICENSE" "$root/THIRD-PARTY.md" "$d/licenses/"; cp "$root/public/fonts/LICENSES.txt" "$d/licenses/fonts.txt"; cp "$get/node-LICENSE" "$d/licenses/node.txt"; cp "$out/webview2/LICENSE.txt" "$d/licenses/webview2.txt"; cp "$root/tools/disc3d/edge264/LICENSE_BSD.txt" "$d/licenses/edge264.txt"; cp "$root/tools/disc3d/libudfread/COPYING" "$d/licenses/libudfread.txt"
cd "$out/stage"; zip -qr9 "$out/Quest-3D-Theater-$version-windows.zip" "$name"; ls -la "$out"/*.zip; sha256sum "$out"/*.zip
