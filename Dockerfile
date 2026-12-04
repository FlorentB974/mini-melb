FROM node:24-bookworm-slim

WORKDIR /app
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev

COPY --chown=node:node backend.mjs http-server.mjs ./
COPY --chown=node:node live/ live/
COPY --chown=node:node shared/ shared/
RUN install -d -o node -g node /data

ENV NODE_ENV=production
ENV ATLAS_BACKEND_HOST=0.0.0.0
ENV ATLAS_BACKEND_PORT=4174
ENV ATLAS_DATA_DIR=/data

USER node
EXPOSE 4174
HEALTHCHECK --interval=30s --timeout=5s CMD ["node", "-e", "fetch('http://127.0.0.1:' + process.env.ATLAS_BACKEND_PORT + '/_health').then(response => { process.exitCode = response.ok ? 0 : 1 }, () => { process.exitCode = 1 })"]
CMD ["node", "backend.mjs"]
