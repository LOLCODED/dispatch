# syntax=docker/dockerfile:1
# Build from the repository root: docker compose -f deploy/container/compose.yaml build
FROM node:24-bookworm AS app
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
WORKDIR /app
COPY . .
RUN npm ci --no-audit --no-fund && npm run build && rm -rf node_modules .git

FROM rust:1-slim-bookworm AS terminal
COPY desktop/terminal /terminal
RUN cargo build --locked --release --manifest-path /terminal/Cargo.toml --target-dir /target

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl git openssh-client ripgrep socat \
  && rm -rf /var/lib/apt/lists/* && install -d -o node -g node -m 700 /data
COPY --from=app /app /app
COPY --from=terminal /target/release/dispatch-terminal /app/.dispatch-build/target/release/dispatch-terminal
WORKDIR /app
USER node
# Agents install into the home folder, so they and their sign-ins stay in the volume when the image is replaced.
ENV HOME=/data SHELL=/bin/bash PATH=/data/.local/bin:/data/.opencode/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
# dispatch listens on loopback only, which a published port cannot reach.
CMD ["sh", "-c", "socat TCP-LISTEN:4319,fork,reuseaddr TCP:127.0.0.1:4318 & exec node bin/host.mjs start --origin \"$ORIGIN\""]
