const WebSocket = require('ws');
const logger = require('../utils/logger').child('WebSocket');

class WebSocketService {
    constructor(monitoringService) {
        this.monitoringService = monitoringService;
        this.wss = null;
        this.connectedClients = new Set();
        this.lineupService = null;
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

        this.wss.on('connection', (ws) => this.handleConnection(ws));
    }

    handleConnection(ws) {
        logger.debug('WebSocket client connected');
        this.connectedClients.add(ws);
        this.trackConnections();

        ws.on('message', (message) => {
            try {
                const data = JSON.parse(message);
                this.handleMessage(ws, data);
            } catch (error) {
                logger.error('WebSocket message error:', error);
            }
        });

        ws.on('close', () => {
            logger.debug('WebSocket client disconnected');
            this.connectedClients.delete(ws);
            this.trackConnections();
        });

        ws.on('error', (error) => {
            logger.error('WebSocket error:', error);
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
