FROM node:24-alpine
RUN apk add --no-cache ffmpeg
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server.js assistant.js audio.js config.js ./
COPY index.html style.css app.js voice.js voice-meter.js theme.js theme.css fonts.css rabbit-field.js ./
COPY fonts ./fonts
ENV NODE_ENV=production PORT=3000 DATABASE_PATH=/data/tasks.db
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3000
VOLUME /data
CMD ["node", "server.js"]

