/**
 * Admin dashboard behaviour.
 *
 * Extracted from an inline <script> so the app can ship a Content-Security-Policy
 * without 'unsafe-inline' in script-src.
 *
 * The dashboard is reached as /admin?apiKey=<key>. The admin API endpoints it queries
 * require the same credential, so the key is carried from the page URL into every
 * request via the X-Admin-API-Key header (previously these calls were unauthenticated
 * and always came back 401).
 */
(() => {
    'use strict';

    let autoRefreshInterval;

    // Read the key from the URL used to open the dashboard, then strip it from the
    // visible address bar so it doesn't linger in screenshots or shoulder-surfing range.
    const adminKey = new URLSearchParams(window.location.search).get('apiKey') || '';
    if (adminKey && window.history.replaceState) {
        window.history.replaceState({}, '', window.location.pathname);
    }

    const authHeaders = () => (adminKey ? { 'X-Admin-API-Key': adminKey } : {});

    async function fetchJSON(url) {
        try {
            const response = await fetch(url, { headers: authHeaders() });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return await response.json();
        } catch (error) {
            console.error(`Error fetching ${url}:`, error);
            return null;
        }
    }

    function formatBytes(bytes) {
        if (!bytes) return '0 B';
        const k = 1024;
        const sizes = ['B', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
    }

    function formatDuration(ms) {
        const seconds = Math.floor(ms / 1000);
        const minutes = Math.floor(seconds / 60);
        const hours = Math.floor(minutes / 60);
        const days = Math.floor(hours / 24);

        if (days > 0) return `${days}d ${hours % 24}h`;
        if (hours > 0) return `${hours}h ${minutes % 60}m`;
        if (minutes > 0) return `${minutes}m ${seconds % 60}s`;
        return `${seconds}s`;
    }

    /** Render an "unavailable" note into a panel when its endpoint fails. */
    function setUnavailable(id, reason) {
        const el = document.getElementById(id);
        if (el) el.textContent = reason || 'Unavailable';
    }

    async function refreshHealth() {
        const health = await fetchJSON('/api/health');
        if (!health) return setUnavailable('health-status', 'Health endpoint unavailable');

        const statusClass = health.status === 'healthy'
            ? 'status-healthy'
            : health.status === 'degraded' ? 'status-warning' : 'status-error';

        document.getElementById('health-status').innerHTML = `
            <div class="${statusClass}">
                <h3>Status: ${String(health.status || '').toUpperCase()}</h3>
                <p>Uptime: ${formatDuration(health.uptime || 0)}</p>
            </div>
            <pre>${JSON.stringify(health.checks, null, 2)}</pre>
        `;
    }

    async function refreshMetrics() {
        const metrics = await fetchJSON('/api/metrics');
        if (!metrics) return;

        document.getElementById('metrics-grid').innerHTML = `
            <div class="metric">
                <div class="metric-value">${metrics.requests_total || 0}</div>
                <div class="metric-label">Total Requests</div>
            </div>
            <div class="metric">
                <div class="metric-value">${metrics.errors_total || 0}</div>
                <div class="metric-label">Total Errors</div>
            </div>
            <div class="metric">
                <div class="metric-value">${Math.round(metrics.response_time_avg || 0)}ms</div>
                <div class="metric-label">Avg Response Time</div>
            </div>
            <div class="metric">
                <div class="metric-value">${Math.round(metrics.memory_usage || 0)}MB</div>
                <div class="metric-label">Memory Usage</div>
            </div>
            <div class="metric">
                <div class="metric-value">${metrics.active_connections || 0}</div>
                <div class="metric-label">Active Connections</div>
            </div>
            <div class="metric">
                <div class="metric-value">${metrics.uptime_human || '-'}</div>
                <div class="metric-label">Uptime</div>
            </div>
        `;
    }

    async function refreshPerformance() {
        const perf = await fetchJSON('/api/performance');
        if (!perf) return setUnavailable('performance-stats', 'Performance endpoint unavailable');

        document.getElementById('performance-stats').innerHTML = `
            <h4>Request Statistics</h4>
            <p>Total: ${perf.requests.total}, Errors: ${perf.requests.errors}</p>
            <p>Error Rate: ${(perf.requests.errorRate * 100).toFixed(2)}%</p>
            <p>Average Response Time: ${Math.round(perf.requests.avgResponseTime)}ms</p>

            <h4>Recent Slow Queries (${perf.slowQueries.length})</h4>
            <pre>${JSON.stringify(perf.slowQueries.slice(-5), null, 2)}</pre>

            <h4>Recent Errors (${perf.recentErrors.length})</h4>
            <pre>${JSON.stringify(perf.recentErrors.slice(-3), null, 2)}</pre>
        `;
    }

    async function refreshDbStats() {
        const stats = await fetchJSON('/api/db-stats');
        if (!stats) return setUnavailable('db-stats', 'Requires a valid admin key');

        document.getElementById('db-stats').innerHTML = `
            <p>Shows: ${stats.shows || 0}</p>
            <p>Comedians: ${stats.comedians || 0}</p>
            <p>Venues: ${stats.venues || 0}</p>
            <p>Analytics Records: ${stats.analytics || 0}</p>
            <p>Database Size: ${formatBytes(stats.database?.size || 0)}</p>
            <p>Page Count: ${stats.database?.pageCount || 0}</p>
        `;
    }

    async function refreshCacheStats() {
        const stats = await fetchJSON('/api/cache-stats');
        if (!stats) return setUnavailable('cache-stats', 'Requires a valid admin key');

        document.getElementById('cache-stats').innerHTML = `
            <p>Memory Cache Entries: ${stats.memory?.count ?? stats.memory?.size ?? 0}</p>
            <p>Expired Entries: ${stats.memory?.expired || 0}</p>
            <p>Memory Used: ${stats.memory?.size || 'unknown'}</p>
            <p>Default TTL: ${Math.round((stats.defaultTTL || 0) / 1000)}s</p>
        `;
    }

    async function clearCache() {
        try {
            const response = await fetch('/api/clear-cache', {
                method: 'POST',
                headers: authHeaders()
            });
            const result = await response.json();
            window.alert(`Cache cleared: ${JSON.stringify(result.cleared ?? result)}`);
            refreshCacheStats();
        } catch (error) {
            window.alert(`Error clearing cache: ${error.message}`);
        }
    }

    function refreshAll() {
        refreshHealth();
        refreshMetrics();
        refreshPerformance();
        refreshDbStats();
        refreshCacheStats();
        document.getElementById('last-updated').textContent = new Date().toLocaleTimeString();
    }

    const ACTIONS = {
        'refresh-health': refreshHealth,
        'refresh-performance': refreshPerformance,
        'refresh-db-stats': refreshDbStats,
        'refresh-cache-stats': refreshCacheStats,
        'clear-cache': clearCache
    };

    // Delegated listeners replace the former inline onclick= attributes.
    document.addEventListener('click', (event) => {
        const trigger = event.target.closest('[data-action]');
        if (!trigger) return;
        const handler = ACTIONS[trigger.dataset.action];
        if (handler) handler();
    });

    const startAutoRefresh = () => {
        clearInterval(autoRefreshInterval);
        autoRefreshInterval = setInterval(refreshAll, 30000);
        document.getElementById('auto-refresh-status').textContent = 'Enabled';
    };

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            clearInterval(autoRefreshInterval);
            document.getElementById('auto-refresh-status').textContent = 'Paused';
        } else {
            startAutoRefresh();
            refreshAll();
        }
    });

    refreshAll();
    startAutoRefresh();
})();
