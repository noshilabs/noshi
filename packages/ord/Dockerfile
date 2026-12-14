# ord for Litecoin: the fork in ./ord, which builds alone (ni-protocol in its crates/, rust-litecoin in its vendor/).
FROM rust:1.95-bookworm AS build
WORKDIR /src/packages/ord
COPY ord ord
RUN cargo install --locked --root /out --path ord --bin ord

FROM debian:bookworm-slim
ARG UID=1000
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates libssl3 \
 && rm -rf /var/lib/apt/lists/* \
 && useradd -u "$UID" -m ord
COPY --from=build /out/bin/ord /usr/local/bin/ord
USER ord
ENTRYPOINT ["ord"]
