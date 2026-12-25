FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /srv
RUN curl --retry 2 -fSL https://dl.strem.io/server/v4.21.1/desktop/server.js -o server.js && echo '405eb494d6708406a30e716c3cfb5abae7a5e9c7a8b79446d64c3f821385930f  server.js' | sha256sum -c -
COPY gateway.cjs ./
ENV NODE_ENV=production NO_HTTPS_SERVER=1 CASTING_DISABLED=1 FFMPEG_BIN=/usr/bin/ffmpeg FFPROBE_BIN=/usr/bin/ffprobe APP_PATH=/tmp/stremio-engine
RUN mkdir -p /tmp/stremio-engine && chown -R node:node /srv /tmp/stremio-engine
USER node
CMD ["node","gateway.cjs"]
