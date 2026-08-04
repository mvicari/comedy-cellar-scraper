/**
 * Minimal Chrome DevTools Protocol client.
 *
 * Chrome's `--screenshot` flag can't emulate a mobile viewport or wait for the page to
 * settle, which is exactly what the PWA screenshots and the layout audit both need.
 * This wraps just enough of CDP to launch Chrome, emulate a device, evaluate JS, and
 * capture — without pulling in Puppeteer.
 *
 * Uses the WebSocket client built into Node 22+.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const CHROME_CANDIDATES = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium'
].filter(Boolean);

function findChrome() {
    const found = CHROME_CANDIDATES.find(p => {
        try {
            return fs.existsSync(p);
        } catch (_) {
            return false;
        }
    });
    if (!found) throw new Error('Chrome not found. Set CHROME_PATH and re-run.');
    return found;
}

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Launch headless Chrome with remote debugging enabled.
 * @param {number} port
 * @returns {Promise<Object>} handle with a close() helper
 */
async function launch(port = 9222) {
    const chrome = findChrome();
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ccs-cdp-'));

    const proc = spawn(chrome, [
        '--headless',
        '--disable-gpu',
        '--no-sandbox',
        '--hide-scrollbars',
        '--disable-background-timer-throttling',
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${profile}`,
        'about:blank'
    ], { stdio: 'ignore' });

    // Wait for the debugging endpoint to come up.
    for (let i = 0; i < 60; i++) {
        try {
            const res = await fetch(`http://127.0.0.1:${port}/json/version`);
            if (res.ok) break;
        } catch (_) { /* not ready yet */ }
        await sleep(250);
    }

    return {
        process: proc,
        profile,
        close: () => {
            try {
                proc.kill('SIGKILL');
            } catch (_) { /* already gone */ }
            // Chrome may still be flushing its profile as we tear down; a failed
            // cleanup of a temp dir must not fail the whole run.
            try {
                fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
            } catch (_) { /* temp dir, leave it to the OS */ }
        }
    };
}

/**
 * Open a new target and return a connected session.
 * @param {number} port
 * @returns {Promise<Object>} session with send/close helpers
 */
async function connect(port = 9222) {
    const res = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
    const target = await res.json();

    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
        ws.addEventListener('open', resolve, { once: true });
        ws.addEventListener('error', reject, { once: true });
    });

    let nextId = 1;
    const pending = new Map();

    ws.addEventListener('message', (event) => {
        const msg = JSON.parse(event.data);
        if (msg.id && pending.has(msg.id)) {
            const { resolve, reject } = pending.get(msg.id);
            pending.delete(msg.id);
            if (msg.error) reject(new Error(msg.error.message));
            else resolve(msg.result);
        }
    });

    const send = (method, params = {}) => new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
    });

    return {
        send,
        targetId: target.id,
        close: async () => {
            ws.close();
            await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`).catch(() => {});
        }
    };
}

/**
 * Navigate, emulate a viewport, and wait for the app to finish painting.
 * @param {Object} session
 * @param {string} url
 * @param {Object} viewport - {width, height, deviceScaleFactor, mobile}
 */
async function loadPage(session, url, viewport) {
    await session.send('Page.enable');
    await session.send('Runtime.enable');
    await session.send('Emulation.setDeviceMetricsOverride', {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: viewport.deviceScaleFactor || 1,
        mobile: !!viewport.mobile
    });
    if (viewport.mobile) {
        await session.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    }

    await session.send('Page.navigate', { url });

    // Poll until the lineup list has rendered (or give up).
    for (let i = 0; i < 60; i++) {
        await sleep(250);
        const count = await evaluate(session, 'document.querySelectorAll("#shows > li").length');
        if (count > 0) break;
    }
    await sleep(600); // let fonts/layout settle
}

/**
 * Evaluate an expression in the page and return its value.
 * @param {Object} session
 * @param {string} expression
 * @returns {Promise<*>}
 */
async function evaluate(session, expression) {
    const { result } = await session.send('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true
    });
    return result.value;
}

/**
 * Capture a PNG screenshot of the current viewport.
 * @param {Object} session
 * @param {string} outPath
 */
async function screenshot(session, outPath) {
    const { data } = await session.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
}

/**
 * Serve a directory over HTTP for the duration of a capture run.
 * @param {string} dir
 * @param {number} port
 * @returns {Promise<Object>} node http server
 */
function serveStatic(dir, port) {
    const http = require('http');
    const MIME = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'text/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.json': 'application/json; charset=utf-8',
        '.png': 'image/png',
        '.svg': 'image/svg+xml'
    };

    const server = http.createServer((req, res) => {
        const urlPath = decodeURIComponent(req.url.split('?')[0]);
        const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
        const filePath = path.join(dir, rel);

        if (!filePath.startsWith(dir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
            res.writeHead(404).end('not found');
            return;
        }

        res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
    });

    return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

module.exports = {
    findChrome, launch, connect, loadPage, evaluate, screenshot, serveStatic, sleep
};
