FROM node:22-alpine

WORKDIR /app

RUN apk add --no-cache git

COPY package.json ./
RUN npm install --omit=dev

COPY index.js ./

RUN mkdir -p /app/auth

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4200
ENV AUTH_DIR=/app/auth

EXPOSE 4200

CMD ["node", "index.js"]
