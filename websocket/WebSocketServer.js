/**
 * WebSocket Server Service
 * Handles real-time communication with clients
 */
const WebSocket = require('ws');
const logger = require('../utils/logger').child('WebSocketServer');

class WebSocketServer {
    constructor(server) {
        this.wss = null;
        this.clients = new Set();
        this.heartbeatInterval = 30000; // 30 seconds
        this.maxReconnectAttempts = 5;
        this.server = server;

        // Rate limiting configuration
        this.maxMessagesPerMinute = 100;
        this.maxConnectionsPerIP = 10;

        // Track message rates per client
        this.clientMessageRates = new Map();

        // Track connections per IP
        this.ipConnections = new Map();

        this.initialize();
    }

    /**
     * Initialize WebSocket server
     */
    initialize() {
        this.wss = new WebSocket.Server({ server: this.server });

        this.wss.on('connection', (ws, req) => {
            this.handleConnection(ws, req);
        });

        this.wss.on('error', (error) => {
            console.error('WebSocket server error:', error);
        });

        // Start heartbeat
        this.startHeartbeat();

        logger.info('🔌 WebSocket server initialized');
    }

    /**
     * Handle new WebSocket connection
     * @param {WebSocket} ws - WebSocket connection
     * @param {IncomingMessage} req - HTTP request object
     */
    handleConnection(ws, req) {
        const clientIp = req.socket.remoteAddress;

        // Check connection limit per IP
        const ipConnectionCount = (this.ipConnections.get(clientIp) || 0);
        if (ipConnectionCount >= this.maxConnectionsPerIP) {
            logger.warn(`Rejecting WebSocket connection from ${clientIp}: too many connections (${ipConnectionCount})`);
            ws.close(1008, 'Too many connections from your IP');
            return;
        }

        const clientId = this.generateClientId();
        const client = {
            id: clientId,
            ws,
            ip: clientIp,
            connectedAt: new Date(),
            lastPing: Date.now(),
            reconnectAttempts: 0,
            messages: []
        };

        // Initialize rate tracking for this client
        this.clientMessageRates.set(clientId, {
            count: 0,
            windowStart: Date.now()
        });

        // Update IP connection count
        this.ipConnections.set(clientIp, ipConnectionCount + 1);

        this.clients.add(client);
        logger.info(`🔌 Client connected: ${clientId} from ${client.ip}`);

        // Set up client event handlers
        ws.on('message', (data) => this.handleMessage(client, data));
        ws.on('close', () => this.handleDisconnection(client));
        ws.on('error', (error) => this.handleError(client, error));
        ws.on('pong', () => this.handlePong(client));

        // Send welcome message
        this.sendToClient(client, {
            type: 'connected',
            clientId,
            timestamp: new Date().toISOString()
        });
    }

    /**
     * Handle incoming WebSocket messages
     * @param {Object} client - Client object
     * @param {Buffer} data - Message data
     */
    handleMessage(client, data) {
        // Check rate limit
        const rateInfo = this.clientMessageRates.get(client.id);
        if (rateInfo) {
            const now = Date.now();
            const windowElapsed = now - rateInfo.windowStart;

            // Reset window if more than a minute has passed
            if (windowElapsed > 60000) {
                rateInfo.count = 0;
                rateInfo.windowStart = now;
            }

            // Check if rate limit exceeded
            if (rateInfo.count >= this.maxMessagesPerMinute) {
                logger.warn(`Rate limit exceeded for client ${client.id} from ${client.ip}`);
                this.sendToClient(client, {
                    type: 'error',
                    message: 'Rate limit exceeded: too many messages',
                    timestamp: new Date().toISOString()
                });
                return;
            }

            rateInfo.count++;
        }

        try {
            const message = JSON.parse(data.toString());

            switch (message.type) {
            case 'ping':
                this.handlePing(client);
                break;

            case 'subscribe':
                this.handleSubscribe(client, message);
                break;

            case 'unsubscribe':
                this.handleUnsubscribe(client, message);
                break;

            default:
                logger.info(`Unknown message type: ${message.type} from ${client.id}`);
            }
        } catch (error) {
            console.error(`Error parsing message from ${client.id}:`, error);
            this.sendToClient(client, {
                type: 'error',
                message: 'Invalid message format',
                timestamp: new Date().toISOString()
            });
        }
    }

    /**
     * Handle ping messages
     * @param {Object} client - Client object
     */
    handlePing(client) {
        client.lastPing = Date.now();
        this.sendToClient(client, {
            type: 'pong',
            timestamp: new Date().toISOString()
        });
    }

    /**
     * Handle pong responses
     * @param {Object} client - Client object
     */
    handlePong(client) {
        client.lastPing = Date.now();
    }

    /**
     * Handle subscription requests
     * @param {Object} client - Client object
     * @param {Object} message - Subscription message
     */
    handleSubscribe(client, message) {
        logger.info(`Client ${client.id} subscribed to: ${message.channel}`);

        this.sendToClient(client, {
            type: 'subscribed',
            channel: message.channel,
            timestamp: new Date().toISOString()
        });
    }

    /**
     * Handle unsubscription requests
     * @param {Object} client - Client object
     * @param {Object} message - Unsubscription message
     */
    handleUnsubscribe(client, message) {
        logger.info(`Client ${client.id} unsubscribed from: ${message.channel}`);

        this.sendToClient(client, {
            type: 'unsubscribed',
            channel: message.channel,
            timestamp: new Date().toISOString()
        });
    }

    /**
     * Handle client disconnection
     * @param {Object} client - Client object
     */
    handleDisconnection(client) {
        logger.info(`🔌 Client disconnected: ${client.id}`);

        // Clean up rate tracking
        this.clientMessageRates.delete(client.id);

        // Clean up IP connection tracking
        const ipCount = this.ipConnections.get(client.ip) || 0;
        if (ipCount > 0) {
            this.ipConnections.set(client.ip, ipCount - 1);
        }

        this.clients.delete(client);
    }

    /**
     * Handle WebSocket errors
     * @param {Object} client - Client object
     * @param {Error} error - Error object
     */
    handleError(client, error) {
        console.error(`WebSocket error for client ${client.id}:`, error);
        client.reconnectAttempts++;

        if (client.reconnectAttempts >= this.maxReconnectAttempts) {
            logger.info(`Max reconnect attempts reached for client ${client.id}, disconnecting`);
            client.ws.terminate();
        }
    }

    /**
     * Send message to specific client
     * @param {Object} client - Client object
     * @param {Object} message - Message to send
     */
    sendToClient(client, message) {
        if (client.ws.readyState === WebSocket.OPEN) {
            try {
                client.ws.send(JSON.stringify(message));
            } catch (error) {
                console.error(`Error sending message to client ${client.id}:`, error);
            }
        }
    }

    /**
     * Broadcast message to all connected clients
     * @param {Object} message - Message to broadcast
     * @param {Object} excludeClient - Client to exclude from broadcast
     */
    broadcast(message, excludeClient = null) {
        const messageStr = JSON.stringify(message);

        this.clients.forEach(client => {
            if (excludeClient && client.id === excludeClient.id) return;

            if (client.ws.readyState === WebSocket.OPEN) {
                try {
                    client.ws.send(messageStr);
                } catch (error) {
                    console.error(`Error broadcasting to client ${client.id}:`, error);
                }
            }
        });
    }

    /**
     * Broadcast lineup update to all clients
     * @param {Object} lineupData - Updated lineup data
     */
    broadcastLineupUpdate(lineupData) {
        this.broadcast({
            type: 'lineupUpdate',
            data: lineupData,
            timestamp: new Date().toISOString()
        });
    }

    /**
     * Broadcast new show notification
     * @param {Object} show - New show data
     */
    broadcastNewShow(show) {
        this.broadcast({
            type: 'newShow',
            show,
            timestamp: new Date().toISOString()
        });
    }

    /**
     * Broadcast show cancellation
     * @param {Object} show - Cancelled show data
     */
    broadcastShowCancelled(show) {
        this.broadcast({
            type: 'showCancelled',
            show,
            timestamp: new Date().toISOString()
        });
    }

    /**
     * Start heartbeat mechanism
     */
    startHeartbeat() {
        setInterval(() => {
            const now = Date.now();

            // Collect dead clients first, then remove them
            const deadClients = [];
            for (const [id, client] of this.clients) {
                // Check if client is still responsive
                if (now - client.lastPing > this.heartbeatInterval * 2) {
                    logger.info(`Client ${client.id} missed heartbeat, terminating connection`);
                    try {
                        client.ws.terminate();
                    } catch (error) {
                        logger.warn(`Error terminating client ${client.id}:`, error.message);
                    }
                    deadClients.push(id);
                } else {
                    // Send ping to live clients
                    if (client.ws.readyState === WebSocket.OPEN) {
                        client.ws.ping();
                    }
                }
            }

            // Remove dead clients from Set
            deadClients.forEach(id => {
                this.clients.delete(id);
            });

            if (deadClients.length > 0) {
                logger.info(`Cleaned up ${deadClients.length} dead WebSocket connections`);
            }
        }, this.heartbeatInterval);
    }

    /**
     * Generate unique client ID
     * @returns {string} Unique client identifier
     */
    generateClientId() {
        return `client_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    }

    /**
     * Get connection statistics
     * @returns {Object} Connection statistics
     */
    getStats() {
        return {
            totalConnections: this.clients.size,
            connections: Array.from(this.clients).map(client => ({
                id: client.id,
                ip: client.ip,
                connectedAt: client.connectedAt,
                lastPing: new Date(client.lastPing).toISOString()
            }))
        };
    }

    /**
     * Clean up resources
     */
    cleanup() {
        if (this.wss) {
            this.wss.close();
            logger.info('WebSocket server cleaned up');
        }
    }
}

module.exports = WebSocketServer;
