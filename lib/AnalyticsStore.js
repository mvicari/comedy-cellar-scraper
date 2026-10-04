const fs = require('fs').promises;
const path = require('path');
const logger = require('../utils/logger').child('AnalyticsStore');
const config = require('../config/default');

class AnalyticsStore {
    constructor() {
        this.analyticsDir = 'data/analytics';
        this.maxFileSize = 10 * 1024 * 1024; // 10MB per file
        this.maxFiles = 10;
        this.currentFile = null;
        this.memoryBuffer = [];
        this.maxMemoryBufferSize = config.analytics.maxEntries || 1000;
        this.flushInterval = 5000; // Flush to disk every 5 seconds
        this.flushTimer = null;
        this.flushing = null;

        this.init();
    }

    async init() {
        try {
            // Create analytics directory if it doesn't exist
            await fs.mkdir(this.analyticsDir, { recursive: true });

            // Start periodic flush
            this.startPeriodicFlush();

            // Load current file
            await this.loadCurrentFile();

            logger.info('Analytics store initialized');
        } catch (error) {
            logger.error('Failed to initialize analytics store:', error);
        }
    }

    async loadCurrentFile() {
        try {
            const files = await fs.readdir(this.analyticsDir);
            const analyticsFiles = files
                .filter(f => f.startsWith('analytics-') && f.endsWith('.json'))
                .sort();

            if (analyticsFiles.length > 0) {
                this.currentFile = path.join(this.analyticsDir, analyticsFiles[analyticsFiles.length - 1]);

                // Check if current file is too large
                const stats = await fs.stat(this.currentFile);
                if (stats.size >= this.maxFileSize) {
                    await this.rotateFile();
                }
            } else {
                await this.createNewFile();
            }
        } catch (error) {
            logger.error('Failed to load current file:', error);
            await this.createNewFile();
        }
    }

    async createNewFile() {
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        this.currentFile = path.join(this.analyticsDir, `analytics-${timestamp}.json`);
        await fs.writeFile(this.currentFile, '[]', 'utf8');
        logger.info('Created new analytics file', { file: this.currentFile });
    }

    async rotateFile() {
        await this.createNewFile();
        await this.cleanupOldFiles();
    }

    async cleanupOldFiles() {
        try {
            const files = await fs.readdir(this.analyticsDir);
            const analyticsFiles = files
                .filter(f => f.startsWith('analytics-') && f.endsWith('.json'))
                .sort();

            // Remove oldest files if we exceed maxFiles
            while (analyticsFiles.length > this.maxFiles) {
                const oldestFile = analyticsFiles.shift();
                await fs.unlink(path.join(this.analyticsDir, oldestFile));
                logger.info('Removed old analytics file', { file: oldestFile });
            }
        } catch (error) {
            logger.error('Failed to cleanup old files:', error);
        }
    }

    async store(sessionId, events) {
        try {
            const entry = {
                sessionId,
                events,
                timestamp: Date.now(),
                date: new Date().toISOString()
            };

            // Add to memory buffer
            this.memoryBuffer.push(entry);

            // Trim buffer if too large
            if (this.memoryBuffer.length > this.maxMemoryBufferSize) {
                this.memoryBuffer = this.memoryBuffer.slice(-this.maxMemoryBufferSize);
            }

            // Check if we should flush immediately
            if (this.memoryBuffer.length >= 100) {
                await this.flush();
            }

            return { success: true, buffered: this.memoryBuffer.length };
        } catch (error) {
            logger.error('Failed to store analytics:', error);
            return { success: false, error: error.message };
        }
    }

    async flush() {
        // Serialize flushes: the periodic timer and store() can both fire, and two
        // overlapping read-modify-write cycles would duplicate or drop entries.
        if (this.flushing) return this.flushing;
        if (this.memoryBuffer.length === 0) return;

        this.flushing = this._flushBuffer().finally(() => {
            this.flushing = null;
        });
        return this.flushing;
    }

    async _flushBuffer() {
        // Take ownership of the current entries; anything stored while we await
        // I/O stays in the live buffer instead of being wiped by a later reset.
        const batch = this.memoryBuffer.splice(0);

        try {
            let existingData = [];
            try {
                const content = await fs.readFile(this.currentFile, 'utf8');
                existingData = JSON.parse(content);
            } catch (error) {
                // File might be empty or corrupted
                existingData = [];
            }

            existingData.push(...batch);

            // Compact JSON: pretty-printing inflated a file that is fully rewritten on every flush.
            await fs.writeFile(this.currentFile, JSON.stringify(existingData), 'utf8');

            logger.debug(`Flushed ${batch.length} analytics entries to disk`);

            // Check if file needs rotation
            const stats = await fs.stat(this.currentFile);
            if (stats.size >= this.maxFileSize) {
                await this.rotateFile();
            }
        } catch (error) {
            // Keep the entries for the next attempt (bounded by the buffer cap).
            this.memoryBuffer = batch.concat(this.memoryBuffer).slice(-this.maxMemoryBufferSize);
            logger.error('Failed to flush analytics:', error);
        }
    }

    startPeriodicFlush() {
        if (this.flushTimer) return;

        this.flushTimer = setInterval(() => {
            this.flush().catch(error => {
                logger.error('Periodic flush failed:', error);
            });
        }, this.flushInterval);
        this.flushTimer.unref?.();
    }

    async query(options = {}) {
        const { limit = 100, event, sessionId, startTime, endTime } = options;
        const results = [];

        try {
            // First check memory buffer
            let bufferResults = this.memoryBuffer;

            // Apply filters
            if (event) {
                bufferResults = bufferResults.filter(entry =>
                    entry.events.some(e => e.event === event)
                );
            }

            if (sessionId) {
                bufferResults = bufferResults.filter(entry =>
                    entry.sessionId === sessionId
                );
            }

            if (startTime) {
                bufferResults = bufferResults.filter(entry =>
                    entry.timestamp >= startTime
                );
            }

            if (endTime) {
                bufferResults = bufferResults.filter(entry =>
                    entry.timestamp <= endTime
                );
            }

            results.push(...bufferResults);

            // If we need more results, read from files
            if (results.length < limit) {
                const files = await fs.readdir(this.analyticsDir);
                const analyticsFiles = files
                    .filter(f => f.startsWith('analytics-') && f.endsWith('.json'))
                    .sort()
                    .reverse(); // Most recent first

                for (const file of analyticsFiles) {
                    if (results.length >= limit) break;

                    try {
                        const content = await fs.readFile(path.join(this.analyticsDir, file), 'utf8');
                        let fileData = JSON.parse(content);

                        // Apply filters
                        if (event) {
                            fileData = fileData.filter(entry =>
                                entry.events.some(e => e.event === event)
                            );
                        }

                        if (sessionId) {
                            fileData = fileData.filter(entry =>
                                entry.sessionId === sessionId
                            );
                        }

                        if (startTime) {
                            fileData = fileData.filter(entry =>
                                entry.timestamp >= startTime
                            );
                        }

                        if (endTime) {
                            fileData = fileData.filter(entry =>
                                entry.timestamp <= endTime
                            );
                        }

                        results.push(...fileData);
                    } catch (error) {
                        logger.warn(`Failed to read analytics file ${file}:`, error);
                    }
                }
            }

            // Sort by timestamp descending and limit
            return results
                .sort((a, b) => b.timestamp - a.timestamp)
                .slice(0, limit);
        } catch (error) {
            logger.error('Failed to query analytics:', error);
            return [];
        }
    }

    async getStats() {
        try {
            const files = await fs.readdir(this.analyticsDir);
            const analyticsFiles = files.filter(f => f.startsWith('analytics-') && f.endsWith('.json'));

            let totalEntries = this.memoryBuffer.length;
            let totalSize = 0;

            for (const file of analyticsFiles) {
                const stats = await fs.stat(path.join(this.analyticsDir, file));
                totalSize += stats.size;

                // Estimate entries (rough approximation)
                totalEntries += Math.floor(stats.size / 500); // Assume ~500 bytes per entry
            }

            return {
                totalFiles: analyticsFiles.length,
                totalSize,
                totalEntries,
                memoryBufferSize: this.memoryBuffer.length,
                currentFile: path.basename(this.currentFile)
            };
        } catch (error) {
            logger.error('Failed to get analytics stats:', error);
            return {
                error: error.message
            };
        }
    }

    async cleanup() {
        try {
            // Flush any remaining data
            await this.flush();

            // Stop periodic flush
            if (this.flushTimer) {
                clearInterval(this.flushTimer);
                this.flushTimer = null;
            }

            logger.info('Analytics store cleaned up');
        } catch (error) {
            logger.error('Failed to cleanup analytics store:', error);
        }
    }
}

module.exports = AnalyticsStore;
