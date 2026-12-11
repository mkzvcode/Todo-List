FROM node:24-alpine
WORKDIR /app
COPY index.html style.css app.js store.js server.js ./
COPY fonts ./fonts
ENV NODE_ENV=production PORT=3000 DATABASE_PATH=/data/tasks.db
USER node
EXPOSE 3000
CMD ["node","server.js"]
