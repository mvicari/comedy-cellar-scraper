# Use Node.js 22 LTS slim (Debian-based for better native module compatibility).
# Keep this in sync with .nvmrc, package.json engines, and the CI workflow.
FROM node:22-slim

# Set working directory
WORKDIR /app

# Set production env
ENV NODE_ENV=production

# Install build dependencies for better-sqlite3
RUN apt-get update && apt-get install -y \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*

# Copy package files first to leverage Docker cache
COPY package*.json ./

# Install production dependencies only
RUN npm ci --omit=dev && npm cache clean --force

# Copy application code
COPY . .

# Create data directory
RUN mkdir -p /app/data

# Expose port
EXPOSE 3000

# Persist data directory
VOLUME ["/app/data"]

# Health check with longer start period for initial scraping
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 \
    CMD node -e "require('http').get('http://localhost:3000/health', (r) => r.statusCode === 200 ? process.exit(0) : process.exit(1)).on('error', () => process.exit(1))"

# Start application
CMD ["node", "server.js"]
