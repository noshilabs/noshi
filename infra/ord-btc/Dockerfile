# Official ord from crates.io for the Bitcoin side of a mirror (ord-ltc proxies unknown inscription ids here).
FROM rust:1.95-bookworm AS build
ARG ORD_VERSION=0.29.1
RUN cargo install --locked --root /out ord --version "$ORD_VERSION"

FROM debian:bookworm-slim
ARG UID=1000
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates libssl3 \
 && rm -rf /var/lib/apt/lists/* \
 && useradd -u "$UID" -m ord
COPY --from=build /out/bin/ord /usr/local/bin/ord
USER ord
ENTRYPOINT ["ord"]
