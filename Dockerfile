FROM node:20-alpine

# su-exec permite arrancar como root solo un instante (para dar permisos a la carpeta de subidas)
# y luego correr la aplicacion SIN privilegios (usuario "node").
RUN apk add --no-cache su-exec

WORKDIR /usr/src/app

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY . .
RUN chmod +x docker-entrypoint.sh && mkdir -p uploads && chown -R node:node /usr/src/app

# Puerto INTERNO del contenedor (el del host se define en docker-compose.yml; Render usa la variable PORT)
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD wget -qO- "http://localhost:${PORT:-3000}/api/salud" >/dev/null 2>&1 || exit 1

ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["node", "src/app.js"]
