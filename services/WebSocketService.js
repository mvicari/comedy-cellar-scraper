const WebSocket = require('ws');
const logger = require('../utils/logger').child('WebSocket');
const config = require('../config/default');

class WebSocketService {
    constructor(monitoringService) {
        this.monitoringService = monitoringService;
        this.wss = null;
        this.connectedClients = new Set();
        this.lineupService = null;

        // Rate limiting configuration
        this.rateLimitConfig = {
            maxMessagesPerMinute: config.rateLimit?.webSocketMaxMessagesPerMinute || 100,
            maxConnectionsPerIP: config.rateLimit?.webSocketMaxConnectionsPerIP || 10,
            maxMessageSize: 1024 * 1024 // 1MB max message size
        };

        // Track client rate limiting data: Map<client, {messageCount, windowStart, ip}>
        this.clientRateData = new Map();

        // Track connections per IP: Map<ip, count>
        this.connectionsPerIP = new Map();

        // Cleanup interval for rate limit data
        this.cleanupInterval = null;
    }

    /**
     * Initialize WebSocket server
     * @param {Object} server - HTTP server instance
     * @param {Object} lineupService - LineupService instance
     */
    initialize(server, lineupService) {
        this.lineupService = lineupService;
        this.wss = new WebSocket.Server({ server });
        logger.info('WebSocket server initialized');

        this.wss.on('connection', (ws, req) => this.handleConnection(ws, req));

        // Start cleanup interval for rate limit data
        this.startRateLimitCleanup();
    }

    /**
     * Start cleanup interval for rate limiting data
     */
    startRateLimitCleanup() {
        // Clean up expired rate limit data every minute
        this.cleanupInterval = setInterval(() => {
            this.cleanupRateLimitData();
        }, 60000);
    }

    /**
     * Clean up expired rate limit data
     */
    cleanupRateLimitData() {
        const windowMs = 60000; // 1 minute

        for (const [client, data] of this.clientRateData.entries()) {
            if (Date.now() - data.windowStart > windowMs) {
                this.clientRateData.delete(client);
            }
        }
    }

    /**
     * Get client IP from request
     * @param {Object} req - HTTP request object
     * @returns {string} Client IP address
     */
    getClientIP(req) {
        return req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
               req.headers['x-real-ip'] ||
               req.connection?.remoteAddress ||
               req.socket?.remoteAddress ||
               'unknown';
    }

    /**
     * Check if client is rate limited
     * @param {WebSocket} ws - WebSocket client
     * @returns {boolean} True if rate limited
     */
    isRateLimited(ws) {
        const now = Date.now();
        const windowMs = 60000; // 1 minute
        const clientData = this.clientRateData.get(ws);

        if (!clientData) {
            return false;
        }

        // Reset window if expired
        if (now - clientData.windowStart > windowMs) {
            clientData.messageCount = 0;
            clientData.windowStart = now;
            return false;
        }

        // Check if over limit
        if (clientData.messageCount >= this.rateLimitConfig.maxMessagesPerMinute) {
            return true;
        }

        return false;
    }

    /**
     * Increment message count for client
     * @param {WebSocket} ws - WebSocket client
     */
    incrementMessageCount(ws) {
        const clientData = this.clientRateData.get(ws);

        if (!clientData) {
            return;
        }

        clientData.messageCount++;
    }

    /**
     * Check connection limit for IP
     * @param {string} ip - Client IP address
     * @returns {boolean} True if connection limit reached
     */
    isConnectionLimitReached(ip) {
        const currentCount = this.connectionsPerIP.get(ip) || 0;
        return currentCount >= this.rateLimitConfig.maxConnectionsPerIP;
    }

    /**
     * Increment connection count for IP
     * @param {string} ip - Client IP address
     */
    incrementConnectionCount(ip) {
        const currentCount = this.connectionsPerIP.get(ip) || 0;
        this.connectionsPerIP.set(ip, currentCount + 1);
    }

    /**
     * Decrement connection count for IP
     * @param {string} ip - Client IP address
     */
    decrementConnectionCount(ip) {
        const currentCount = this.connectionsPerIP.get(ip) || 0;
        if (currentCount <= 1) {
            this.connectionsPerIP.delete(ip);
        } else {
            this.connectionsPerIP.set(ip, currentCount - 1);
        }
    }

    handleConnection(ws, req) {
        const clientIP = this.getClientIP(req);

        // Check connection limit
        if (this.isConnectionLimitReached(clientIP)) {
            logger.warn(`WebSocket connection limit reached for IP: ${clientIP}`);
            ws.close(1008, 'Connection limit exceeded');
            return;
        }

        // Increment connection count
        this.incrementConnectionCount(clientIP);

        // Initialize rate limit data for this client
        this.clientRateData.set(ws, {
            messageCount: 0,
            windowStart: Date.now(),
            ip: clientIP
        });

        logger.debug(`WebSocket client connected from ${clientIP}`);
        this.connectedClients.add(ws);
        this.trackConnections();

        ws.on('message', (message) => {
            try {
                // Check message size
                if (message.length > this.rateLimitConfig.maxMessageSize) {
                    logger.warn(`WebSocket message too large from ${clientIP}: ${message.length} bytes`);
                    ws.close(1009, 'Message too large');
                    return;
                }

                // Check rate limit
                if (this.isRateLimited(ws)) {
                    logger.warn(`WebSocket rate limit exceeded for ${clientIP}`);
                    ws.send(JSON.stringify({ type: 'error', message: 'Rate limit exceeded' }));
                    return;
                }

                this.incrementMessageCount(ws);

                const data = JSON.parse(message);
                this.handleMessage(ws, data);
            } catch (error) {
                logger.error('WebSocket message error:', error);
                ws.send(JSON.stringify({ type: 'error', message: 'Invalid message format' }));
            }
        });

        ws.on('close', () => {
            logger.debug('WebSocket client disconnected');
            const clientData = this.clientRateData.get(ws);
            if (clientData) {
                this.decrementConnectionCount(clientData.ip);
                this.clientRateData.delete(ws);
            }
            this.connectedClients.delete(ws);
            this.trackConnections();
        });

        ws.on('error', (error) => {
            logger.error('WebSocket error:', error);
            const clientData = this.clientRateData.get(ws);
            if (clientData) {
                this.decrementConnectionCount(clientData.ip);
                this.clientRateData.delete(ws);
            }
            this.connectedClients.delete(ws);
            this.trackConnections();
        });

        // Send initial lineup data
        this.sendInitialData(ws);
    }

    handleMessage(ws, data) {
        const { type } = data;

        switch (type) {
        case 'ping':
            ws.send(JSON.stringify({ type: 'pong' }));
            break;
        case 'subscribe':
            // Handle subscription logic
            break;
        case 'unsubscribe':
            // Handle unsubscription logic
            break;
        case 'request_lineup':
            this.sendInitialData(ws);
            break;
        }
    }

    async sendInitialData(ws) {
        if (this.lineupService) {
            try {
                const lineupData = await this.lineupService.getLineup();
                if (lineupData) {
                    ws.send(JSON.stringify({
                        type: 'lineup_update',
                        payload: lineupData
                    }));
                }
            } catch (error) {
                logger.error('Error sending initial lineup data:', error);
            }
        }
    }

    broadcastLineupUpdate(data) {
        this.broadcast('lineup_update', data);
    }

    broadcast(type, payload) {
        const message = JSON.stringify({ type, payload });
        this.connectedClients.forEach(client => {
            if (client.readyState === WebSocket.OPEN) {
                client.send(message);
            }
        });
    }

    trackConnections() {
        if (this.monitoringService) {
            this.monitoringService.trackWebSocketConnections(this.connectedClients.size);
        }
    }

    shutdown() {
        return new Promise((resolve) => {
            // Stop cleanup interval
            if (this.cleanupInterval) {
                clearInterval(this.cleanupInterval);
                this.cleanupInterval = null;
            }

            if (!this.wss) {
                logger.info('WebSocket server not initialized');
                return resolve();
            }

            logger.info('Shutting down WebSocket service...');

            // Close all client connections
            this.connectedClients.forEach(client => {
                try {
                    if (client.readyState === WebSocket.OPEN) {
                        client.close(1000, 'Server shutdown');
                    }
                } catch (error) {
                    logger.error('Error closing WebSocket connection:', error);
                }
            });

            // Clear rate limit data
            this.clientRateData.clear();
            this.connectionsPerIP.clear();

            // Clear connected clients
            this.connectedClients.clear();

            // Close server
            this.wss.close((error) => {
                if (error) {
                    logger.error('Error closing WebSocket server:', error);
                } else {
                    logger.info('WebSocket server closed');
                }
                resolve();
            });
        });
    }
}

module.exports = WebSocketService;
