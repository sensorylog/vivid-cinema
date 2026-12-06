FROM node:22-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server.mjs ./
ENV NODE_ENV=production
ENV PORT=8787
EXPOSE 8787/tcp 6881/tcp 6881/udp
USER node
CMD ["node", "server.mjs"]
