export function getLineupUrl({ apiBase = '', hostname = '' } = {}) {
    if (apiBase) return `${apiBase}/api/lineup`;
    return hostname.endsWith('github.io') ? './lineup.json' : '/api/lineup';
}

export function fetchWithTimeout(url, options = {}, timeoutMs = 7000) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort('timeout'), timeoutMs);
    return fetch(url, { ...options, signal: controller.signal })
        .finally(() => clearTimeout(timeout));
}

export async function registerServiceWorker({
    navigatorObject = navigator,
    locationObject = location,
    windowObject = window,
    updateIntervalMs = 60 * 60 * 1000
} = {}) {
    if (!('serviceWorker' in navigatorObject) || locationObject.hostname.endsWith('github.io')) return null;

    try {
        const registration = await navigatorObject.serviceWorker.register('/sw.js');
        registration.update();
        const updateTimer = setInterval(() => registration.update(), updateIntervalMs);
        if (typeof updateTimer.unref === 'function') updateTimer.unref();

        if (registration.waiting) registration.waiting.postMessage({ action: 'skipWaiting' });

        registration.addEventListener('updatefound', () => {
            const newWorker = registration.installing;
            if (!newWorker) return;
            newWorker.addEventListener('statechange', () => {
                if (newWorker.state === 'installed' && navigatorObject.serviceWorker.controller) {
                    newWorker.postMessage({ action: 'skipWaiting' });
                }
            });
        });

        let reloaded = false;
        navigatorObject.serviceWorker.addEventListener('controllerchange', () => {
            if (reloaded) return;
            reloaded = true;
            windowObject.location.reload();
        });

        return registration;
    } catch (_) {
        return null;
    }
}
