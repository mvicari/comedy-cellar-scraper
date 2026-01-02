const logger = require('../../utils/logger').child('CircuitBreaker');

class CircuitBreaker {
    constructor(options = {}) {
        this.state = 'CLOSED'; // CLOSED, OPEN, HALF_OPEN
        this.failureCount = 0;
        this.failureThreshold = options.failureThreshold || 5;
        this.recoveryTimeout = options.recoveryTimeout || 30000; // 30 seconds
        this.lastFailureTime = null;
        this.successCount = 0;
        this.successThreshold = options.successThreshold || 3;
    }

    canMakeRequest() {
        const now = Date.now();

        switch (this.state) {
        case 'CLOSED':
            return true;

        case 'OPEN':
            if (now - this.lastFailureTime > this.recoveryTimeout) {
                logger.info('Circuit breaker: transitioning to HALF_OPEN');
                this.state = 'HALF_OPEN';
                this.successCount = 0;
                return true;
            }
            return false;

        case 'HALF_OPEN':
            return true;

        default:
            return true;
        }
    }

    recordResult(success) {
        if (success) {
            this.failureCount = 0;

            if (this.state === 'HALF_OPEN') {
                this.successCount++;
                if (this.successCount >= this.successThreshold) {
                    logger.info('Circuit breaker: transitioning to CLOSED');
                    this.state = 'CLOSED';
                }
            }
        } else {
            this.failureCount++;
            this.lastFailureTime = Date.now();

            if (this.failureCount >= this.failureThreshold) {
                logger.warn('Circuit breaker: transitioning to OPEN');
                this.state = 'OPEN';
            }
        }
    }

    getInfo() {
        return {
            state: this.state,
            failureCount: this.failureCount,
            failureThreshold: this.failureThreshold,
            lastFailureTime: this.lastFailureTime
                ? new Date(this.lastFailureTime).toISOString()
                : null,
            successCount: this.successCount,
            successThreshold: this.successThreshold
        };
    }
}

module.exports = CircuitBreaker;
