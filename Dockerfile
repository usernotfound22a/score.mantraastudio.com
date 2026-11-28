FROM node:22-alpine

WORKDIR /app

RUN apk add --no-cache python3 make g++ tzdata

COPY package.json ./
RUN npm install --omit=dev && npm cache clean --force

COPY server ./server
COPY public ./public

ENV PORT=3000
ENV HOST=0.0.0.0
ENV DB_PATH=/app/data/cricket.db
VOLUME ["/app/data"]

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "require('http').get('http://127.0.0.1:3000/api/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

CMD ["npm", "start"]
