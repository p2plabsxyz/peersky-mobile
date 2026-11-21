#!/usr/bin/env bash
# Builds the speech engine AI Chat's voice mode speaks with on iOS:
# sherpa-onnx 2.0.1 (Apache-2.0) from its source, with the onnxruntime build
# its iOS script uses. Both downloads are pinned by SHA-256. The result goes
# in modules/peersky-voice/ios/Frameworks (not in git), where the voice
# module's podspec finds it. Run it once before `pod install`; without it the
# app still builds, and voice mode says spoken answers are not in this build.
#
# Needs Xcode and CMake on PATH (or CMAKE=/path/to/cmake). Built and checked
# with CMake 3.31.
#   scripts/build-voice-ios.sh [work-dir]
set -euo pipefail

SHERPA_VERSION=2.0.1
SHERPA_URL="https://github.com/k2-fsa/sherpa-onnx/archive/refs/tags/v${SHERPA_VERSION}.tar.gz"
SHERPA_SHA256=24ecc0fccf6344c2556e7c229c849e9f61bf9456b915615197d85f35e3f177e7
ORT_VERSION=1.28.2
ORT_URL="https://github.com/csukuangfj/onnxruntime-libs/releases/download/v${ORT_VERSION}/onnxruntime-ios-static-xcframework-${ORT_VERSION}.xcframework.zip"
ORT_SHA256=2c2299acbb461d26d4bac4bc85985d40e7c7177ed6072703ae0846d88b0b4599

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/modules/peersky-voice/ios/Frameworks"
WORK="${1:-$(mktemp -d)}"
CMAKE="${CMAKE:-cmake}"
JOBS="${JOBS:-$(sysctl -n hw.ncpu)}"
# CMake 4 turns away the older projects sherpa-onnx builds with unless told
# they are fine; CMake 3 does not read this.
export CMAKE_POLICY_VERSION_MINIMUM="${CMAKE_POLICY_VERSION_MINIMUM:-3.5}"
mkdir -p "$WORK"
cd "$WORK"

fetch () {
  local url=$1 file=$2 want=$3
  if [ ! -f "$file" ]; then curl -fsSL -o "$file.part" "$url" && mv "$file.part" "$file"; fi
  local got
  got=$(shasum -a 256 "$file" | cut -d' ' -f1)
  if [ "$got" != "$want" ]; then
    echo "$file does not match its SHA-256 ($got)" >&2
    rm -f "$file"
    exit 1
  fi
}

fetch "$SHERPA_URL" "sherpa-onnx-$SHERPA_VERSION.tar.gz" "$SHERPA_SHA256"
fetch "$ORT_URL" "onnxruntime-$ORT_VERSION.zip" "$ORT_SHA256"

rm -rf "sherpa-onnx-$SHERPA_VERSION" ort
tar -xzf "sherpa-onnx-$SHERPA_VERSION.tar.gz"
mkdir ort
unzip -q "onnxruntime-$ORT_VERSION.zip" -d ort
ORT="$WORK/ort/onnxruntime.xcframework"
SRC="$WORK/sherpa-onnx-$SHERPA_VERSION"

# The device, and simulators on Apple silicon and Intel Macs.
build () {
  local platform=$1 slice=$2 dir=$3
  SHERPA_ONNXRUNTIME_LIB_DIR="$ORT/$slice" \
  SHERPA_ONNXRUNTIME_INCLUDE_DIR="$ORT/$slice/onnxruntime.framework/Headers" \
  "$CMAKE" -S "$SRC" -B "$WORK/$dir" \
    -DCMAKE_TOOLCHAIN_FILE="$SRC/toolchains/ios.toolchain.cmake" \
    -DPLATFORM="$platform" -DENABLE_BITCODE=0 -DENABLE_ARC=1 -DENABLE_VISIBILITY=0 \
    -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$WORK/install" -DBUILD_SHARED_LIBS=OFF \
    -DSHERPA_ONNX_ENABLE_PYTHON=OFF -DSHERPA_ONNX_ENABLE_BINARY=OFF -DSHERPA_ONNX_ENABLE_TESTS=OFF \
    -DSHERPA_ONNX_ENABLE_CHECK=OFF -DSHERPA_ONNX_ENABLE_PORTAUDIO=OFF -DSHERPA_ONNX_ENABLE_JNI=OFF \
    -DSHERPA_ONNX_ENABLE_C_API=ON -DSHERPA_ONNX_ENABLE_WEBSOCKET=OFF -DDEPLOYMENT_TARGET=16.0
  "$CMAKE" --build "$WORK/$dir" -j "$JOBS"
}

ort_slice () {
  ls -d "$ORT"/ios-arm64*"$1" | head -n 1 | xargs basename
}

build OS64 ios-arm64 os64
"$CMAKE" --build "$WORK/os64" --target install
build SIMULATORARM64 "$(ort_slice simulator)" sim
build SIMULATOR64 "$(ort_slice simulator)" sim-x64

LIBS="libkaldi-native-fbank-core.a libkissfft-float.a libsherpa-onnx-c-api.a libsherpa-onnx-core.a
  libsherpa-onnx-fstfar.a libsherpa-onnx-fst.a libsherpa-onnx-kaldifst-core.a libkaldi-decoder-core.a
  libssentencepiece_core.a libutf8proc.a"

# One static library per slice, as a framework Swift imports as SherpaOnnxC.
# A second build folder is another architecture of the same slice.
framework () {
  local dir=$1 other=${2:-} fw="$WORK/$1/SherpaOnnxC.framework" libs=()
  for f in $LIBS; do libs+=("$WORK/$dir/lib/$f"); done
  rm -rf "$fw"
  mkdir -p "$fw/Headers/sherpa-onnx/c-api" "$fw/Modules"
  libtool -static -o "$fw/SherpaOnnxC" "${libs[@]}"
  if [ -n "$other" ]; then
    local more=()
    for f in $LIBS; do more+=("$WORK/$other/lib/$f"); done
    libtool -static -o "$WORK/$other/SherpaOnnxC" "${more[@]}"
    lipo -create "$fw/SherpaOnnxC" "$WORK/$other/SherpaOnnxC" -output "$fw/SherpaOnnxC.fat"
    mv "$fw/SherpaOnnxC.fat" "$fw/SherpaOnnxC"
  fi
  cp "$WORK/install/include/sherpa-onnx/c-api/c-api.h" "$fw/Headers/sherpa-onnx/c-api/"
  printf 'framework module SherpaOnnxC {\n  header "sherpa-onnx/c-api/c-api.h"\n  export *\n}\n' > "$fw/Modules/module.modulemap"
  cat > "$fw/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>com.k2-fsa.sherpa-onnx</string>
  <key>CFBundleName</key><string>SherpaOnnxC</string>
  <key>CFBundlePackageType</key><string>FMWK</string>
  <key>CFBundleExecutable</key><string>SherpaOnnxC</string>
  <key>CFBundleShortVersionString</key><string>$SHERPA_VERSION</string>
  <key>CFBundleVersion</key><string>$SHERPA_VERSION</string>
  <key>MinimumOSVersion</key><string>16.0</string>
</dict>
</plist>
EOF
}

framework os64
framework sim sim-x64

mkdir -p "$OUT"
rm -rf "$OUT/SherpaOnnxC.xcframework" "$OUT/onnxruntime.xcframework"
xcodebuild -create-xcframework \
  -framework "$WORK/os64/SherpaOnnxC.framework" \
  -framework "$WORK/sim/SherpaOnnxC.framework" \
  -output "$OUT/SherpaOnnxC.xcframework"
cp -R "$ORT" "$OUT/onnxruntime.xcframework"
echo "Voice engine for iOS in $OUT"
