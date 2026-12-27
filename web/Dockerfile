FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
RUN npm run build && chown -R node:node .next
USER node
CMD ["npm", "start"]
