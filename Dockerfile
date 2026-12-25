FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl ffmpeg procps && rm -rf /var/lib/apt/lists/*
WORKDIR /srv
RUN curl --retry 2 -fSL https://dl.strem.io/server/v4.21.1/desktop/server.js -o server.js && echo '405eb494d6708406a30e716c3cfb5abae7a5e9c7a8b79446d64c3f821385930f  server.js' | sha256sum -c -
COPY gateway.cjs selftest.cjs ./
RUN ffmpeg -hide_banner -loglevel error -f lavfi -i testsrc2=size=320x180:rate=12 -t 3 -c:v libx264 -pix_fmt yuv420p -movflags +faststart -an /srv/smartplay-silent-fixture.mp4
ENV NODE_ENV=production NO_HTTPS_SERVER=1 CASTING_DISABLED=1 FFMPEG_BIN=/usr/bin/ffmpeg FFPROBE_BIN=/usr/bin/ffprobe APP_PATH=/tmp/stremio-engine
RUN mkdir -p /tmp/stremio-engine && printf '{"transcodeHardwareAccel":false,"localAddonEnabled":false,"transcodeConcurrency":1,"btMaxConnections":35,"cacheSize":0}' > /tmp/stremio-engine/server-settings.json && chown -R node:node /srv /tmp/stremio-engine
USER node
CMD ["node","gateway.cjs"]
