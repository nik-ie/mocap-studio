# Mocap Studio: a static web app. Everything (camera, MediaPipe tracking, the take library) runs
# in the visitor's browser; the container only serves files.

FROM node:22-alpine AS build
WORKDIR /app
RUN npm install -g pnpm@12.15.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY scripts ./scripts
# MediaPipe's WebAssembly (from node_modules) and models (downloaded): their own layer, so
# rebuilding after a code change doesn't fetch the models again.
RUN node scripts/fetch-mediapipe.mjs
COPY . .
RUN pnpm run build
# Pre-compress for nginx's gzip_static: the WebAssembly shrinks from 15 MB to 4 MB, models by 10-25%.
RUN find build -type f \( -name '*.wasm' -o -name '*.task' -o -name '*.js' -o -name '*.css' -o -name '*.html' -o -name '*.json' -o -name '*.svg' \) -exec gzip -9 -k {} \;

FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/build /usr/share/nginx/html
EXPOSE 8080
