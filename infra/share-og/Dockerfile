FROM node:22-alpine
RUN apk add --no-cache rsvg-convert font-dejavu fontconfig && fc-cache -f
WORKDIR /app
COPY server.mjs /app/server.mjs
USER node
EXPOSE 8097
CMD ["node", "/app/server.mjs"]
