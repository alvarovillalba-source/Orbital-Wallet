FROM node:22-bookworm-slim

WORKDIR /app

COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY --chown=node:node . .
RUN install -d -o node -g node /app/data /app/public/document-assets
RUN npm run build

ENV NODE_ENV=production
RUN chown -R node:node /app
USER node
EXPOSE 4173

CMD ["npm", "run", "preview", "--", "--host", "0.0.0.0", "--port", "4173", "--strictPort"]
