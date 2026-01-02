const logger = require('../../utils/logger').child('RateLimiter');

class RateLimiter {
    constructor(options = {}) {
        this.lastRequestTime = 0;
        this.minDelayBetweenRequests = options.minDelayBetweenRequests || 1000; // 1 second minimum
        this.adaptiveDelay = options.initialDelay || 1000;
        this.maxDelay = options.maxDelay || 10000; // 10 seconds max
        this.backoffMultiplier = options.backoffMultiplier || 1.5;
        this.jitterRange = options.jitterRange || 0.3; // 30% jitter
    }

    async enforce() {
        const now = Date.now();
        const timeSinceLastRequest = now - this.lastRequestTime;

        if (timeSinceLastRequest < this.adaptiveDelay) {
            const delayNeeded = this.adaptiveDelay - timeSinceLastRequest;
            logger.debug(`Rate limiting: waiting ${Math.round(delayNeeded)}ms before next request`);
            await new Promise(resolve => setTimeout(resolve, delayNeeded));
        }

        this.lastRequestTime = Date.now();
    }

    updateDelay(success) {
        if (success) {
            // Decrease delay on success (but not below minimum)
            this.adaptiveDelay = Math.max(
                this.minDelayBetweenRequests,
                this.adaptiveDelay / this.backoffMultiplier
            );
        } else {
            // Increase delay on failure (but not above maximum)
            this.adaptiveDelay = Math.min(
                this.maxDelay,
                this.adaptiveDelay * this.backoffMultiplier
            );
        }

        // Add jitter to prevent thundering herd
        const jitter = this.adaptiveDelay * this.jitterRange * (Math.random() - 0.5);
        this.adaptiveDelay = Math.max(0, this.adaptiveDelay + jitter);

        logger.debug(`Rate limit delay updated: ${Math.round(this.adaptiveDelay)}ms (success: ${success})`);
    }
}

module.exports = RateLimiter;
