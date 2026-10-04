/**
 * Standalone Refresh Script
 * Can be run manually or as a background process
 */
const LineupService = require('../services/LineupService');
const logger = require('../utils/logger').child('RefreshJob');

async function run() {
    logger.info('🚀 Starting standalone lineup refresh...');
    const startTime = Date.now();

    try {
        // Initialize service (no need for cache service in standalone run as it writes to disk)
        const lineupService = new LineupService();
        const result = await lineupService.refreshLineup();

        const duration = Date.now() - startTime;
        if (result) {
            logger.info(`✅ Lineup refresh completed successfully in ${duration}ms`);
        } else {
            logger.info(`Lineup refresh produced no update (${duration}ms)`);
        }
        process.exit(0);
    } catch (error) {
        logger.error(`❌ Lineup refresh failed: ${error.message}`);
        console.error(error);
        process.exit(1);
    }
}

run();
