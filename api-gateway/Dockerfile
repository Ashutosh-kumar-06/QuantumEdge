FROM node:22-alpine
WORKDIR /usr/src/app
COPY package*.json ./
RUN apk add --no-cache python3 && npm ci --omit=dev
COPY . .
EXPOSE 4000
CMD ["npm", "start"]
