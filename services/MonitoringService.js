const logger = require('../utils/logger').child('MonitoringService');
const DatabaseService = require('./DatabaseService');

class MonitoringService {
    constructor() {
        this.dbService = DatabaseService.getInstance();
        this.metrics = new Map();
        this.alerts = [];
        this.thresholds = {
            responseTime: 5000, // 5 seconds
            errorRate: 0.1, // 10%
            memoryUsage: 0.9, // 90%
            diskUsage: 0.9, // 90%
            connectionCount: 1000
        };

        this.startTime = Date.now();
        this.requestCount = 0;
        this.errorCount = 0;
        this.clientErrorCount = 0;
        this.serverErrorCount = 0;
        this.responseTimeSum = 0;
        this.slowQueries = [];
        this.recentErrors = [];
        this.metricCollectionTimer = null;
        this.cleanupTimer = null;

        this.initializeMetrics();
    }

    initializeMetrics() {
    // Initialize basic metrics
        this.metrics.set('uptime', 0);
        this.metrics.set('requests_total', 0);
        this.metrics.set('errors_total', 0);
        this.metrics.set('response_time_avg', 0);
        this.metrics.set('memory_usage', 0);
        this.metrics.set('cpu_usage', 0);
        this.metrics.set('active_connections', 0);

        // Start periodic metric collection
        this.startMetricCollection();
    }

    startMetricCollection() {
        // Collect system metrics every 30 seconds.
        if (!this.metricCollectionTimer) {
            this.metricCollectionTimer = setInterval(() => {
                this.collectSystemMetrics();
            }, 30000);
            this.metricCollectionTimer.unref?.();
        }

        // Clean up old data every 5 minutes.
        if (!this.cleanupTimer) {
            this.cleanupTimer = setInterval(() => {
                this.cleanupOldData();
            }, 300000);
            this.cleanupTimer.unref?.();
        }
    }

    stop() {
        if (this.metricCollectionTimer) {
            clearInterval(this.metricCollectionTimer);
            this.metricCollectionTimer = null;
        }
        if (this.cleanupTimer) {
            clearInterval(this.cleanupTimer);
            this.cleanupTimer = null;
        }
    }

    collectSystemMetrics() {
        try {
            // Uptime
            this.metrics.set('uptime', Date.now() - this.startTime);

            // Memory usage
            const memUsage = process.memoryUsage();
            this.metrics.set('memory_usage', memUsage.heapUsed / 1024 / 1024); // MB
            this.metrics.set('memory_total', memUsage.heapTotal / 1024 / 1024); // MB

            // CPU usage (approximation)
            const cpuUsage = process.cpuUsage();
            this.metrics.set('cpu_user', cpuUsage.user);
            this.metrics.set('cpu_system', cpuUsage.system);

            // Calculate average response time
            if (this.requestCount > 0) {
                this.metrics.set('response_time_avg', this.responseTimeSum / this.requestCount);
            }

            // Error rate
            if (this.requestCount > 0) {
                this.metrics.set('error_rate', this.errorCount / this.requestCount);
                this.metrics.set('server_error_rate', this.serverErrorCount / this.requestCount);
            }

            // Check thresholds and generate alerts
            this.checkThresholds();
        } catch (error) {
            logger.error('Error collecting system metrics:', error);
        }
    }

    checkThresholds() {
        const memoryUsage = this.metrics.get('memory_usage') || 0;
        const memoryTotal = this.metrics.get('memory_total') || 1;
        const errorRate = this.metrics.get('server_error_rate') || 0;
        const avgResponseTime = this.metrics.get('response_time_avg') || 0;

        // Memory usage alert
        if (memoryUsage / memoryTotal > this.thresholds.memoryUsage) {
            this.generateAlert('high_memory_usage', {
                current: memoryUsage,
                total: memoryTotal,
                percentage: (memoryUsage / memoryTotal * 100).toFixed(2)
            });
        }

        // Server error rate alert. Client-side probe noise like /.git/config should stay visible
        // in recentErrors, but should not mark the deployment unhealthy.
        if (errorRate > this.thresholds.errorRate) {
            this.generateAlert('high_error_rate', {
                current: errorRate,
                threshold: this.thresholds.errorRate,
                percentage: (errorRate * 100).toFixed(2)
            });
        }

        // Response time alert
        if (avgResponseTime > this.thresholds.responseTime) {
            this.generateAlert('slow_response_time', {
                current: avgResponseTime,
                threshold: this.thresholds.responseTime
            });
        }
    }

    generateAlert(type, data) {
        const alert = {
            id: `${type}_${Date.now()}`,
            type,
            message: this.formatAlertMessage(type, data),
            data,
            timestamp: new Date().toISOString(),
            resolved: false
        };

        this.alerts.push(alert);
        logger.warn(`Alert generated: ${alert.message}`, alert);

        // Keep only last 100 alerts
        if (this.alerts.length > 100) {
            this.alerts = this.alerts.slice(-100);
        }
    }

    formatAlertMessage(type, data) {
        switch (type) {
        case 'high_memory_usage':
            return `High memory usage: ${data.percentage}% (${data.current}MB/${data.total}MB)`;
        case 'high_error_rate':
            return `High error rate: ${data.percentage}% (threshold: ${(data.threshold * 100).toFixed(1)}%)`;
        case 'slow_response_time':
            return `Slow response time: ${data.current.toFixed(0)}ms (threshold: ${data.threshold}ms)`;
        default:
            return `Alert: ${type}`;
        }
    }

    /**
   * Track HTTP request
   * @param {Object} req - Express request object
   * @param {Object} res - Express response object
   * @param {number} responseTime - Response time in milliseconds
   */
    trackRequest(req, res, responseTime) {
        this.requestCount++;
        this.responseTimeSum += responseTime;
        this.metrics.set('requests_total', this.requestCount);

        // Track errors
        if (res.statusCode >= 400) {
            this.errorCount++;
            this.metrics.set('errors_total', this.errorCount);

            if (res.statusCode >= 500) {
                this.serverErrorCount++;
                this.metrics.set('server_errors_total', this.serverErrorCount);
            } else {
                this.clientErrorCount++;
                this.metrics.set('client_errors_total', this.clientErrorCount);
            }

            const errorDetails = {
                method: req.method,
                url: req.url,
                statusCode: res.statusCode,
                responseTime,
                timestamp: new Date().toISOString(),
                userAgent: req.get('User-Agent'),
                ip: req.ip
            };

            this.recentErrors.push(errorDetails);

            // Log errors for debugging
            logger.warn(`HTTP ${res.statusCode} error: ${req.method} ${req.url}`, {
                statusCode: res.statusCode,
                method: req.method,
                url: req.url,
                userAgent: req.get('User-Agent')
            });

            // Keep only last 100 errors
            if (this.recentErrors.length > 100) {
                this.recentErrors = this.recentErrors.slice(-100);
            }
        }

        // Track slow requests
        if (responseTime > 1000) {
            this.slowQueries.push({
                method: req.method,
                url: req.url,
                responseTime,
                timestamp: new Date().toISOString()
            });

            // Keep only last 50 slow queries
            if (this.slowQueries.length > 50) {
                this.slowQueries = this.slowQueries.slice(-50);
            }
        }
    }

    /**
   * Track database query performance
   * @param {string} query - SQL query or operation name
   * @param {number} duration - Query duration in milliseconds
   * @param {boolean} success - Whether query was successful
   */
    trackDatabaseQuery(query, duration, success) {
        const queryMetric = {
            query: query.substring(0, 100), // Truncate long queries
            duration,
            success,
            timestamp: new Date().toISOString()
        };

        // Track slow database queries
        if (duration > 1000) {
            this.slowQueries.push(queryMetric);
            logger.warn(`Slow database query: ${query} took ${duration}ms`);
        }

        // Update average database response time
        const dbKey = 'db_response_time_avg';
        const dbCountKey = 'db_query_count';
        const currentAvg = this.metrics.get(dbKey) || 0;
        const currentCount = this.metrics.get(dbCountKey) || 0;

        const newAvg = (currentAvg * currentCount + duration) / (currentCount + 1);
        this.metrics.set(dbKey, newAvg);
        this.metrics.set(dbCountKey, currentCount + 1);
    }

    /**
   * Get current metrics
   * @returns {Object} Current system metrics
   */
    getMetrics() {
        const metrics = Object.fromEntries(this.metrics);
        metrics.uptime = Date.now() - this.startTime;

        return {
            ...metrics,
            uptime_seconds: Math.floor(metrics.uptime / 1000),
            uptime_human: this.formatUptime(metrics.uptime),
            timestamp: new Date().toISOString()
        };
    }

    /**
   * Get performance statistics
   * @returns {Object} Performance statistics
   */
    getPerformanceStats() {
        return {
            requests: {
                total: this.requestCount,
                errors: this.errorCount,
                clientErrors: this.clientErrorCount,
                serverErrors: this.serverErrorCount,
                errorRate: this.requestCount > 0 ? this.errorCount / this.requestCount : 0,
                serverErrorRate: this.requestCount > 0 ? this.serverErrorCount / this.requestCount : 0,
                avgResponseTime: this.requestCount > 0 ? this.responseTimeSum / this.requestCount : 0
            },
            slowQueries: this.slowQueries.slice(-10), // Last 10 slow queries
            recentErrors: this.recentErrors.slice(-10), // Last 10 errors
            alerts: this.alerts.filter(a => !a.resolved).slice(-5), // Last 5 unresolved alerts
            thresholds: this.thresholds
        };
    }

    /**
   * Get health check status
   * @returns {Object} Health check results
   */
    async getHealthCheck() {
        const uptime = Date.now() - this.startTime;
        const health = {
            status: 'healthy',
            timestamp: new Date().toISOString(),
            uptime,
            checks: {}
        };

        try {
            // Database health check
            const dbStats = await this.dbService.getStats();
            health.checks.database = {
                status: 'healthy',
                stats: dbStats
            };
        } catch (error) {
            health.checks.database = {
                status: 'unhealthy',
                error: error.message
            };
            health.status = 'degraded';
        }

        // Memory health check
        const memUsage = process.memoryUsage();
        const memPercentage = memUsage.heapUsed / memUsage.heapTotal;
        health.checks.memory = {
            status: memPercentage > 0.9 ? 'warning' : 'healthy',
            heapUsed: Math.round(memUsage.heapUsed / 1024 / 1024),
            heapTotal: Math.round(memUsage.heapTotal / 1024 / 1024),
            percentage: Math.round(memPercentage * 100)
        };

        if (memPercentage > 0.95) {
            health.status = 'degraded';
        }

        // Error rate health check
        const errorRate = this.requestCount > 0 ? this.serverErrorCount / this.requestCount : 0;
        health.checks.errorRate = {
            status: errorRate > 0.1 ? 'warning' : 'healthy',
            current: Math.round(errorRate * 100) / 100,
            threshold: 0.1
        };

        if (errorRate > 0.2) {
            health.status = 'unhealthy';
        }

        return health;
    }

    formatUptime(milliseconds) {
        const seconds = Math.floor(milliseconds / 1000);
        const minutes = Math.floor(seconds / 60);
        const hours = Math.floor(minutes / 60);
        const days = Math.floor(hours / 24);

        if (days > 0) {
            return `${days}d ${hours % 24}h ${minutes % 60}m`;
        } else if (hours > 0) {
            return `${hours}h ${minutes % 60}m`;
        } else if (minutes > 0) {
            return `${minutes}m ${seconds % 60}s`;
        } else {
            return `${seconds}s`;
        }
    }

    cleanupOldData() {
    // Clean up old slow queries (keep last 24 hours)
        const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;
        this.slowQueries = this.slowQueries.filter(q =>
            new Date(q.timestamp).getTime() > oneDayAgo
        );

        // Clean up old errors (keep last 24 hours)
        this.recentErrors = this.recentErrors.filter(e =>
            new Date(e.timestamp).getTime() > oneDayAgo
        );

        // Clean up old alerts (keep last 7 days)
        const oneWeekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
        this.alerts = this.alerts.filter(a =>
            new Date(a.timestamp).getTime() > oneWeekAgo
        );
    }

    /**
   * Express middleware for tracking requests
   */
    middleware() {
        return (req, res, next) => {
            const startTime = Date.now();

            // Override res.end to capture response time
            const originalEnd = res.end;
            res.end = (...args) => {
                const responseTime = Date.now() - startTime;
                this.trackRequest(req, res, responseTime);
                originalEnd.apply(res, args);
            };

            next();
        };
    }

    /**
   * Resolve an alert
   * @param {string} alertId - Alert ID to resolve
   */
    resolveAlert(alertId) {
        const alert = this.alerts.find(a => a.id === alertId);
        if (alert) {
            alert.resolved = true;
            alert.resolvedAt = new Date().toISOString();
            logger.info(`Alert resolved: ${alert.message}`);
        }
    }
}

module.exports = MonitoringService;
