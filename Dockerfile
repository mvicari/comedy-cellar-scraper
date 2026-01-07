# Use Node.js 20 LTS (pinned digest for stability)
# Digest for tag 20-alpine as of 2025-09-04T00:38:40Z
FROM node:20-alpine@sha256:eabac870db94f7342d6c33560d6613f188bbcf4bbe1f4eb47d5e2a08e1a37722

# Set working directory
WORKDIR /app

# Set production env early for better npm behavior
ENV NODE_ENV=production

# Copy package files first to leverage Docker cache
COPY package*.json ./

# Install production dependencies (faster, deterministic)
RUN npm ci --omit=dev --no-audit --fund=false

# Copy application code
COPY . .

# Create non-root user
RUN addgroup -g 1001 -S nodejs
RUN adduser -S nodejs -u 1001

# Change ownership of the app directory
RUN chown -R nodejs:nodejs /app
USER nodejs

# Expose port
EXPOSE 3000

# Persist data directory
VOLUME ["/app/data"]

# Start the application
CMD ["npm", "start"]
