FROM oven/bun:1-debian AS bun

FROM node:24-trixie-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl fd-find git jq procps python3 ripgrep \
    && rm -rf /var/lib/apt/lists/*
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
COPY --from=ghcr.io/astral-sh/uv:0.14.0 /uv /usr/local/bin/uv
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright \
    PLAYWRIGHT_MCP_CONFIG=/etc/playwright-cli.json \
    PLAYWRIGHT_MCP_OUTPUT_DIR=/tmp/playwright-cli \
    NO_UPDATE_NOTIFIER=1
RUN echo '{"browser":{"browserName":"chromium"}}' > /etc/playwright-cli.json
RUN npm install -g @playwright/cli@0.1.27 \
    && playwright-cli install-browser chromium --only-shell --with-deps \
    && apt-get install -y --no-install-recommends fonts-noto-cjk \
    && apt-get purge -y fonts-wqy-zenhei \
    && npm cache clean --force \
    && rm -rf /var/lib/apt/lists/*
COPY launch.ts home-folder.ts limit-programs.py /opt/hwcx/
ENV HOME=/home/agent DISABLE_AUTOUPDATER=1
ENTRYPOINT ["bun", "/opt/hwcx/launch.ts"]
