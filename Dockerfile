# Stage 1: compile TypeScript with the dev dependencies.
FROM node:22-slim AS build
WORKDIR /app
COPY package*.json ./
# --ignore-scripts skips the ffmpeg-static download; the final image uses Debian's ffmpeg.
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev --ignore-scripts

# Stage 2: the image that runs. Only what is copied here ships.
FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production FFMPEG_PATH=/usr/bin/ffmpeg
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --chown=node:node data ./data
# Owned by the bot's user, so the favorites volume mounted here is writable.
RUN mkdir storage && chown node:node storage
USER node
CMD ["node", "dist/index.js"]
