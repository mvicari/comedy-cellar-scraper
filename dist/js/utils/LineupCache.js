/**
 * LineupCache - Client-side caching using IndexedDB
 */
class LineupCache {
    constructor() {
        this.dbName = 'ComedyCellarCache';
        this.dbVersion = 1;
        this.db = null;
        this.cacheExpiry = 5 * 60 * 1000; // 5 minutes
    }

    /**
     * Initialize the database
     */
    async init() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(this.dbName, this.dbVersion);

            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                this.db = request.result;
                resolve(this.db);
            };

            request.onupgradeneeded = (event) => {
                const db = event.target.result;

                // Create object stores
                if (!db.objectStoreNames.contains('lineups')) {
                    const lineupStore = db.createObjectStore('lineups', { keyPath: 'id' });
                    lineupStore.createIndex('timestamp', 'timestamp', { unique: false });
                }

                if (!db.objectStoreNames.contains('analytics')) {
                    const analyticsStore = db.createObjectStore('analytics', { keyPath: 'id', autoIncrement: true });
                    analyticsStore.createIndex('event', 'event', { unique: false });
                    analyticsStore.createIndex('timestamp', 'timestamp', { unique: false });
                }

                if (!db.objectStoreNames.contains('settings')) {
                    db.createObjectStore('settings', { keyPath: 'key' });
                }
            };
        });
    }

    /**
     * Save lineup data to cache
     */
    async saveLineup(data) {
        if (!this.db) await this.init();

        const transaction = this.db.transaction(['lineups'], 'readwrite');
        const store = transaction.objectStore('lineups');

        const cacheData = {
            id: 'current',
            data: data,
            timestamp: Date.now(),
            version: this.dbVersion
        };

        return new Promise((resolve, reject) => {
            const request = store.put(cacheData);
            request.onsuccess = () => resolve(cacheData);
            request.onerror = () => reject(request.error);
        });
    }

    /**
     * Load lineup data from cache
     */
    async loadLineup() {
        if (!this.db) await this.init();

        const transaction = this.db.transaction(['lineups'], 'readonly');
        const store = transaction.objectStore('lineups');

        return new Promise((resolve, reject) => {
            const request = store.get('current');
            request.onsuccess = () => {
                const result = request.result;
                if (result && this.isCacheValid(result.timestamp)) {
                    resolve(result.data);
                } else {
                    resolve(null);
                }
            };
            request.onerror = () => reject(request.error);
        });
    }

    /**
     * Check if cache is still valid
     */
    isCacheValid(timestamp) {
        return Date.now() - timestamp < this.cacheExpiry;
    }

    /**
     * Clear expired cache entries
     */
    async clearExpired() {
        if (!this.db) await this.init();

        const transaction = this.db.transaction(['lineups'], 'readwrite');
        const store = transaction.objectStore('lineups');
        const index = store.index('timestamp');

        return new Promise((resolve, reject) => {
            const request = index.openCursor();
            request.onsuccess = (event) => {
                const cursor = event.target.result;
                if (cursor) {
                    if (!this.isCacheValid(cursor.value.timestamp)) {
                        cursor.delete();
                    }
                    cursor.continue();
                } else {
                    resolve();
                }
            };
            request.onerror = () => reject(request.error);
        });
    }

    /**
     * Save analytics data
     */
    async saveAnalytics(event, data) {
        if (!this.db) await this.init();

        const transaction = this.db.transaction(['analytics'], 'readwrite');
        const store = transaction.objectStore('analytics');

        const analyticsData = {
            event: event,
            data: data,
            timestamp: Date.now(),
            userAgent: navigator.userAgent,
            url: window.location.href
        };

        return new Promise((resolve, reject) => {
            const request = store.add(analyticsData);
            request.onsuccess = () => resolve(analyticsData);
            request.onerror = () => reject(request.error);
        });
    }

    /**
     * Get analytics data
     */
    async getAnalytics(event = null, limit = 100) {
        if (!this.db) await this.init();

        const transaction = this.db.transaction(['analytics'], 'readonly');
        const store = transaction.objectStore('analytics');

        return new Promise((resolve, reject) => {
            let request;
            if (event) {
                const index = store.index('event');
                request = index.getAll(event);
            } else {
                request = store.getAll();
            }

            request.onsuccess = () => {
                const results = request.result
                    .sort((a, b) => b.timestamp - a.timestamp)
                    .slice(0, limit);
                resolve(results);
            };
            request.onerror = () => reject(request.error);
        });
    }

    /**
     * Save user settings
     */
    async saveSetting(key, value) {
        if (!this.db) await this.init();

        const transaction = this.db.transaction(['settings'], 'readwrite');
        const store = transaction.objectStore('settings');

        return new Promise((resolve, reject) => {
            const request = store.put({ key, value, timestamp: Date.now() });
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });
    }

    /**
     * Get user setting
     */
    async getSetting(key) {
        if (!this.db) await this.init();

        const transaction = this.db.transaction(['settings'], 'readonly');
        const store = transaction.objectStore('settings');

        return new Promise((resolve, reject) => {
            const request = store.get(key);
            request.onsuccess = () => {
                resolve(request.result ? request.result.value : null);
            };
            request.onerror = () => reject(request.error);
        });
    }

    /**
     * Clear all cache data
     */
    async clearAll() {
        if (!this.db) await this.init();

        const stores = ['lineups', 'analytics', 'settings'];
        const promises = stores.map(storeName => {
            const transaction = this.db.transaction([storeName], 'readwrite');
            const store = transaction.objectStore(storeName);
            return new Promise((resolve, reject) => {
                const request = store.clear();
                request.onsuccess = () => resolve();
                request.onerror = () => reject(request.error);
            });
        });

        return Promise.all(promises);
    }

    /**
     * Get cache statistics
     */
    async getStats() {
        if (!this.db) await this.init();

        const stats = {};
        const stores = ['lineups', 'analytics', 'settings'];

        for (const storeName of stores) {
            const transaction = this.db.transaction([storeName], 'readonly');
            const store = transaction.objectStore(storeName);
            
            stats[storeName] = await new Promise((resolve, reject) => {
                const request = store.count();
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
        }

        return stats;
    }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = LineupCache;
}


