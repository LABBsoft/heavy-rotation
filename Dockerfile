FROM node:24-bookworm-slim AS build
WORKDIR /app/2026
COPY 2026/package.json 2026/package-lock.json ./
RUN npm ci
COPY 2026/index.html 2026/main.js 2026/style.css 2026/vite.config.js ./
COPY 2026/portrait-frame.js 2026/yearbook.js 2026/constellation.js 2026/photo-viewer.js ./
COPY 2026/public/icon.svg 2026/public/orion.webp ./public/
RUN npm run build && npm prune --omit=dev

FROM node:24-bookworm-slim
WORKDIR /app/2026
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080 DATA_DIR=/data
COPY --from=build /app/2026/package.json ./
COPY --from=build /app/2026/node_modules ./node_modules
COPY --from=build /app/2026/dist ./dist
COPY 2026/portrait-frame.js 2026/server.js 2026/database.js 2026/yearbook-api.js 2026/auth.js 2026/photo-storage.js ./
COPY 2026/fly-photos.js 2026/publish-photos.js 2026/curator.js 2026/invite.js 2026/preview.js ./
# Verify the production dependency tree without starting the server or touching /data.
RUN node --input-type=module -e "import './server.js'; import './fly-photos.js'; import './curator.js'; import './invite.js'; import './preview.js'"
COPY 2026/thumbnails ./thumbnails
EXPOSE 8080
CMD ["node", "server.js"]
