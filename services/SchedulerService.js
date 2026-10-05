/**
 * Scheduler Service
 * Handles automated tasks and cron jobs
 */
const cron = require('node-cron');
const config = require('../config');
const logger = require('../utils/logger').child('SchedulerService');

class SchedulerService {
    constructor(lineupService) {
        this.lineupService = lineupService;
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

        // Tiered data refresh jobs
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
     * Schedule tiered data refresh.
     *
     * Rather than re-scraping the whole horizon on one cadence, each tier gets a cadence
     * matched to how fast its data actually changes. Near-term shows move constantly
     * (lineups get published, seats sell); shows two months out essentially never change
     * until they get close.
     */
    scheduleDataRefresh() {
        const tiers = config.scraping?.tiers || {};

        const schedule = (name, expression, window) => {
            if (!expression || !window) return;

            const job = cron.schedule(expression, async () => {
                try {
                    logger.info(`🔄 Scheduled ${name} refresh starting (days ${window.startOffset}-${window.daysAhead})...`);
                    await this._runRefresh({ ...window, label: `${name} tier` });
                } catch (error) {
                    logger.error(`❌ Scheduled ${name} refresh failed:`, error.message);
                }
            }, {
                scheduled: false
            });

            this.jobs.set(`dataRefresh:${name}`, job);
            job.start();
            logger.info(`📅 ${name} refresh scheduled (${expression}) for days ${window.startOffset}-${window.daysAhead}`);
        };

        schedule('near', config.cron.dataRefresh, tiers.near);
        schedule('mid', config.cron.dataRefreshMid, tiers.mid);
        schedule('far', config.cron.dataRefreshFar, tiers.far);
    }

    /**
     * Run the data refresh (in-process for reliability)
     * @param {Object} [window] - Optional window options passed through to LineupService
     * @private
     */
    async _runRefresh(window = {}) {
        // Run refresh in-process for better reliability in containerized environments
        if (this.lineupService && typeof this.lineupService.refreshLineup === 'function') {
            const result = await this.lineupService.refreshLineup(window);
            if (result) {
                logger.info('✅ Data refresh completed successfully');
            } else {
                // LineupService has already logged why (cooldown, or a scrape with no shows)
                logger.info('Data refresh produced no update');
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
