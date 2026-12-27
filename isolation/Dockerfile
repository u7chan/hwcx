FROM oven/bun:1-debian AS bun

FROM node:24-trixie-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl fd-find git jq procps python3 ripgrep \
    && rm -rf /var/lib/apt/lists/*
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
COPY --from=ghcr.io/astral-sh/uv:0.14.0 /uv /usr/local/bin/uv
COPY launch.ts home-folder.ts /opt/hwcx/
ENV HOME=/home/agent DISABLE_AUTOUPDATER=1
ENTRYPOINT ["bun", "/opt/hwcx/launch.ts"]
