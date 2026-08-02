'use strict';

let autoRefreshInterval;
let csrfToken;

function appendText(parent, tagName, text, className) {
    const element = document.createElement(tagName);
    element.textContent = String(text);
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
}

function replaceWithLines(containerId, lines) {
    const container = document.getElementById(containerId);
    const fragment = document.createDocumentFragment();
    for (const line of lines) appendText(fragment, 'p', line);
    container.replaceChildren(fragment);
}

function appendJSON(parent, value) {
    appendText(parent, 'pre', JSON.stringify(value, null, 2));
}

async function fetchJSON(url, options = {}) {
    const response = await fetch(url, { credentials: 'same-origin', ...options });
    if (response.status === 401) {
        window.location.replace('/admin/login');
        throw new Error('Admin session expired');
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.status === 204 ? null : response.json();
}

function reportError(error) {
    document.getElementById('dashboard-message').textContent = error.message;
}

function formatBytes(bytes) {
    if (!bytes) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const unitIndex = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return `${(bytes / (1024 ** unitIndex)).toFixed(2)} ${units[unitIndex]}`;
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

async function refreshHealth() {
    const health = await fetchJSON('/api/health');
    const container = document.getElementById('health-status');
    const fragment = document.createDocumentFragment();
    const statusClass = health.status === 'healthy'
        ? 'status-healthy'
        : health.status === 'degraded' ? 'status-warning' : 'status-error';
    const status = appendText(fragment, 'div', '', statusClass);
    appendText(status, 'h3', `Status: ${String(health.status).toUpperCase()}`);
    appendText(status, 'p', `Uptime: ${formatDuration(health.uptime)}`);
    appendJSON(fragment, health.checks || {});
    container.replaceChildren(fragment);
}

async function refreshMetrics() {
    const metrics = await fetchJSON('/api/metrics');
    const values = [
        [metrics.requests_total || 0, 'Total Requests'],
        [metrics.errors_total || 0, 'Total Errors'],
        [`${Math.round(metrics.response_time_avg || 0)}ms`, 'Avg Response Time'],
        [`${Math.round(metrics.memory_usage || 0)}MB`, 'Memory Usage'],
        [metrics.active_connections || 0, 'Active Connections'],
        [metrics.uptime_human || '-', 'Uptime']
    ];
    const fragment = document.createDocumentFragment();
    for (const [value, label] of values) {
        const metric = appendText(fragment, 'div', '', 'metric');
        appendText(metric, 'div', value, 'metric-value');
        appendText(metric, 'div', label, 'metric-label');
    }
    document.getElementById('metrics-grid').replaceChildren(fragment);
}

async function refreshPerformance() {
    const perf = await fetchJSON('/api/performance');
    const container = document.getElementById('performance-stats');
    const fragment = document.createDocumentFragment();
    appendText(fragment, 'h4', 'Request Statistics');
    appendText(fragment, 'p', `Total: ${perf.requests.total}, Errors: ${perf.requests.errors}`);
    appendText(fragment, 'p', `Error Rate: ${(perf.requests.errorRate * 100).toFixed(2)}%`);
    appendText(fragment, 'p', `Average Response Time: ${Math.round(perf.requests.avgResponseTime)}ms`);
    appendText(fragment, 'h4', `Recent Slow Queries (${perf.slowQueries.length})`);
    appendJSON(fragment, perf.slowQueries.slice(-5));
    appendText(fragment, 'h4', `Recent Errors (${perf.recentErrors.length})`);
    appendJSON(fragment, perf.recentErrors.slice(-3));
    container.replaceChildren(fragment);
}

async function refreshDbStats() {
    const stats = await fetchJSON('/api/db-stats');
    replaceWithLines('db-stats', [
        `Shows: ${stats.shows || 0}`,
        `Comedians: ${stats.comedians || 0}`,
        `Venues: ${stats.venues || 0}`,
        `Analytics Records: ${stats.analytics || 0}`,
        `Database Size: ${formatBytes(stats.database?.size || 0)}`,
        `Page Count: ${stats.database?.pageCount || 0}`
    ]);
}

async function refreshCacheStats() {
    const stats = await fetchJSON('/api/cache-stats');
    replaceWithLines('cache-stats', [
        `Memory Cache Entries: ${stats.memory?.size || 0}`,
        `Expired Entries: ${stats.memory?.expired || 0}`,
        `Default TTL: ${Math.round((stats.defaultTTL || 0) / 1000)}s`
    ]);
}

async function clearCache() {
    const result = await fetchJSON('/api/clear-cache', {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrfToken }
    });
    document.getElementById('dashboard-message').textContent = `Cache cleared: ${JSON.stringify(result.cleared)}`;
    await refreshCacheStats();
}

async function refreshAll() {
    document.getElementById('dashboard-message').textContent = '';
    const results = await Promise.allSettled([
        refreshHealth(),
        refreshMetrics(),
        refreshPerformance(),
        refreshDbStats(),
        refreshCacheStats()
    ]);
    const failure = results.find(result => result.status === 'rejected');
    if (failure) reportError(failure.reason);
    document.getElementById('last-updated').textContent = new Date().toLocaleTimeString();
}

async function logout() {
    await fetchJSON('/admin/logout', {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrfToken }
    });
    window.location.replace('/admin/login');
}

function startAutoRefresh() {
    clearInterval(autoRefreshInterval);
    autoRefreshInterval = setInterval(refreshAll, 30000);
}

async function initialize() {
    try {
        const session = await fetchJSON('/admin/session');
        csrfToken = session.csrfToken;
        await refreshAll();
        startAutoRefresh();
    } catch (error) {
        reportError(error);
    }
}

document.getElementById('refresh-health').addEventListener('click', () => refreshHealth().catch(reportError));
document.getElementById('refresh-performance').addEventListener('click', () => refreshPerformance().catch(reportError));
document.getElementById('refresh-db').addEventListener('click', () => refreshDbStats().catch(reportError));
document.getElementById('refresh-cache').addEventListener('click', () => refreshCacheStats().catch(reportError));
document.getElementById('clear-cache').addEventListener('click', () => clearCache().catch(reportError));
document.getElementById('logout-button').addEventListener('click', () => logout().catch(reportError));

document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
        clearInterval(autoRefreshInterval);
        document.getElementById('auto-refresh-status').textContent = 'Paused';
    } else {
        document.getElementById('auto-refresh-status').textContent = 'Enabled';
        startAutoRefresh();
        refreshAll();
    }
});

initialize();
