#!/bin/bash
# usage: build.sh <pkg> <AppName> <html> <icon.png> <bgcolor> <out.apk> [update-url]
# update-url: 자동 업데이트용 최신 HTML 주소 (생략하면 GitHub Pages 주소, "" 이면 끔)
#
# 환경 변수
#   KS_FILE, KS_PASS   서명 키(release.jks)와 비밀번호. 필수. 공개 저장소에 절대 넣지 말 것
#   KEY_PASS           키 비밀번호 (생략하면 KS_PASS)
#   VERSION_NAME       예: 1.4.0 (생략하면 html의 <meta name="app-version">)
#   VERSION_CODE       정수, 이전보다 커야 업데이트 설치됨 (생략하면 VERSION_NAME에서 계산: 1.4.0 → 10400)
#   ICONMODE           smooth(기본) / pixel(최근접 축소, DotFLIP)
#   BT, AJ             build-tools 폴더, android.jar (생략하면 우분투 apt 경로)
set -e
PKG=$1; APP=$2; HTML=$3; ICON=$4; BG=$5; OUT=$6; URL=${7-https://zetmasin.github.io/$APP/index.html}
: "${KS_FILE:?KS_FILE (release.jks 경로) 필요}"; : "${KS_PASS:?KS_PASS (키 저장소 비밀번호) 필요}"
KEY_PASS=${KEY_PASS:-$KS_PASS}
VNAME=${VERSION_NAME:-$(sed -n 's/.*<meta name="app-version" content="\([0-9.]*\)".*/\1/p' "$HTML" | head -1)}
: "${VNAME:?버전 없음: VERSION_NAME 또는 html의 <meta name=app-version>}"
if [ -z "$VERSION_CODE" ]; then IFS=. read -r a b c <<<"${VNAME%%-*}"; VERSION_CODE=$(( ${a:-0}*10000 + ${b:-0}*100 + ${c:-0} )); fi
S=$(cd "$(dirname "$0")" && pwd)
BT=${BT:-/usr/lib/android-sdk/build-tools/29.0.3}; AJ=${AJ:-/usr/lib/android-sdk/platforms/android-23/android.jar}
W=${WORK:-$S/work}/$APP; rm -rf $W; mkdir -p $W/res/values $W/res/mipmap-anydpi-v26 $W/assets/www $W/src/${PKG//.//} $W/obj $W/out
sed "s/__PKG__/$PKG/g; s/__APP__/$APP/g; s/__VCODE__/$VERSION_CODE/g; s/__VNAME__/$VNAME/g" $S/tpl/AndroidManifest.xml > $W/AndroidManifest.xml
sed "s/__PKG__/$PKG/g; s/__APP__/$APP/g; s|__URL__|$URL|g" $S/tpl/MainActivity.java > $W/src/${PKG//.//}/MainActivity.java
python3 - "$HTML" "$S/tpl/shim.html" "$W/assets/www/index.html" <<'PY'
import sys
h=open(sys.argv[1],encoding='utf-8').read(); shim=open(sys.argv[2],encoding='utf-8').read()
i=h.find('<title>'); assert i>=0
open(sys.argv[3],'w',encoding='utf-8').write(h[:i]+shim+h[i:])
PY
cp $S/tpl/shim.html $W/assets/shim.html
python3 $S/icons.py "$ICON" $W/res "${ICONMODE:-smooth}" $W/icon-preview.png
cat > $W/res/values/colors.xml <<X
<resources><color name="ic_bg">$BG</color></resources>
X
cat > $W/res/mipmap-anydpi-v26/ic_launcher.xml <<X
<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android"><background android:drawable="@mipmap/ic_bgimg"/><foreground android:drawable="@mipmap/ic_fg"/></adaptive-icon>
X
$BT/aapt2 compile --dir $W/res -o $W/res.zip
$BT/aapt2 link -I $AJ --manifest $W/AndroidManifest.xml -A $W/assets -o $W/out/base.apk $W/res.zip --java $W/src --auto-add-overlay --min-sdk-version 24 --target-sdk-version 34 -0 html
javac -nowarn -source 8 -target 8 -bootclasspath $AJ -classpath $AJ -d $W/obj $(find $W/src -name '*.java') -Xlint:none 2>&1 | grep -v 'Picked up' || true; test -f $W/obj/${PKG//.//}/MainActivity.class
if [ -x $BT/d8 ]; then   # build-tools 31+ (GitHub Actions)
  (cd $W/obj && jar cf ../classes.jar .)
  $BT/d8 --min-api 24 --lib $AJ --output $W/out $W/classes.jar
else                      # build-tools 29 (우분투 apt)
  $BT/dx --dex --min-sdk-version=24 --output=$W/out/classes.dex $W/obj
fi
(cd $W/out && zip -q -j base.apk classes.dex)
$BT/zipalign -f -p 4 $W/out/base.apk $W/out/aligned.apk
KS_PASS="$KS_PASS" KEY_PASS="$KEY_PASS" $BT/apksigner sign --ks "$KS_FILE" --ks-pass env:KS_PASS --key-pass env:KEY_PASS --out "$OUT" $W/out/aligned.apk
$BT/apksigner verify -v "$OUT" | head -5
echo "versionName $VNAME / versionCode $VERSION_CODE"
ls -la "$OUT"
