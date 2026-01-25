# Use Node.js 20 LTS Alpine for smaller image size
FROM node:20-alpine

# Set working directory
WORKDIR /app

# Set production env early for better npm behavior
ENV NODE_ENV=production

# Install build dependencies for native modules (better-sqlite3)
# Keep python3 and make for runtime native module support
RUN apk add --no-cache python3 make g++

# Copy package files first to leverage Docker cache
COPY package*.json ./

# Install production dependencies only (using modern flag)
RUN npm ci --omit=dev && npm cache clean --force

# Copy application code
COPY . .

# Create data directory
RUN mkdir -p /app/data

# Expose port (matches server.js default)
EXPOSE 3000

# Persist data directory
VOLUME ["/app/data"]

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
    CMD node -e "require('http').get('http://localhost:3000/health', (r) => r.statusCode === 200 ? process.exit(0) : process.exit(1)).on('error', () => process.exit(1))"

# Start application
CMD ["node", "server.js"]
