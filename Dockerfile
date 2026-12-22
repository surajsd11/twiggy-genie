FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts && mkdir -p /data && chown node:node /data
COPY *.js dishes.json restaurants.json evaluation*.json ./
COPY public/ ./public/
ENV HOST=0.0.0.0 PORT=4173 DB_PATH=/data/twiggy.db
USER node
EXPOSE 4173
CMD ["node","server.js"]
