FROM node:20-bookworm

# כלי בנייה ל-better-sqlite3 (גיבוי, אם אין לו גרסה מוכנה).
# Chromium הוסר ב-12.2026: יד2 ומדלן נסרקים מהמחשב המקומי ולא מהשרת.
# הבסיס עבר מ-bullseye ל-bookworm, כי חבילות האבטחה של bullseye הוסרו (404) והבנייה נכשלה.
RUN apt-get update && apt-get install -y \
    python3 \
    make \
    g++ \
    --no-install-recommends \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true
ENV NODE_ENV=production

COPY package*.json ./
RUN npm install --omit=dev

COPY . .

EXPOSE 3000
CMD ["node", "index.js"]
