# The production image (Story 5.1). Built on the VPS by `docker compose build`; see deploy/README.md.
FROM node:26.13.0-alpine3.24 AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
# No install scripts: better-sqlite3 and argon2 bring musl prebuilds for x64 and arm64, but their scripts
# would run node-gyp, which needs Python, a compiler and a download even when there is nothing to build.
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
# Back to the production dependencies; then fail here, not at the first start, if a native module
# does not load on this platform.
RUN npm run build \
	&& npm prune --omit=dev --ignore-scripts --no-audit --no-fund \
	&& node --input-type=commonjs -e "new (require('better-sqlite3'))(':memory:').close(); require('argon2')"

FROM node:26.13.0-alpine3.24
ENV NODE_ENV=production
# `npm run` must not ask the registry for a newer npm.
ENV NPM_CONFIG_UPDATE_NOTIFIER=false
WORKDIR /app
# Owned by root: the app can read its code, not change it. `src` holds the migrations and what
# `npm run set-admin-password` imports.
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/src ./src
COPY --from=build /app/build ./build
# A new named volume on /data takes over this owner.
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 3000
CMD ["node", "build"]
