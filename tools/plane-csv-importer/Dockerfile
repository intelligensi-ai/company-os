FROM node:20-alpine

WORKDIR /app

COPY package.json package-lock.json tsconfig.json ./
COPY tools/plane-csv-importer ./tools/plane-csv-importer

RUN npm ci && npm run build:plane-importer

ENV NODE_ENV=production
ENV PLANE_IMPORTER_PORT=4177
ENV PLANE_IMPORTER_HOST=0.0.0.0

EXPOSE 4177

CMD ["node", "dist/tools/plane-csv-importer/src/server.js"]
