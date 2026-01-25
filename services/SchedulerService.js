/**
 * Scheduler Service
 * Handles automated tasks and cron jobs
 */
const cron = require('node-cron');
const config = require('../config');
const logger = require('../utils/logger').child('SchedulerService');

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
            logger.info('Scheduler already running');
            return;
        }

        logger.info('🚀 Starting scheduler service...');

        // Data refresh job
        this.scheduleDataRefresh();

        // Health check job
        this.scheduleHealthCheck();

        this.isRunning = true;
        logger.info('✅ Scheduler service started');
    }

    /**
     * Stop all scheduled jobs
     */
    stop() {
        if (!this.isRunning) return;

        logger.info('🛑 Stopping scheduler service...');

        this.jobs.forEach((job, name) => {
            job.destroy();
            logger.info(`Stopped job: ${name}`);
        });

        this.jobs.clear();
        this.isRunning = false;
        logger.info('✅ Scheduler service stopped');
    }

    /**
     * Schedule automatic data refresh
     */
    scheduleDataRefresh() {
        const job = cron.schedule(config.cron.dataRefresh, async () => {
            try {
                logger.info('🔄 Scheduled data refresh starting...');
                await this._runRefresh();
            } catch (error) {
                logger.error('❌ Scheduled data refresh failed:', error.message);
            }
        }, {
            scheduled: false
        });

        this.jobs.set('dataRefresh', job);
        job.start();
        logger.info('📅 Data refresh job scheduled');
    }

    /**
     * Run the data refresh (in-process for reliability)
     * @private
     */
    async _runRefresh() {
        // Run refresh in-process for better reliability in containerized environments
        if (this.lineupService && typeof this.lineupService.refreshLineup === 'function') {
            await this.lineupService.refreshLineup();
            logger.info('✅ Data refresh completed successfully');

            // Broadcast update to WebSocket clients
            if (this.wsServer && typeof this.wsServer.broadcastLineupUpdate === 'function') {
                const lineupData = {
                    shows: this.lineupService.getAllShows(),
                    lastUpdated: this.lineupService.state?.lastUpdated,
                    stats: this.lineupService.getStats()
                };
                this.wsServer.broadcastLineupUpdate(lineupData);
            }
        } else {
            throw new Error('LineupService not available or missing refreshLineup method');
        }
    }

    /**
     * Schedule health checks
     */
    scheduleHealthCheck() {
        const job = cron.schedule(config.cron.healthCheck, () => { // Every 10 minutes
            try {
                const stats = this.getHealthStats();

                if (stats.status === 'unhealthy') {
                    console.error('🚨 Health check failed:', stats.issues);
                } else {
                    logger.info('💚 Health check passed');
                }
            } catch (error) {
                console.error('❌ Health check error:', error);
            }
        }, {
            scheduled: false
        });

        this.jobs.set('healthCheck', job);
        job.start();
        logger.info('📅 Health check job scheduled');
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
        logger.info('🔄 Manual data refresh triggered');

        try {
            await this._runRefresh();
            return {
                success: true,
                lastUpdated: this.lineupService?.state?.lastUpdated
            };
        } catch (error) {
            logger.error('❌ Manual data refresh failed:', error.message);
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
