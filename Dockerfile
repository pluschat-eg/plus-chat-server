FROM node:20-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY server.js storage.js fcm.js turn.js ws.js relational.js migrate-relational.js updates.js mail.js ./
ENV PORT=8787
EXPOSE 8787
CMD ["node", "server.js"]
