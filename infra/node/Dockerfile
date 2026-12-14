# Litecoin Core or Bitcoin Core from the official release tarball, checksum-pinned. The build args come from
# docker-compose.yml; `{arch}` in URL becomes x86_64 or aarch64.
FROM debian:bookworm-slim

ARG COIN
ARG VERSION
ARG URL
ARG SHA256_X86_64
ARG SHA256_AARCH64
ARG TARGETARCH
ARG UID=1000

RUN set -eu; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates curl; \
    rm -rf /var/lib/apt/lists/*; \
    case "$TARGETARCH" in \
      amd64) arch=x86_64; sum="$SHA256_X86_64" ;; \
      arm64) arch=aarch64; sum="$SHA256_AARCH64" ;; \
      *) echo "unsupported architecture: $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    curl -fsSL -o /tmp/coin.tgz "$(echo "$URL" | sed "s/{arch}/$arch/")"; \
    echo "$sum  /tmp/coin.tgz" | sha256sum -c -; \
    mkdir -p /opt/coin; \
    tar -xzf /tmp/coin.tgz -C /opt/coin --strip-components=1; \
    rm /tmp/coin.tgz; \
    test -x "/opt/coin/bin/${COIN}d"; \
    printf '#!/bin/sh\nexec /opt/coin/bin/%sd -conf=/etc/coin.conf -datadir=/data -printtoconsole -nodebuglogfile "$@"\n' "$COIN" > /usr/local/bin/coind; \
    printf '#!/bin/sh\nexec /opt/coin/bin/%s-cli -conf=/etc/coin.conf -datadir=/data "$@"\n' "$COIN" > /usr/local/bin/coin-cli; \
    chmod 0755 /usr/local/bin/coind /usr/local/bin/coin-cli; \
    useradd -u "$UID" -m coin

COPY ${COIN}.conf /etc/coin.conf
USER coin
VOLUME /data
ENTRYPOINT ["coind"]
