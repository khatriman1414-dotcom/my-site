FROM node:22-alpine
WORKDIR /app
COPY server.js MERO_SHOP_*.html ./
ENV HOST=0.0.0.0 PORT=8420 DATA_DIR=/data
VOLUME /data
EXPOSE 8420
# Pass MERO_PASSWORD (and optionally ANTHROPIC_API_KEY) at run time with -e or --env-file.
CMD ["node", "server.js"]
