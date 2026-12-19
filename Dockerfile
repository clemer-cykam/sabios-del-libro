# Sabios del Libro: imagen mínima (Node 22 sobre Alpine).
#   docker build -t sabios-del-libro .
#   docker run -p 3000:3000 sabios-del-libro
FROM node:22-alpine
ENV NODE_ENV=production PORT=3000
WORKDIR /app

# Dependencias primero, para aprovechar la caché de capas
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server.js camino.js ./
COPY public ./public

# El proceso no necesita privilegios de administrador
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=4s --start-period=10s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/healthz" >/dev/null || exit 1
CMD ["node", "server.js"]
