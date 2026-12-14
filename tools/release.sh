#!/bin/sh
# noshi's Linux builds for the playground's /download/: static musl builds for x86_64 and aarch64 (the keychain is
# Linux's kernel keyring, so nothing needs glibc), cross-compiled with cargo-zigbuild on the box, in an image of their
# own (ni-rust:1.95 plus the musl targets, zig and cargo-zigbuild, built once). Each is packed as install.sh fetches
# it, noshi-<target>.tar.gz holding noshi-<target>/noshi with the LICENSE, and lands in ~/ni-build/dist on the box with
# their SHA256SUMS; infra/playground/up.sh docs puts them on the playground. A tagged release is built by
# .github/workflows/release.yml instead.
# Usage: tools/release.sh
# Env: BOX (the build machine's ssh host; required).
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BOX=${BOX:?set BOX to the ssh host of the build machine, an alias in ~/.ssh/config}
IMAGE=ni-rust-musl:1.95
ZIG=0.14.1
ZIG_SHA256=24aeeec8af16c381934a6cd7d95c807a8cb2cf7df9fa40d359aa884195c4716c

rsync -az "$ROOT/LICENSE" "$BOX:ni-build/LICENSE"
ssh "$BOX" "docker image inspect $IMAGE >/dev/null 2>&1 || docker build -q -t $IMAGE - <<'EOF'
FROM ni-rust:1.95
RUN rustup target add x86_64-unknown-linux-musl aarch64-unknown-linux-musl \\
  && curl -fsSL https://ziglang.org/download/$ZIG/zig-x86_64-linux-$ZIG.tar.xz -o /tmp/zig.tar.xz \\
  && echo '$ZIG_SHA256  /tmp/zig.tar.xz' | sha256sum -c - \\
  && tar -xJf /tmp/zig.tar.xz -C /opt && ln -s /opt/zig-x86_64-linux-$ZIG/zig /usr/local/bin/zig && rm /tmp/zig.tar.xz \\
  && cargo install --locked --version 0.23.4 cargo-zigbuild --root /usr/local
EOF"

# stripped, thin LTO; zig's cache in the build folder (the container's user has no home)
IMAGE=$IMAGE "$ROOT/tools/box.sh" 'export ZIG_GLOBAL_CACHE_DIR=/src/.zig-cache XDG_CACHE_HOME=/src/.cache \
  CARGO_PROFILE_RELEASE_STRIP=true \
  CARGO_PROFILE_RELEASE_LTO=thin CARGO_PROFILE_RELEASE_CODEGEN_UNITS=4 &&
  rm -rf /src/dist && mkdir -p /src/dist &&
  for arch in x86_64 aarch64; do
    t=$arch-unknown-linux-musl
    cargo zigbuild -q --release -p ni-cli --target $t || exit 1
    mkdir -p /src/dist/noshi-$t && cp /src/target-mono/$t/release/noshi /src/LICENSE /src/dist/noshi-$t/ &&
    tar -C /src/dist -czf /src/dist/noshi-$t.tar.gz noshi-$t && rm -rf /src/dist/noshi-$t || exit 1
  done &&
  cd /src/dist && sha256sum noshi-*.tar.gz > SHA256SUMS && cat SHA256SUMS && ls -l'
