FROM node:22-alpine
WORKDIR /app
ENV NODE_OPTIONS=--dns-result-order=ipv4first
COPY package*.json ./
RUN npm install --omit=dev
COPY server.js ./
COPY scripts ./scripts
ENV GATEWAY_PORT=5001
EXPOSE 5001
CMD ["node", "server.js"]