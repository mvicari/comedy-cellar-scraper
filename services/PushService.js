const webpush = require('web-push');
const fs = require('fs').promises;
const path = require('path');
const logger = require('../utils/logger').child('PushService');

const STORE_FILE = path.join(process.cwd(), 'data', 'push-subscriptions.json');

/**
 * Push Service
 * Web Push notifications when a subscriber's favorite comedian is added to an
 * upcoming lineup. Disabled unless VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY are set.
 * Subscriptions persist to data/push-subscriptions.json (same JSON-file
 * persistence pattern as the lineup state).
 */
class PushService {
    constructor() {
        this.publicKey = process.env.VAPID_PUBLIC_KEY || '';
        const privateKey = process.env.VAPID_PRIVATE_KEY || '';
        this.enabled = !!(this.publicKey && privateKey);

        // endpoint -> { subscription, favorites: [lowercased names], createdAt }
        this.subscriptions = new Map();
        // "endpoint|comedian|date" keys already notified, to avoid repeats
        this.notified = new Set();

        if (this.enabled) {
            webpush.setVapidDetails(
                process.env.VAPID_SUBJECT || 'mailto:admin@ccscraper.littlebrain.one',
                this.publicKey,
                privateKey
            );
            this.loadFromFile().catch(err => logger.warn('Failed to load push store:', err.message));
        } else {
            logger.info('Web Push disabled (VAPID keys not configured)');
        }
    }

    async loadFromFile() {
        try {
            const raw = await fs.readFile(STORE_FILE, 'utf8');
            const parsed = JSON.parse(raw);
            this.subscriptions = new Map(parsed.subscriptions || []);
            this.notified = new Set(parsed.notified || []);
            logger.info(`Loaded ${this.subscriptions.size} push subscriptions`);
        } catch (error) {
            if (error.code !== 'ENOENT') {
                logger.error('Error loading push store:', error.message);
            }
        }
    }

    async saveToFile() {
        try {
            await fs.mkdir(path.dirname(STORE_FILE), { recursive: true });
            await fs.writeFile(STORE_FILE, JSON.stringify({
                subscriptions: Array.from(this.subscriptions.entries()),
                notified: Array.from(this.notified)
            }, null, 2));
        } catch (error) {
            logger.error('Error saving push store:', error.message);
        }
    }

    /**
     * Add or update a subscription with its favorites list
     */
    async subscribe(subscription, favorites) {
        if (!subscription || !subscription.endpoint) {
            throw new Error('Invalid subscription');
        }
        const favs = (Array.isArray(favorites) ? favorites : [])
            .filter(f => typeof f === 'string')
            .map(f => f.toLowerCase().trim())
            .filter(Boolean)
            .slice(0, 200);
        this.subscriptions.set(subscription.endpoint, {
            subscription,
            favorites: favs,
            createdAt: this.subscriptions.get(subscription.endpoint)?.createdAt || new Date().toISOString()
        });
        await this.saveToFile();
        return { count: this.subscriptions.size };
    }

    async unsubscribe(endpoint) {
        const existed = this.subscriptions.delete(endpoint);
        if (existed) await this.saveToFile();
        return existed;
    }

    /**
     * Diff two lineup snapshots: which comedians were newly added to which
     * upcoming shows? Returns [{ name, date, time, venue }]
     * @param {Array} prevShows
     * @param {Array} nextShows
     */
    computeNewlyListed(prevShows, nextShows) {
        const showKey = (s) => `${s.displayDate || s.date}|${s.time}|${s.venue || s.location || ''}`;
        const namesOf = (s) => new Set((s.comedians || [])
            .map(c => (typeof c === 'string' ? c : (c && c.name) || '').toLowerCase().trim())
            .filter(Boolean));

        const prevMap = new Map();
        for (const s of (prevShows || [])) prevMap.set(showKey(s), namesOf(s));

        const today = new Date();
        const todayYMD = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

        const added = [];
        for (const s of (nextShows || [])) {
            const ds = s.displayDate || s.date || '';
            if (!ds || ds < todayYMD) continue;
            const prevNames = prevMap.get(showKey(s)) || new Set();
            for (const c of (s.comedians || [])) {
                const raw = typeof c === 'string' ? c : (c && c.name) || '';
                const name = raw.toLowerCase().trim();
                if (name && !prevNames.has(name)) {
                    added.push({ name, displayName: raw, date: ds, time: s.time || '', venue: s.location || s.venue || '' });
                }
            }
        }
        return added;
    }

    /**
     * Called after each successful refresh with the previous and new show lists.
     * Sends at most one notification per subscriber per refresh.
     */
    async notifyLineupChanges(prevShows, nextShows) {
        if (!this.enabled || !this.subscriptions.size) return;
        // First refresh after a restart has no meaningful baseline
        if (!prevShows || !prevShows.length) return;

        const added = this.computeNewlyListed(prevShows, nextShows);
        if (!added.length) return;

        let sent = 0;
        const dead = [];
        for (const [endpoint, entry] of this.subscriptions) {
            const favSet = new Set(entry.favorites || []);
            const hits = added.filter(a =>
                favSet.has(a.name) && !this.notified.has(`${endpoint}|${a.name}|${a.date}`)
            );
            if (!hits.length) continue;

            const first = hits[0];
            const title = hits.length === 1
                ? `${first.displayName} was added to a lineup`
                : `${hits.length} of your favorites were added to lineups`;
            const body = hits.length === 1
                ? `${first.date} · ${first.time} · ${first.venue}`
                : hits.slice(0, 3).map(h => `${h.displayName} (${h.date})`).join(', ') + (hits.length > 3 ? '…' : '');

            try {
                await webpush.sendNotification(entry.subscription, JSON.stringify({
                    title,
                    body,
                    url: `/?q=${encodeURIComponent(first.displayName)}`
                }));
                hits.forEach(h => this.notified.add(`${endpoint}|${h.name}|${h.date}`));
                sent++;
            } catch (error) {
                if (error.statusCode === 404 || error.statusCode === 410) {
                    dead.push(endpoint); // subscription expired or revoked
                } else {
                    logger.warn(`Push send failed (${error.statusCode || error.message})`);
                }
            }
        }

        dead.forEach(e => this.subscriptions.delete(e));

        // Prune notified keys for past dates so the set doesn't grow forever
        const today = new Date();
        const todayYMD = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
        for (const key of this.notified) {
            const date = key.split('|').pop();
            if (date && date < todayYMD) this.notified.delete(key);
        }

        if (sent || dead.length) {
            logger.info(`Push: ${sent} notifications sent, ${dead.length} dead subscriptions removed`);
            await this.saveToFile();
        }
    }

    getStats() {
        return { enabled: this.enabled, subscriptions: this.subscriptions.size };
    }
}

module.exports = PushService;
