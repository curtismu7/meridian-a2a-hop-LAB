# Meridian A2A hop LAB in Docker (OrbStack). Build the web app, then run the API server, which also serves web/dist.
# The default image runs in mock mode: the stub issuer and every tool backend are in the process, and nothing leaves the container.
FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY web/package.json web/
COPY server/package.json server/
RUN npm ci --no-audit --no-fund
COPY web web
# The preparation shares its pure server-owned evidence projection and pinned catalog with the build.
COPY server/src/preparationEvidence.js server/src/preparationEvidence.js
COPY server/src/tokenClaims.js server/src/tokenClaims.js
COPY server/src/vendor server/src/vendor
# web/src/App.jsx imports ../../docs/talk-track.md?raw, so the build stage needs docs/ (only web/dist reaches the final image).
COPY docs docs
RUN npm run build -w web

FROM node:26-alpine
WORKDIR /app
# HOST=0.0.0.0 is inside the container only; docker-compose.yml publishes the port on 127.0.0.1 and sets LAB_PUBLISH=loopback.
ENV NODE_ENV=production PORT=7720 HOST=0.0.0.0
COPY package.json package-lock.json ./
COPY web/package.json web/
COPY server/package.json server/
RUN npm ci --omit=dev -w server --no-audit --no-fund && npm cache clean --force
COPY server/src server/src
COPY recordings recordings
COPY stub-issuer stub-issuer
COPY --from=build /app/web/dist web/dist
USER node
EXPOSE 7720
CMD ["node", "server/src/index.js"]
