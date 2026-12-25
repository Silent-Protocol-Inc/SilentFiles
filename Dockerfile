# syntax=docker/dockerfile:1
# Builds from source with `docker build .`. Releases use BINARY=packed, which takes the finished programs from dist/.
ARG BINARY=source

FROM rust:1.100.1-alpine AS source
RUN apk add --no-cache musl-dev
WORKDIR /source
COPY Cargo.toml Cargo.lock ROADMAP.md ./
COPY src src
COPY web web
RUN cargo build --release --locked && mv target/release/silentfiles /silentfiles

FROM scratch AS packed
ARG TARGETARCH
COPY dist/$TARGETARCH/silentfiles /silentfiles

FROM ${BINARY} AS binary

FROM alpine:3.25.1
# Git for the Git page, ssh for repositories that are reached with it.
RUN apk add --no-cache git openssh-client-default && \
    adduser -D -u 1000 owner && install -d -o owner -g owner /files /data
COPY --from=binary --chmod=755 /silentfiles /usr/local/bin/silentfiles
USER owner
ENV SILENTFILES_ADDR=0.0.0.0:8097 SILENTFILES_DATA=/data
VOLUME ["/files", "/data"]
EXPOSE 8097
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s CMD wget -qO- http://127.0.0.1:8097/health || exit 1
ENTRYPOINT ["silentfiles"]
CMD ["/files"]
