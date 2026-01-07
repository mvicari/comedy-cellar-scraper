const logger = require('../../utils/logger').child('CircuitBreaker');

class CircuitBreaker {
    constructor(options = {}) {
        this.state = 'CLOSED';
        this.failureCount = 0;
        this.failureThreshold = options.failureThreshold || 5;
        this.recoveryTimeout = options.recoveryTimeout || 30000;
        this.lastFailureTime = null;
        this.successCount = 0;
        this.successThreshold = options.successThreshold || 3;
        this.name = options.name || 'default';
        this.dbService = options.dbService || null;
        this.persistenceEnabled = !!this.dbService;
    }

    async loadState() {
        if (!this.persistenceEnabled) return;
        try {
            const saved = await this.dbService.getSetting(`circuit_breaker_${this.name}`);
            if (saved && saved.value) {
                const data = saved.value;
                this.state = data.state || 'CLOSED';
                this.failureCount = data.failureCount || 0;
                this.lastFailureTime = data.lastFailureTime || null;
                this.successCount = data.successCount || 0;
                logger.info(`Loaded circuit breaker state: ${this.state}, failures: ${this.failureCount}`);
            }
        } catch (error) {
            logger.warn('Failed to load circuit breaker state:', error.message);
        }
    }

    async saveState() {
        if (!this.persistenceEnabled) return;
        try {
            await this.dbService.setSetting(
                `circuit_breaker_${this.name}`,
                {
                    state: this.state,
                    failureCount: this.failureCount,
                    lastFailureTime: this.lastFailureTime,
                    successCount: this.successCount,
                    updatedAt: new Date().toISOString()
                },
                'json',
                'Circuit breaker state for API resilience',
                false
            );
        } catch (error) {
            logger.warn('Failed to save circuit breaker state:', error.message);
        }
    }

    async canMakeRequest() {
        const now = Date.now();

        switch (this.state) {
        case 'CLOSED':
            return true;

        case 'OPEN':
            if (now - this.lastFailureTime > this.recoveryTimeout) {
                logger.info('Circuit breaker: transitioning to HALF_OPEN');
                this.state = 'HALF_OPEN';
                this.successCount = 0;
                await this.saveState();
                return true;
            }
            return false;

        case 'HALF_OPEN':
            return true;

        default:
            return true;
        }
    }

    async recordResult(success) {
        let stateChanged = false;

        if (success) {
            if (this.failureCount > 0) stateChanged = true;
            this.failureCount = 0;

            if (this.state === 'HALF_OPEN') {
                this.successCount++;
                if (this.successCount >= this.successThreshold) {
                    logger.info('Circuit breaker: transitioning to CLOSED');
                    this.state = 'CLOSED';
                    stateChanged = true;
                }
            }
        } else {
            this.failureCount++;
            this.lastFailureTime = Date.now();
            stateChanged = true;

            if (this.failureCount >= this.failureThreshold) {
                logger.warn('Circuit breaker: transitioning to OPEN');
                this.state = 'OPEN';
            }
        }

        if (stateChanged) {
            await this.saveState();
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
