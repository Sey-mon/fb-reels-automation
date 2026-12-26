FROM mwader/static-ffmpeg:7.1 AS ffmpeg_bin
FROM alpine:3.21 AS fonts_pkg
RUN apk add --no-cache fontconfig ttf-dejavu

FROM n8nio/n8n:latest

USER root
COPY --from=ffmpeg_bin /ffmpeg /usr/local/bin/ffmpeg
COPY --from=ffmpeg_bin /ffprobe /usr/local/bin/ffprobe
COPY --from=fonts_pkg /usr/share/fonts /usr/share/fonts
COPY --from=fonts_pkg /etc/fonts /etc/fonts
RUN mkdir -p /opt/tts && npm install --prefix /opt/tts --no-audit --no-fund msedge-tts
USER node
