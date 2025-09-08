/**
 * WebSocket Server Service
 * Handles real-time communication with clients
 */
const WebSocket = require('ws');

class WebSocketServer {
    constructor(server) {
        this.wss = null;
        this.clients = new Set();
        this.heartbeatInterval = 30000; // 30 seconds
        this.maxReconnectAttempts = 5;
        this.server = server;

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

        console.log('🔌 WebSocket server initialized');
    }

    /**
     * Handle new WebSocket connection
     * @param {WebSocket} ws - WebSocket connection
     * @param {IncomingMessage} req - HTTP request object
     */
    handleConnection(ws, req) {
        const clientId = this.generateClientId();
        const client = {
            id: clientId,
            ws: ws,
            ip: req.socket.remoteAddress,
            connectedAt: new Date(),
            lastPing: Date.now(),
            reconnectAttempts: 0
        };

        this.clients.add(client);
        console.log(`🔌 Client connected: ${clientId} from ${client.ip}`);

        // Set up client event handlers
        ws.on('message', (data) => this.handleMessage(client, data));
        ws.on('close', () => this.handleDisconnection(client));
        ws.on('error', (error) => this.handleError(client, error));
        ws.on('pong', () => this.handlePong(client));

        // Send welcome message
        this.sendToClient(client, {
            type: 'connected',
            clientId: clientId,
            timestamp: new Date().toISOString()
        });
    }

    /**
     * Handle incoming WebSocket messages
     * @param {Object} client - Client object
     * @param {Buffer} data - Message data
     */
    handleMessage(client, data) {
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
                    console.log(`Unknown message type: ${message.type} from ${client.id}`);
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
        console.log(`Client ${client.id} subscribed to: ${message.channel}`);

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
        console.log(`Client ${client.id} unsubscribed from: ${message.channel}`);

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
        console.log(`🔌 Client disconnected: ${client.id}`);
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
            console.log(`Max reconnect attempts reached for client ${client.id}, disconnecting`);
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
            show: show,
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
            show: show,
            timestamp: new Date().toISOString()
        });
    }

    /**
     * Start heartbeat mechanism
     */
    startHeartbeat() {
        setInterval(() => {
            const now = Date.now();

            this.clients.forEach(client => {
                // Check if client is still responsive
                if (now - client.lastPing > this.heartbeatInterval * 2) {
                    console.log(`Client ${client.id} missed heartbeat, terminating connection`);
                    client.ws.terminate();
                    return;
                }

                // Send ping
                if (client.ws.readyState === WebSocket.OPEN) {
                    client.ws.ping();
                }
            });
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
            console.log('WebSocket server cleaned up');
        }
    }
}

module.exports = WebSocketServer;

