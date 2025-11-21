/**
 * Scheduler Service
 * Handles automated tasks and cron jobs
 */
const cron = require('node-cron');
const config = require('../config');

class SchedulerService {
    constructor(lineupService, wsServer) {
        this.lineupService = lineupService;
        this.wsServer = wsServer;
        this.jobs = new Map();
        this.isRunning = false;
    }

    /**
     * Start all scheduled jobs
     */
    start() {
        if (this.isRunning) {
            console.log('Scheduler already running');
            return;
        }

        console.log('🚀 Starting scheduler service...');

        // Data refresh job
        this.scheduleDataRefresh();

        // Cache cleanup job
        this.scheduleCacheCleanup();

        // Health check job
        this.scheduleHealthCheck();

        this.isRunning = true;
        console.log('✅ Scheduler service started');
    }

    /**
     * Stop all scheduled jobs
     */
    stop() {
        if (!this.isRunning) return;

        console.log('🛑 Stopping scheduler service...');

        this.jobs.forEach((job, name) => {
            job.destroy();
            console.log(`Stopped job: ${name}`);
        });

        this.jobs.clear();
        this.isRunning = false;
        console.log('✅ Scheduler service stopped');
    }

    /**
     * Schedule automatic data refresh
     */
    scheduleDataRefresh() {
        const job = cron.schedule(config.cron.dataRefresh, async () => {
            try {
                console.log('🔄 Scheduled data refresh starting...');

                const startTime = Date.now();
                await this.lineupService.refreshLineup();
                const duration = Date.now() - startTime;

                console.log(`✅ Scheduled data refresh completed in ${duration}ms`);

                // Broadcast update to WebSocket clients
                if (this.wsServer) {
                    const lineupData = {
                        shows: this.lineupService.getAllShows(),
                        lastUpdated: this.lineupService.state.lastUpdated,
                        stats: this.lineupService.getStats()
                    };
                    this.wsServer.broadcastLineupUpdate(lineupData);
                }
            } catch (error) {
                console.error('❌ Scheduled data refresh failed:', error);

                // Broadcast error to WebSocket clients
                if (this.wsServer) {
                    this.wsServer.broadcast({
                        type: 'refreshError',
                        error: error.message,
                        timestamp: new Date().toISOString()
                    });
                }
            }
        }, {
            scheduled: false // Don't start immediately
        });

        this.jobs.set('dataRefresh', job);
        job.start();
        console.log('📅 Data refresh job scheduled');
    }

    /**
     * Schedule cache cleanup
     */
    scheduleCacheCleanup() {
        const job = cron.schedule(config.cron.cacheCleanup, () => {
            try {
                console.log('🧹 Running cache cleanup...');

                // Clean up old cache files
                this.cleanupCache();

                // Clean up old log files
                this.cleanupLogs();

                console.log('✅ Cache cleanup completed');
            } catch (error) {
                console.error('❌ Cache cleanup failed:', error);
            }
        }, {
            scheduled: false
        });

        this.jobs.set('cacheCleanup', job);
        job.start();
        console.log('📅 Cache cleanup job scheduled');
    }

    /**
     * Schedule health checks
     */
    scheduleHealthCheck() {
        const job = cron.schedule('*/10 * * * *', () => { // Every 10 minutes
            try {
                const stats = this.getHealthStats();

                if (stats.status === 'unhealthy') {
                    console.error('🚨 Health check failed:', stats.issues);
                } else {
                    console.log('💚 Health check passed');
                }
            } catch (error) {
                console.error('❌ Health check error:', error);
            }
        }, {
            scheduled: false
        });

        this.jobs.set('healthCheck', job);
        job.start();
        console.log('📅 Health check job scheduled');
    }

    /**
     * Clean up old cache files
     */
    cleanupCache() {
        // Implementation for cache cleanup
        // This would typically remove files older than a certain age
        console.log('Cache cleanup placeholder - implement file cleanup logic');
    }

    /**
     * Clean up old log files
     */
    cleanupLogs() {
        // Implementation for log cleanup
        console.log('Log cleanup placeholder - implement log rotation logic');
    }

    /**
     * Get health statistics
     * @returns {Object} Health status
     */
    getHealthStats() {
        const stats = {
            status: 'healthy',
            timestamp: new Date().toISOString(),
            issues: []
        };

        // Check lineup service health
        if (!this.lineupService) {
            stats.issues.push('Lineup service not available');
            stats.status = 'unhealthy';
        } else {
            const serviceStats = this.lineupService.getStats();
            if (serviceStats.lastUpdated) {
                const lastUpdate = new Date(serviceStats.lastUpdated);
                const hoursSinceUpdate = (Date.now() - lastUpdate.getTime()) / (1000 * 60 * 60);

                if (hoursSinceUpdate > 1) {
                    stats.issues.push(`Data not updated for ${hoursSinceUpdate.toFixed(1)} hours`);
                    stats.status = 'degraded';
                }
            }
        }

        // Check WebSocket server
        if (!this.wsServer) {
            stats.issues.push('WebSocket server not available');
            stats.status = 'degraded';
        }

        return stats;
    }

    /**
     * Manually trigger data refresh
     * @returns {Promise<Object>} Refresh result
     */
    async triggerManualRefresh() {
        try {
            console.log('🔄 Manual data refresh triggered');

            const startTime = Date.now();
            await this.lineupService.refreshLineup();
            const duration = Date.now() - startTime;

            const result = {
                success: true,
                duration,
                lastUpdated: this.lineupService.state.lastUpdated,
                showsCount: this.lineupService.getAllShows().length
            };

            console.log(`✅ Manual refresh completed in ${duration}ms`);

            // Broadcast update
            if (this.wsServer) {
                const lineupData = {
                    shows: this.lineupService.getAllShows(),
                    lastUpdated: this.lineupService.state.lastUpdated,
                    stats: this.lineupService.getStats()
                };
                this.wsServer.broadcastLineupUpdate(lineupData);
            }

            return result;
        } catch (error) {
            console.error('❌ Manual refresh failed:', error);
            throw error;
        }
    }

    /**
     * Get scheduler statistics
     * @returns {Object} Scheduler statistics
     */
    getStats() {
        return {
            isRunning: this.isRunning,
            jobs: Array.from(this.jobs.keys()),
            nextRuns: Object.fromEntries(
                Array.from(this.jobs.entries()).map(([name, job]) => [
                    name,
                    job.nextDate?.toISOString() || null
                ])
            )
        };
    }
}

module.exports = SchedulerService;
