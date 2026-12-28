# syntax=docker/dockerfile:1

# Node 24 to match .nvmrc and the production runtime on Vercel.
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# The require proves the platform's native binaries landed: a deps layer
# reused from a damaged build cache once lacked lightningcss's musl
# binary, and next build failed far from the cause ("Cannot find module
# '../lightningcss.linux-x64-musl.node'"). Failing here names it.
# onnxruntime-node fetches a CUDA binary from a GitHub release on Linux x64;
# the release it names (v1.21.0) now answers 404 and fails the install.
# Nothing here uses the CUDA provider.
ENV ONNXRUNTIME_NODE_INSTALL_CUDA=skip
RUN npm ci && node -e "require('lightningcss')"

FROM node:24-alpine AS build
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# next build statically imports every route to collect page data, which
# reaches lib/db/index.ts and throws if DATABASE_URL is unset — CI hits
# the same thing and sets a placeholder for the same reason. The
# postgres-js client is lazy, so this never opens a real connection; the
# runtime stage gets the real DATABASE_URL from docker-compose.
ENV DATABASE_URL="postgres://build:build@127.0.0.1:5432/build"
# NEXT_PUBLIC_* is INLINED INTO THE CLIENT BUNDLE AT BUILD TIME, so it
# cannot come from docker-compose's runtime environment the way every
# other variable does - and .dockerignore keeps .env out of the image on
# purpose.
ARG NEXT_PUBLIC_SENTRY_DSN=
ENV NEXT_PUBLIC_SENTRY_DSN=$NEXT_PUBLIC_SENTRY_DSN
# prebuild bundles vendor/kokoro-js and copies the ONNX runtime from node_modules into public/.
RUN npm run build

FROM node:24-alpine AS run
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup -S app && adduser -S app -G app
# A fresh named volume copies the ownership of the mount point already in
# the image, so /data/storage has to exist and be app-owned here - a
# volume mounted over a directory docker-compose creates root-owned would
# make every LOCAL_STORAGE_DIR write fail with EACCES under the non-root
# user below.
RUN mkdir -p /data/storage /data/logs && chown app:app /data/storage /data/logs
COPY --from=build --chown=app:app /app/.next/standalone ./
COPY --from=build --chown=app:app /app/.next/static ./.next/static
COPY --from=build --chown=app:app /app/public ./public
USER app
EXPOSE 3000
CMD ["node", "server.js"]
