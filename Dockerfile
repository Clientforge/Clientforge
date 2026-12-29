# ============================================
# ClientForge.ai — Production Dockerfile
# Multi-stage: build Vite apps, serve from Node
# ============================================

# Stage 1: Main app (React / Vite)
FROM node:20-alpine AS frontend-build
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ .
RUN npm run build && npm run build:g2g-public && npm run build:g2g-lab

# Stage 2: Grace to Grace legacy subpath app (Vite)
FROM node:20-alpine AS g2g-build
WORKDIR /app/grace-to-grace-web
COPY grace-to-grace-web/package*.json ./
RUN npm ci
COPY grace-to-grace-web/ .
RUN npm run build

# Stage 3: AMY client management (Vite)
FROM node:20-alpine AS amy-build
WORKDIR /app/amy-app
COPY amy-app/package*.json ./
RUN npm ci
COPY amy-app/ .
RUN npm run build

# Stage 4: Production server (Playwright/Chromium for G2G lab TCJ/Peddle quotes)
FROM mcr.microsoft.com/playwright:v1.49.1-jammy AS production
WORKDIR /app

# Copy backend
COPY backend/package*.json ./backend/
RUN cd backend && npm ci --omit=dev

COPY backend/ ./backend/

# Static assets the Express app serves (must match paths in backend/src/app.js)
COPY --from=frontend-build /app/frontend/dist ./frontend/dist
COPY --from=frontend-build /app/frontend/dist-g2g-public ./frontend/dist-g2g-public
COPY --from=frontend-build /app/frontend/dist-g2g-lab ./frontend/dist-g2g-lab
COPY --from=g2g-build /app/grace-to-grace-web/dist ./grace-to-grace-web/dist
COPY --from=amy-build /app/amy-app/dist ./amy-app/dist

# Marketing / legal HTML
COPY landing/ ./landing/

# G2G vehicle photo uploads (appuser must be able to write here)
RUN mkdir -p /app/backend/uploads/g2g

# Non-root user for security
RUN groupadd -g 1001 appuser && useradd -u 1001 -g appuser -m appuser \
  && chown -R appuser:appuser /app/backend/uploads
USER appuser
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

EXPOSE 3000

WORKDIR /app/backend
CMD ["sh", "-c", "npx knex migrate:latest --knexfile knexfile.js && node src/index.js"]
