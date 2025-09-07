/**
 * Enhanced Comedy Cellar App with all new features
 */
class EnhancedComedyCellarApp {
    constructor() {
        this.shows = [];
        this.locations = {};
        this.currentFilters = {
            search: '',
            date: '',
            location: '',
            time: '',
            priceRange: '',
            availability: '',
            dataSource: ''
        };
        
        // Initialize utilities with fallbacks
        try {
            this.cache = new LineupCache();
            this.apiClient = new APIClient();
            this.search = new ShowSearch();
            this.analytics = new Analytics();
            // Use environment-appropriate WebSocket URL (same port as main server)
            const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
            const wsHost = window.location.host; // Use same host and port as main server
            this.wsClient = new WebSocketClient(`${wsProtocol}//${wsHost}`);
        } catch (error) {
            console.warn('Some enhanced features not available:', error);
            // Fallback to basic fetch for API calls
            this.apiClient = {
                get: async (url) => {
                    const response = await fetch(url);
                    if (!response.ok) throw new Error(`HTTP ${response.status}`);
                    return response.json();
                }
            };
            this.search = {
                init: () => {},
                advancedSearch: (query, filters) => this.shows.filter(show => 
                    show.searchableText.includes(query.toLowerCase())
                )
            };
        }
        this.virtualScroller = null;
        this.bioModal = null;
        this.bioModalCloseBtn = null;
        this.bioModalPrevFocus = null;
        
        this.init();
    }

    applyQuickFilter(filterKey) {
        try {
            const locationFilter = document.getElementById('locationFilter');
            const dateFilter = document.getElementById('dateFilter');
            const timeFilter = document.getElementById('timeFilter');
            const searchFilter = document.getElementById('searchFilter');

            const setDateToToday = () => {
                const today = new Date();
                const iso = today.toISOString().split('T')[0];
                if (dateFilter) dateFilter.value = iso;
                this.currentFilters.date = iso;
            };

            // reset base filters
            this.currentFilters.search = '';
            this.currentFilters.location = '';
            this.currentFilters.time = '';
            if (searchFilter) searchFilter.value = '';
            if (locationFilter) locationFilter.value = '';
            if (timeFilter) timeFilter.value = '';

            switch (filterKey) {
                case 'today':
                    setDateToToday();
                    break;
                case 'tonight':
                    setDateToToday();
                    if (timeFilter) timeFilter.value = 'evening';
                    this.currentFilters.time = 'evening';
                    break;
                case 'weekend':
                    // simple weekend filter: search includes Saturday/Sunday labels
                    this.currentFilters.search = '';
                    if (searchFilter) searchFilter.value = '';
                    break;
                case 'special':
                    this.currentFilters.search = 'special';
                    if (searchFilter) searchFilter.value = 'special';
                    break;
                default:
                    break;
            }

            this.applyFilters();
        } catch (error) {
            console.warn('Quick filter failed:', error);
        }
    }
    async init() {
        try {
            // Initialize cache and analytics with fallbacks
            try {
                await this.cache.init();
                await this.analytics.init(this.cache);
            } catch (error) {
                console.warn('Enhanced features not available, using fallbacks:', error);
                this.cache = null;
                this.analytics = null;
            }
            
            // Set up event listeners
            this.setupEventListeners();
            
            // Set up WebSocket listeners with fallback
            try {
                this.setupWebSocketListeners();
            } catch (error) {
                console.warn('WebSocket not available:', error);
                this.wsClient = null;
            }
            
            // Load locations
            await this.loadLocations();
            
            // Clear filters initially - show all upcoming dates
            this.clearFilters();
            
            // Try to load from cache first (if available)
            if (this.cache) {
                try {
                    const cachedData = await this.cache.loadLineup();
                    if (cachedData) {
                        try {
                        this.shows = cachedData.shows.map(show => new Show(show));
                    } catch (error) {
                        console.warn('Show class not available for cached data:', error);
                        this.shows = cachedData.shows;
                    }
                    this.search.init(this.shows);
                    
                    // Update auto-complete with cached shows data
                    if (this.autoComplete) {
                        this.autoComplete.updateShows(this.shows);
                    }
                    
                    this.updateStats(cachedData);
                    this.filterAndDisplayShows();
                    }
                } catch (error) {
                    console.warn('Cache load failed:', error);
                }
            }
            
            // Load fresh data
            await this.loadLineupData();
            
            // Set up virtual scrolling
            this.setupVirtualScrolling();
            
            // Track page load (if analytics available)
            if (this.analytics) {
                this.analytics.track('app_initialized', {
                    cachedData: !!this.cache,
                    showsCount: this.shows.length
                });
            }
            
        } catch (error) {
            console.error('Error initializing app:', error);
            if (this.analytics) {
                this.analytics.trackError(error, { context: 'app_init' });
            }
        }
    }

    setupEventListeners() {
        try {
            // Masthead scroll effect
            this.setupMastheadScrollEffect();
            
            // Mobile menu toggle
            this.setupMobileMenu();
            
            // Header quick action buttons
            this.setupHeaderQuickActions();
            
            // Header search functionality
            this.setupHeaderSearch();
            
            // Live stats updates
            this.setupLiveStats();
            
            // Rotating taglines
            this.setupRotatingTaglines();
            
            // Quick filters chips
            const quickFilters = document.getElementById('quickFilters');
            if (quickFilters) {
                quickFilters.addEventListener('click', (e) => {
                    const target = e.target;
                    if (!(target instanceof HTMLElement)) return;
                    if (!target.matches('.chip')) return;
                    quickFilters.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
                    target.classList.add('active');
                    const val = target.getAttribute('data-qf');
                    this.applyQuickFilter(val);
                });
            }
            // Desktop filters collapse toggle
            const collapseFiltersBtn = document.getElementById('collapseFiltersBtn');
            const filtersContent = document.getElementById('filtersContent');
            if (collapseFiltersBtn && filtersContent) {
                collapseFiltersBtn.addEventListener('click', () => {
                    const isExpanded = collapseFiltersBtn.getAttribute('aria-expanded') === 'true';
                    collapseFiltersBtn.setAttribute('aria-expanded', !isExpanded);
                    filtersContent.classList.toggle('collapsed');

                    // Update filters toggle button state if it exists
                    const filtersToggle = document.getElementById('filtersToggle');
                    if (filtersToggle) {
                        filtersToggle.setAttribute('aria-expanded', !isExpanded);
                    }
                });
            }

            // Stats collapse toggle
            const collapseStatsBtn = document.getElementById('collapseStatsBtn');
            const statsContent = document.getElementById('statsContent');
            if (collapseStatsBtn && statsContent) {
                // Default collapse on small screens for a cleaner first view
                if (window.matchMedia && window.matchMedia('(max-width: 640px)').matches) {
                    collapseStatsBtn.setAttribute('aria-expanded', 'false');
                    statsContent.classList.add('collapsed');
                }
                collapseStatsBtn.addEventListener('click', () => {
                    const isExpanded = collapseStatsBtn.getAttribute('aria-expanded') === 'true';
                    collapseStatsBtn.setAttribute('aria-expanded', !isExpanded);
                    statsContent.classList.toggle('collapsed');
                });
            }

            // Mobile filters toggle
            const filtersToggle = document.getElementById('filtersToggle');
            const filtersPanel = document.getElementById('filtersPanel');
            const filtersOverlay = document.getElementById('filtersOverlay');
            if (filtersToggle && filtersPanel) {
                const closePanel = () => {
                    filtersToggle.setAttribute('aria-expanded', 'false');
                    filtersPanel.classList.remove('open');
                    if (filtersOverlay) filtersOverlay.classList.remove('open');
                    if (filtersOverlay) filtersOverlay.hidden = true;
                    // Wait for animation before hiding for accessibility
                    setTimeout(() => { filtersPanel.hidden = true; }, 300);
                };
                const openPanel = () => {
                    filtersToggle.setAttribute('aria-expanded', 'true');
                    filtersPanel.hidden = false;
                    requestAnimationFrame(() => {
                        filtersPanel.classList.add('open');
                        if (filtersOverlay) {
                            filtersOverlay.hidden = false;
                            filtersOverlay.classList.add('open');
                        }
                    });
                };
                const togglePanel = () => {
                    const expanded = filtersToggle.getAttribute('aria-expanded') === 'true';
                    if (expanded) {
                        closePanel();
                    } else {
                        openPanel();
                        // copy current values into panel controls
                        const sf = document.getElementById('searchFilterPanel');
                        const lf = document.getElementById('locationFilterPanel');
                        const df = document.getElementById('dateFilterPanel');
                        const tf = document.getElementById('timeFilterPanel');
                        if (sf) sf.value = this.currentFilters.search;
                        if (lf) lf.value = this.currentFilters.location;
                        if (df) df.value = this.currentFilters.date;
                        if (tf) tf.value = this.currentFilters.time;
                    }
                };
                filtersToggle.addEventListener('click', togglePanel);

                // Close panel on outside click (mobile-friendly)
                document.addEventListener('click', (e) => {
                    if (!filtersPanel.hidden && filtersOverlay && filtersOverlay.contains(e.target)) {
                        closePanel();
                    }
                });

                // Expose helper for inner handlers
                this._closeFiltersPanel = closePanel;
            }

            // Search filter with auto-complete
            const searchFilter = document.getElementById('searchFilter');
            if (searchFilter) {
                // Initialize auto-complete
                this.autoComplete = new AutoComplete(searchFilter, (suggestion) => {
                    // Handle suggestion selection
                    this.currentFilters.search = suggestion.text.toLowerCase();
                    if (this.analytics) {
                        this.analytics.trackSearch(suggestion.text, this.shows.length);
                    }
                    this.filterAndDisplayShows();
                }, {
                    minLength: 2,
                    maxSuggestions: 8,
                    debounceDelay: 150
                });

                // Update auto-complete with shows data when available
                if (this.shows && this.shows.length > 0) {
                    this.autoComplete.updateShows(this.shows);
                }

                searchFilter.addEventListener('input', (e) => {
                    this.currentFilters.search = e.target.value.toLowerCase();
                    if (this.analytics) {
                        this.analytics.trackSearch(e.target.value, this.shows.length);
                    }
                    this.filterAndDisplayShows();
                });
                
                // Handle Enter key for search
                searchFilter.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        this.currentFilters.search = e.target.value.toLowerCase();
                        if (this.analytics) {
                            this.analytics.trackSearch(e.target.value, this.shows.length);
                        }
                        this.filterAndDisplayShows();
                    }
                });
            }

            // Panel controls wire-up
            const searchFilterPanel = document.getElementById('searchFilterPanel');
            if (searchFilterPanel) {
                searchFilterPanel.addEventListener('input', (e) => {
                    this.currentFilters.search = e.target.value.toLowerCase();
                    this.filterAndDisplayShows();
                });
                searchFilterPanel.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        this.currentFilters.search = e.target.value.toLowerCase();
                        this.filterAndDisplayShows();
                        if (this._closeFiltersPanel) this._closeFiltersPanel();
                    }
                });
            }

            const locationFilterPanel = document.getElementById('locationFilterPanel');
            if (locationFilterPanel) {
                locationFilterPanel.addEventListener('change', (e) => {
                    this.currentFilters.location = e.target.value;
                    this.filterAndDisplayShows();
                    if (this._closeFiltersPanel) this._closeFiltersPanel();
                });
            }

            const dateFilterPanel = document.getElementById('dateFilterPanel');
            if (dateFilterPanel) {
                dateFilterPanel.addEventListener('change', (e) => {
                    this.currentFilters.date = e.target.value;
                    this.filterAndDisplayShows();
                    if (this._closeFiltersPanel) this._closeFiltersPanel();
                });
            }

            const timeFilterPanel = document.getElementById('timeFilterPanel');
            if (timeFilterPanel) {
                timeFilterPanel.addEventListener('change', (e) => {
                    this.currentFilters.time = e.target.value;
                    this.filterAndDisplayShows();
                    if (this._closeFiltersPanel) this._closeFiltersPanel();
                });
            }

            const refreshBtnPanel = document.getElementById('refreshBtnPanel');
            if (refreshBtnPanel) {
                refreshBtnPanel.addEventListener('click', async () => {
                    await this.loadLineupData();
                    if (this._closeFiltersPanel) this._closeFiltersPanel();
                });
            }

            // Location filter
            const locationFilter = document.getElementById('locationFilter');
            if (locationFilter) {
                locationFilter.addEventListener('change', (e) => {
                    this.currentFilters.location = e.target.value;
                    if (this.analytics) {
                        this.analytics.trackFilter('location', e.target.value);
                    }
                    this.filterAndDisplayShows();
                });
            }

            // Date filter
            const dateFilter = document.getElementById('dateFilter');
            if (dateFilter) {
                dateFilter.addEventListener('change', (e) => {
                    this.currentFilters.date = e.target.value;
                    if (this.analytics) {
                        this.analytics.trackFilter('date', e.target.value);
                    }
                    this.filterAndDisplayShows();
                });
            }

            // Time filter
            const timeFilter = document.getElementById('timeFilter');
            if (timeFilter) {
                timeFilter.addEventListener('change', (e) => {
                    this.currentFilters.time = e.target.value;
                    if (this.analytics) {
                        this.analytics.trackFilter('time', e.target.value);
                    }
                    this.filterAndDisplayShows();
                });
            }

            // Refresh button
            const refreshBtn = document.getElementById('refreshBtn');
            if (refreshBtn) {
                refreshBtn.addEventListener('click', async () => {
                    try {
                        if (this.analytics) {
                            this.analytics.track('manual_refresh');
                        }
                        await this.loadLineupData();
                    } catch (error) {
                        console.error('Error during manual refresh:', error);
                        if (this.analytics) {
                            this.analytics.trackError(error, { context: 'manual_refresh' });
                        }
                    }
                });
            }
            
            // Force refresh button (clears cache and reloads page)
            const forceRefreshBtn = document.getElementById('forceRefreshBtn');
            if (forceRefreshBtn) {
                forceRefreshBtn.addEventListener('click', async () => {
                    try {
                        if (this.analytics) {
                            this.analytics.track('force_refresh');
                        }
                        
                        // First try to clear service worker caches if available
                        if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
                            try {
                                // Request cache clearing from service worker
                                navigator.serviceWorker.controller.postMessage({
                                    action: 'clearCache'
                                });
                                console.log('Requested service worker cache clearing');
                                
                                // Listen for the response (timeout after 2 seconds)
                                const cacheCleared = await new Promise((resolve) => {
                                    const timeout = setTimeout(() => resolve(false), 2000);
                                    
                                    const messageHandler = (event) => {
                                        if (event.data && event.data.action === 'cacheCleared') {
                                            clearTimeout(timeout);
                                            navigator.serviceWorker.removeEventListener('message', messageHandler);
                                            resolve(true);
                                        }
                                    };
                                    
                                    navigator.serviceWorker.addEventListener('message', messageHandler);
                                });
                                
                                console.log('Cache cleared:', cacheCleared);
                            } catch (swError) {
                                console.error('Error communicating with service worker:', swError);
                            }
                        }
                        
                        // Also clear IndexedDB cache
                        if (this.cache) {
                            await this.cache.clearAll();
                            console.log('IndexedDB cache cleared');
                        }
                        
                        // Clear localStorage items related to app
                        localStorage.removeItem('comedy_cellar_last_filters');
                        localStorage.removeItem('comedy_cellar_settings');
                        
                        // Finally reload the page with cache busting param
                        window.location.href = window.location.pathname + '?cache_bust=' + Date.now();
                    } catch (error) {
                        console.error('Error during force refresh:', error);
                        if (this.analytics) {
                            this.analytics.trackError(error, { context: 'force_refresh' });
                        }
                        // Still try to reload the page
                        window.location.reload(true);
                    }
                });
            }

            // Keyboard shortcuts
            document.addEventListener('keydown', (e) => {
                if (e.ctrlKey || e.metaKey) {
                    switch (e.key) {
                        case 'r':
                            e.preventDefault();
                            this.loadLineupData();
                            break;
                        case 'f':
                            e.preventDefault();
                            const searchInput = document.getElementById('searchFilter');
                            if (searchInput) searchInput.focus();
                            break;
                    }
                }
            });
        } catch (error) {
            console.warn('Event listener setup failed:', error);
        }
    }

    setupWebSocketListeners() {
        try {
            if (!this.wsClient) return;
            
            this.wsClient.on('connected', () => {
                console.log('Connected to real-time updates');
                if (this.analytics) {
                    this.analytics.track('websocket_connected');
                }
            });

            this.wsClient.on('disconnected', () => {
                console.log('Disconnected from real-time updates');
                if (this.analytics) {
                    this.analytics.track('websocket_disconnected');
                }
            });

            this.wsClient.on('lineupUpdate', (data) => {
                console.log('Received lineup update via WebSocket');
                try {
                    this.shows = data.shows.map(show => new Show(show));
                } catch (error) {
                    console.warn('Show class not available for WebSocket data:', error);
                    this.shows = data.shows;
                }
                this.search.init(this.shows);
                
                // Update auto-complete with new shows data
                if (this.autoComplete) {
                    this.autoComplete.updateShows(this.shows);
                }
                
                this.updateStats(data);
                this.filterAndDisplayShows();
                if (this.analytics) {
                    this.analytics.track('realtime_update_received');
                }
            });

            this.wsClient.on('newShow', (show) => {
                console.log('New show added:', show);
                try {
                    this.shows.push(new Show(show));
                } catch (error) {
                    console.warn('Show class not available for new show:', error);
                    this.shows.push(show);
                }
                this.search.init(this.shows);
                this.filterAndDisplayShows();
                if (this.analytics) {
                    this.analytics.track('new_show_notification', { showId: show.id });
                }
            });

            this.wsClient.on('showCancelled', (show) => {
                console.log('Show cancelled:', show);
                this.shows = this.shows.filter(s => s.id !== show.id);
                this.search.init(this.shows);
                
                // Update auto-complete with updated shows data
                if (this.autoComplete) {
                    this.autoComplete.updateShows(this.shows);
                }
                
                this.filterAndDisplayShows();
                if (this.analytics) {
                    this.analytics.track('show_cancelled_notification', { showId: show.id });
                }
            });
        } catch (error) {
            console.warn('WebSocket listener setup failed:', error);
        }
    }

    setupVirtualScrolling() {
        try {
            const container = document.getElementById('lineupContainer');
            if (container && this.shows.length > 50) {
                try {
                    const vw = Math.max(document.documentElement.clientWidth || 0, window.innerWidth || 0);
                    const dynamicHeight = vw <= 480 ? 240 : vw <= 768 ? 260 : 220;
                    this.virtualScroller = new VirtualScroller(container, {
                        itemHeight: dynamicHeight,
                        buffer: 5
                    });
                    
                    // Override createItemElement to render show cards
                    this.virtualScroller.createItemElement = (show, index) => {
                        return this.createShowCard(show);
                    };
                } catch (error) {
                    console.warn('Virtual scrolling not available:', error);
                    this.virtualScroller = null;
                }
            }
        } catch (error) {
            console.warn('Virtual scrolling setup failed:', error);
        }
    }

    clearFilters() {
        try {
            const searchFilter = document.getElementById('searchFilter');
            if (searchFilter) searchFilter.value = '';

            const dateFilter = document.getElementById('dateFilter');
            if (dateFilter) dateFilter.value = '';

            const timeFilter = document.getElementById('timeFilter');
            if (timeFilter) timeFilter.value = '';

            this.currentFilters.search = '';
            this.currentFilters.date = '';
            this.currentFilters.time = '';
        } catch (error) {
            console.warn('Filter clearing failed:', error);
        }
    }

    async loadLocations() {
        try {
            const response = await this.apiClient.get('/api/locations');
            this.locations = response;

            const locationSelect = document.getElementById('locationFilter');
            if (locationSelect) {
                locationSelect.innerHTML = '<option value="">All Venues</option>';

                Object.entries(this.locations).forEach(([key, name]) => {
                    const option = document.createElement('option');
                    option.value = key;
                    option.textContent = name;
                    locationSelect.appendChild(option);
                });
            }
        } catch (error) {
            console.error('Error loading locations:', error);
            if (this.analytics) {
                this.analytics.trackError(error, { context: 'load_locations' });
            }
        }
    }

    populateDateFilter(shows) {
        try {
            const dateSelect = document.getElementById('dateFilter');
            if (!dateSelect) return;

            const uniqueDates = new Set();
            shows.forEach(show => {
                const date = show.displayDate || show.date;
                if (date) uniqueDates.add(date);
            });

            const sortedDates = Array.from(uniqueDates).sort();
            dateSelect.innerHTML = '<option value="">All Dates</option>';
            
            sortedDates.forEach(date => {
                const option = document.createElement('option');
                option.value = date;
                try {
                    option.textContent = this.formatDateForDisplay(date);
                } catch (error) {
                    option.textContent = date;
                }
                dateSelect.appendChild(option);
            });
        } catch (error) {
            console.warn('Date filter population failed:', error);
        }
    }

    formatDateForDisplay(dateString) {
        try {
            const date = new Date(dateString + 'T00:00:00');
            return date.toLocaleDateString('en-US', {
                weekday: 'short',
                month: 'short',
                day: 'numeric'
            });
        } catch (error) {
            console.warn('Date formatting failed:', error);
            return dateString;
        }
    }

    async loadLineupData() {
        try {
            this.showLoading(true);
            this.hideError();

            const params = new URLSearchParams();
            if (this.currentFilters.date) params.append('date', this.currentFilters.date);
            if (this.currentFilters.location) params.append('location', this.currentFilters.location);

            const data = await this.apiClient.get(`/api/lineup?${params}`);
            
            if (data && data.error) {
                this.showError(data.error);
                this.shows = [];
            } else if (data && data.shows) {
                // Use Show class if available, otherwise use raw data
                try {
                    this.shows = data.shows.map(show => new Show(show));
                } catch (error) {
                    console.warn('Show class not available, using raw data:', error);
                    this.shows = data.shows;
                }
                
                // Load API stats after successful data load
                await this.loadAPIStats();
                this.search.init(this.shows);
                
                // Update auto-complete with new shows data
                if (this.autoComplete) {
                    this.autoComplete.updateShows(this.shows);
                }
                this.updateStats(data);
                this.populateDateFilter(this.shows);
                
                // Cache the data (if available)
                if (this.cache) {
                    try {
                        await this.cache.saveLineup(data);
                    } catch (cacheError) {
                        console.warn('Failed to cache data:', cacheError);
                    }
                }
                
                if (this.analytics) {
                    this.analytics.track('data_loaded', {
                        showsCount: this.shows.length,
                        fromCache: false
                    });
                }
            } else {
                throw new Error('Invalid data received from server');
            }
            
            this.filterAndDisplayShows();
        } catch (error) {
            console.error('Error loading lineup data:', error);
            if (this.analytics) {
                this.analytics.trackError(error, { context: 'load_lineup_data' });
            }
            this.showError(error.message || 'Failed to load lineup data');
        } finally {
            this.showLoading(false);
        }
    }

    async loadAPIStats() {
        try {
            const stats = await this.apiClient.get('/api/stats');
            if (stats && stats.apiStats) {
                this.updateAPIStatsDisplay(stats);
            }
        } catch (error) {
            console.warn('Failed to load API stats:', error);
        }
    }

    updateAPIStatsDisplay(stats) {
        // API stats are no longer needed since all shows are API-sourced
        const apiStatsItem = document.getElementById('apiStatsItem');
        if (apiStatsItem) {
            apiStatsItem.style.display = 'none';
        }
    }

    updateStats(data) {
        try {
            const totalShowsEl = document.getElementById('totalShows');
            if (totalShowsEl) {
                totalShowsEl.textContent = data.totalShows || 0;
            }

            const activeLocationsEl = document.getElementById('activeLocations');
            if (activeLocationsEl) {
                const uniqueLocations = new Set(this.shows.map(show => show.venue || show.location));
                activeLocationsEl.textContent = uniqueLocations.size;
            }

            const totalComediansEl = document.getElementById('totalComedians');
            if (totalComediansEl) {
                const allComedians = new Set();
                this.shows.forEach(show => {
                    if (show.comedians) {
                        show.comedians.forEach(comedian => {
                            const name = typeof comedian === 'string' ? comedian : comedian.name;
                            if (name) allComedians.add(name);
                        });
                    }
                });
                totalComediansEl.textContent = allComedians.size;
            }

            if (data.lastUpdated) {
                const lastUpdated = new Date(data.lastUpdated);
                const footerLastUpdatedEl = document.getElementById('footerLastUpdated');
                if (footerLastUpdatedEl) {
                    footerLastUpdatedEl.textContent = this.formatTime(lastUpdated);
                }
            }
        } catch (error) {
            console.warn('Stats update failed:', error);
        }
    }

    filterAndDisplayShows() {
        try {
            let filteredShows = [...this.shows];

            // Apply search filter using fuzzy search (if available)
            if (this.currentFilters.search) {
                try {
                    filteredShows = this.search.advancedSearch(this.currentFilters.search, {
                        date: this.currentFilters.date,
                        venue: this.currentFilters.location,
                        timePeriod: this.currentFilters.time
                    });
                } catch (error) {
                    console.warn('Advanced search failed, using basic search:', error);
                    // Fallback to basic search
                    filteredShows = filteredShows.filter(show => {
                        const searchText = [
                            show.location || '',
                            show.venue || '',
                            ...(show.comedians || []).map(c => typeof c === 'string' ? c : c.name)
                        ].join(' ').toLowerCase();
                        return searchText.includes(this.currentFilters.search);
                    });
                }
            } else {
                // Apply other filters manually if no search
                if (this.currentFilters.date) {
                    filteredShows = filteredShows.filter(show => 
                        show.displayDate === this.currentFilters.date
                    );
                }

                if (this.currentFilters.location) {
                    filteredShows = filteredShows.filter(show => 
                        show.venue === this.currentFilters.location ||
                        show.location.toLowerCase().includes(this.currentFilters.location.toLowerCase())
                    );
                }

                if (this.currentFilters.time) {
                    filteredShows = filteredShows.filter(show => {
                        try {
                            const timePeriod = show.timePeriod;
                            return timePeriod === this.currentFilters.time;
                        } catch (error) {
                            // Fallback for time filtering
                            const hour = this.getShowHour(show.time);
                            switch (this.currentFilters.time) {
                                case 'morning': return hour >= 6 && hour < 12;
                                case 'afternoon': return hour >= 12 && hour < 17;
                                case 'evening': return hour >= 17 && hour < 24;
                                case 'late': return hour >= 0 && hour < 6; // 12 AM to 6 AM
                                default: return true;
                            }
                        }
                    });
                }
            }

            this.displayShows(filteredShows);
        } catch (error) {
            console.error('Filter and display failed:', error);
            this.displayShows(this.shows);
        }
    }

    getShowHour(timeString) {
        try {
            const match = timeString.match(/(\d{1,2})/);
            if (!match) return 0;

            let hour = parseInt(match[1]);
            if (timeString.toLowerCase().includes('pm') && hour < 12) {
                hour += 12;
            } else if (timeString.toLowerCase().includes('am') && hour === 12) {
                hour = 0;
            }

            return hour;
        } catch (error) {
            console.warn('Time parsing failed:', error);
            return 0;
        }
    }

    getShowSortTime(timeString) {
        try {
            const match = timeString.match(/(\d{1,2}):?(\d{0,2})\s*(am|pm)/i);
            if (!match) return '00:00';

            let hours = parseInt(match[1]);
            const minutes = match[2] || '00';
            const ampm = match[3].toLowerCase();

            if (ampm === 'pm' && hours < 12) {
                hours += 12;
            } else if (ampm === 'am' && hours === 12) {
                hours = 0;
            }

            // For after-midnight shows (00:00 - 05:59), add 24 hours for sorting
            // This makes them appear at the end of the day
            if (hours >= 0 && hours < 6 && ampm === 'am') {
                hours += 24;
            }

            return `${hours.toString().padStart(2, '0')}:${minutes.padStart(2, '0')}`;
        } catch (error) {
            console.warn('Sort time parsing failed:', error);
            return '00:00';
        }
    }

    displayShows(shows) {
        try {
            const container = document.getElementById('lineupContainer');
            if (!container) return;

            if (shows.length === 0) {
                container.innerHTML = `
                    <div class="no-shows">
                        <h3>No shows found</h3>
                        <p>Try adjusting your filters or check back later for new shows.</p>
                    </div>
                `;
                return;
            }

            // Use virtual scrolling for large datasets (if available)
            if (this.virtualScroller && shows.length > 50) {
                try {
                    this.virtualScroller.setItems(shows);
                    return;
                } catch (error) {
                    console.warn('Virtual scrolling failed, falling back to regular rendering:', error);
                    this.virtualScroller = null;
                }
            }

            // Group shows by date for better organization
            const showsByDate = {};
            shows.forEach(show => {
                const date = show.displayDate || show.date;
                if (!showsByDate[date]) {
                    showsByDate[date] = [];
                }
                showsByDate[date].push(show);
            });

            container.innerHTML = Object.entries(showsByDate)
                .sort(([dateA], [dateB]) => new Date(dateA) - new Date(dateB))
                .map(([date, dateShows]) => this.renderDateGroup(date, dateShows))
                .join('');

            // Set up comedian tooltips after rendering
            this.setupComedianTooltips();
            // Set up tap-to-open bios for mobile and keyboard users
            this.setupBioTapHandlers();
        } catch (error) {
            console.error('Display shows failed:', error);
            const container = document.getElementById('lineupContainer');
            if (container) {
                container.innerHTML = `
                    <div class="error-message">
                        <h3>Error displaying shows</h3>
                        <p>Please refresh the page to try again.</p>
                    </div>
                `;
            }
        }
    }

    setupComedianTooltips() {
        try {
            // Remove any existing tooltips first
            document.querySelectorAll('.comedian-tooltip').forEach(tooltip => {
                tooltip.remove();
            });

            const comedians = document.querySelectorAll('.comedian, .special-show');
            comedians.forEach(comedian => {
                const bio = comedian.getAttribute('data-bio');
                if (bio && bio !== 'No bio available') {
                    comedian.style.cursor = 'pointer';
                    comedian.setAttribute('aria-label', bio);
                    comedian.setAttribute('role', 'button');
                    comedian.setAttribute('tabindex', '0');

                    // Create tooltip element
                    const tooltip = document.createElement('div');
                    tooltip.className = 'comedian-tooltip';
                    tooltip.textContent = bio;
                    tooltip.setAttribute('role', 'tooltip');
                    tooltip.setAttribute('aria-hidden', 'true');
                    document.body.appendChild(tooltip);

                    // Position tooltip on hover/focus
                    const showTooltip = (e) => {
                        try {
                            const rect = comedian.getBoundingClientRect();
                            const tooltipRect = tooltip.getBoundingClientRect();
                            const viewportWidth = window.innerWidth;
                            const viewportHeight = window.innerHeight;

                            let left = rect.left + (rect.width / 2);
                            let top = rect.top - 10;

                            // Adjust horizontal position if tooltip would go off-screen
                            if (left - tooltipRect.width / 2 < 10) {
                                left = rect.left;
                            } else if (left + tooltipRect.width / 2 > viewportWidth - 10) {
                                left = rect.right;
                            }

                            // Adjust vertical position if tooltip would go off top of screen
                            if (top - tooltipRect.height < 10) {
                                top = rect.bottom + 10;
                                tooltip.style.transform = 'translate(-50%, 0) translateY(5px)';
                                tooltip.setAttribute('data-position', 'below');
                            } else {
                                tooltip.style.transform = 'translate(-50%, -100%) translateY(0)';
                                tooltip.removeAttribute('data-position');
                            }

                            // Keep as fixed positioning for better compatibility
                            tooltip.style.left = left + 'px';
                            tooltip.style.top = top + 'px';
                            tooltip.classList.add('visible');
                            tooltip.setAttribute('aria-hidden', 'false');
                        } catch (error) {
                            console.error('Error positioning tooltip:', error);
                        }
                    };

                    const hideTooltip = () => {
                        tooltip.classList.remove('visible');
                        tooltip.setAttribute('aria-hidden', 'true');
                    };

                    comedian.addEventListener('mouseenter', showTooltip);
                    comedian.addEventListener('focus', showTooltip);
                    comedian.addEventListener('mouseleave', hideTooltip);
                    comedian.addEventListener('blur', hideTooltip);

                    // Keyboard support
                    comedian.addEventListener('keydown', (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            showTooltip(e);
                        }
                    });

                    // Store tooltip reference for cleanup
                    comedian._tooltip = tooltip;
                }
            });
        } catch (error) {
            console.warn('Tooltip setup failed:', error);
        }
    }

    // Create or get a reusable modal for bios
    ensureBioModal() {
        if (this.bioModal) return this.bioModal;
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.style.display = 'none';

        overlay.innerHTML = `
            <div class="modal" role="document">
                <div class="modal-header">
                    <h3 class="modal-title" id="bioModalTitle">Performer</h3>
                    <button class="modal-close" aria-label="Close bio">×</button>
                </div>
                <div class="modal-body" id="bioModalBody"></div>
            </div>
        `;

        document.body.appendChild(overlay);

        this.bioModal = overlay;
        this.bioModalCloseBtn = overlay.querySelector('.modal-close');

        // Close interactions
        this.bioModalCloseBtn.addEventListener('click', () => this.closeBioModal());
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) this.closeBioModal();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && this.bioModal && this.bioModal.style.display === 'block') {
                this.closeBioModal();
            }
        });

        return this.bioModal;
    }

    openBioModal(title, bio) {
        const modal = this.ensureBioModal();
        const titleEl = modal.querySelector('#bioModalTitle');
        const bodyEl = modal.querySelector('#bioModalBody');
        titleEl.textContent = title || 'Performer';
        bodyEl.textContent = bio || 'No bio available';

        // Save focus and show modal
        this.bioModalPrevFocus = document.activeElement;
        modal.style.display = 'block';

        // Focus close for accessibility
        this.bioModalCloseBtn.focus();
    }

    closeBioModal() {
        if (!this.bioModal) return;
        this.bioModal.style.display = 'none';
        if (this.bioModalPrevFocus && typeof this.bioModalPrevFocus.focus === 'function') {
            this.bioModalPrevFocus.focus();
        }
        this.bioModalPrevFocus = null;
    }

    setupBioTapHandlers() {
        try {
            const items = document.querySelectorAll('.comedian, .special-show');
            items.forEach((el) => {
                // Remove existing to avoid duplicates
                el.removeEventListener('click', el._bioClickHandler || (() => {}));
                const handler = (e) => {
                    const name = el.classList.contains('special-show') ? 'Special Show' : el.textContent.trim();
                    const bio = el.getAttribute('data-bio') || 'No bio available';
                    this.openBioModal(name, bio);
                };
                el._bioClickHandler = handler;
                el.addEventListener('click', handler);

                // Keyboard activation
                el.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handler(e);
                    }
                });
            });
        } catch (error) {
            console.warn('Bio tap handlers setup failed:', error);
        }
    }

    renderDateGroup(date, shows) {
        try {
            const formattedDate = this.formatDateForDisplay(date);
            
            // Sort shows within the date group - late shows (after midnight) at the end
            const sortedShows = shows.sort((a, b) => {
                const timeA = this.getShowSortTime(a.time);
                const timeB = this.getShowSortTime(b.time);
                return timeA.localeCompare(timeB);
            });
            
            const showCards = sortedShows.map(show => this.createShowCard(show)).join('');

            return `
                <section class="date-section" role="region" aria-label="Shows for ${formattedDate}">
                    <h2 class="date-header">${formattedDate}</h2>
                    <div class="shows-grid" role="list" aria-label="Shows for ${formattedDate}">${showCards}</div>
                </section>
            `;
        } catch (error) {
            console.warn('Date group rendering failed:', error);
            return `
                <div class="date-section">
                    <h2 class="date-header">${date}</h2>
                    <div class="shows-grid">
                        ${shows.map(show => `<div class="show-card">${show.time} - ${show.location}</div>`).join('')}
                    </div>
                </div>
            `;
        }
    }

    createShowCard(show) {
        try {
            let performerContent = '';
            
            // Check if this is a special show
            if (show.isSpecialShow && show.showTitle) {
                // Special show - keep title separate from comedian chips; do not render as chip
                let description = show.showDescription || 'Special show with surprise performers';
                
                // Ensure we have a good description for special shows
                if (!description || description === 'No bio available') {
                    if (show.showTitle.toLowerCase().includes('work in progress')) {
                        description = 'A show with a secret headliner!';
                    } else if (show.showTitle.toLowerCase().includes('secret')) {
                        description = 'A special show featuring surprise performers!';
                    } else if (show.showTitle.toLowerCase().includes('guest')) {
                        description = 'A special show with guest performers!';
                    } else {
                        description = 'Special show with surprise performers!';
                    }
                }
                
                // Do not include title chip; show title is rendered separately above
                performerContent = '';
            } else {
                // Regular show - display comedians
                const comedians = show.comedians || [];
                performerContent = comedians.map(comedian => {
                    const name = typeof comedian === 'string' ? comedian : comedian.name;
                    const bio = typeof comedian === 'string' 
                        ? 'No bio available' 
                        : (comedian.bio || 'No bio available');

                    return `<span class="comedian" data-bio="${bio.replace(/"/g, '&quot;')}" 
                                   aria-label="Comedian: ${name}" 
                                   role="button" 
                                   tabindex="0">${name}</span>`;
                }).join('');
            }

            // Ensure proper location display
            let locationDisplay = show.location || show.venue || 'Unknown Location';
            const locationLower = locationDisplay.toLowerCase();

            if (locationLower === 'main location' || locationLower === 'main' ||
                locationLower === 'cellar' || locationLower === 'the cellar' ||
                locationLower === 'main stage' || locationLower === 'main room') {
                locationDisplay = 'Comedy Cellar (MacDougal St)';
            } else if (locationLower === 'fat black' && !locationLower.includes('pussy cat')) {
                locationDisplay = 'Fat Black Pussy Cat';
            } else if (locationLower === 'village' && !locationLower.includes('underground')) {
                locationDisplay = 'Village Underground';
            }

            // Handle date formatting with fallback
            let formattedDate;
            try {
                formattedDate = this.formatDateForDisplay(show.displayDate || show.date);
            } catch (error) {
                formattedDate = show.displayDate || show.date;
            }

            // Enhanced show card with API data
            const coverPriceDisplay = show.coverPrice ? 
                `<div class="show-price">
                    <i class="fas fa-ticket-alt" aria-hidden="true"></i>
                    <span>${show.coverPrice}</span>
                </div>` : '';
            
            const availabilityDisplay = show.soldout ?
                `<div class="show-availability sold-out">
                    <i class="fas fa-users" aria-hidden="true"></i>
                    <span>Sold Out</span>
                </div>` : '';
            
            // Show 'i' icon for important messages instead of full note text
            const importantMessageIcon = show.note && show.note.includes('IMPORTANT MESSAGE') ? 
                `<div class="important-message-icon" title="${show.note.replace(/"/g, '&quot;')}" aria-label="Important message about this show">
                    <i class="fas fa-info-circle" aria-hidden="true"></i>
                </div>` : '';

            return `
                <article class="show-card api-enhanced" 
                         role="listitem" 
                         aria-label="Comedy show at ${show.time}"
                         tabindex="0">
                    <div class="show-header">
                        <div class="show-date">${formattedDate}</div>
                        <div class="show-time">${show.time}</div>
                        ${importantMessageIcon}
                    </div>

                    <div class="show-location">
                        <i class="fas fa-map-marker-alt" aria-hidden="true"></i>
                        <span>${locationDisplay}</span>
                    </div>

                    ${coverPriceDisplay}
                    ${availabilityDisplay}

                    ${show.isSpecialShow && show.showTitle ? `
                    <div class=\"show-title\">${show.showTitle}</div>
                    ` : ''}

                    ${performerContent ? `<div class="comedians-list" role="list" aria-label="${show.isSpecialShow ? 'Special Show' : 'Comedians performing'}">${performerContent}</div>` : ''}

                    <div class="actions-row">
                        <a href="${show.reservationUrl}" 
                           class="reservation-btn ${show.soldout ? 'sold-out-btn' : ''}" 
                           target="_blank" 
                           rel="noopener noreferrer"
                           aria-label="Make reservation for ${show.time} show at ${locationDisplay}"
                           ${show.soldout ? 'disabled' : ''}>
                            ${show.soldout ? 'Sold Out' : 'Reserve Seats'}
                            <i class="fas fa-external-link-alt" aria-hidden="true"></i>
                        </a>
                        ${show.forwardUrl ? `
                        <a href="${show.forwardUrl}" 
                           class="reservation-btn alt"
                           target="_blank" 
                           rel="noopener noreferrer"
                           aria-label="Visit event page for ${show.time} show at ${locationDisplay}">
                            Event Page
                            <i class="fas fa-external-link-alt" aria-hidden="true"></i>
                        </a>
                        ` : ''}
                    </div>
                </article>
            `;
        } catch (error) {
            console.warn('Show card creation failed:', error);
            return `
                <div class="show-card">
                    <div class="show-header">
                        <div class="show-date">${show.date || 'Unknown Date'}</div>
                        <div class="show-time">${show.time || 'Unknown Time'}</div>
                    </div>
                    <div class="show-location">${show.location || 'Unknown Location'}</div>
                </div>
            `;
        }
    }

    formatDate(dateString) {
        try {
            const date = new Date(dateString + 'T00:00:00');
            return date.toLocaleDateString('en-US', {
                weekday: 'long',
                year: 'numeric',
                month: 'long',
                day: 'numeric'
            });
        } catch (error) {
            console.warn('Date formatting failed:', error);
            return dateString;
        }
    }

    formatTime(date) {
        try {
            return new Intl.DateTimeFormat('en-US', {
                hour: 'numeric',
                minute: '2-digit',
                hour12: true
            }).format(date);
        } catch (error) {
            console.warn('Time formatting failed:', error);
            return date.toString();
        }
    }

    showLoading(show) {
        try {
            const loadingEl = document.getElementById('loading');
            if (loadingEl) {
                loadingEl.style.display = show ? 'block' : 'none';
            }
        } catch (error) {
            console.warn('Loading display failed:', error);
        }
    }

    showError(message) {
        try {
            const errorDiv = document.getElementById('error');
            const errorMessageEl = document.getElementById('errorMessage');

            if (errorDiv && errorMessageEl) {
                errorMessageEl.innerHTML = `
                    <h3>⚠️ Unable to Load Comedy Cellar Data</h3>
                    <p>${message}</p>
                    <p>The scraper is currently unable to fetch real lineup data from Comedy Cellar's website. This could be due to:</p>
                    <ul>
                        <li>Website changes or maintenance</li>
                        <li>Rate limiting or blocking</li>
                        <li>Network connectivity issues</li>
                    </ul>
                    <p>Please try refreshing the page in a few minutes.</p>
                `;
                errorDiv.style.display = 'block';
            }
        } catch (error) {
            console.warn('Error display failed:', error);
        }
    }

    hideError() {
        try {
            const errorDiv = document.getElementById('error');
            if (errorDiv) {
                errorDiv.style.display = 'none';
            }
        } catch (error) {
            console.warn('Error hiding failed:', error);
        }
    }

    // New masthead functionality methods
    setupMastheadScrollEffect() {
        try {
            const masthead = document.getElementById('masthead');
            if (!masthead) return;

            let lastScrollTop = 0;
            const scrollThreshold = 50;

            const handleScroll = () => {
                const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
                
                if (scrollTop > scrollThreshold) {
                    masthead.classList.add('scrolled');
                } else {
                    masthead.classList.remove('scrolled');
                }
                
                lastScrollTop = scrollTop;
            };

            // Throttle scroll events for performance
            let ticking = false;
            const requestTick = () => {
                if (!ticking) {
                    window.requestAnimationFrame(() => {
                        handleScroll();
                        ticking = false;
                    });
                    ticking = true;
                }
            };

            window.addEventListener('scroll', requestTick, { passive: true });
            
            // Initial check
            handleScroll();
        } catch (error) {
            console.warn('Masthead scroll effect setup failed:', error);
        }
    }

    setupMobileMenu() {
        try {
            const mobileMenuToggle = document.getElementById('mobileMenuToggle');
            const mobileNav = document.getElementById('mobileNav');
            const mobileNavClose = document.getElementById('mobileNavClose');
            const mobileSearchFilter = document.getElementById('mobileSearchFilter');

            if (!mobileMenuToggle || !mobileNav) return;

            const openMobileMenu = () => {
                mobileNav.hidden = false;
                mobileMenuToggle.setAttribute('aria-expanded', 'true');
                // Prevent body scroll when menu is open
                document.body.style.overflow = 'hidden';
                
                // Focus search input for better UX
                setTimeout(() => {
                    if (mobileSearchFilter) {
                        mobileSearchFilter.focus();
                    }
                }, 100);
            };

            const closeMobileMenu = () => {
                mobileNav.classList.remove('open');
                mobileMenuToggle.setAttribute('aria-expanded', 'false');
                document.body.style.overflow = '';
                
                // Wait for animation to complete before hiding
                setTimeout(() => {
                    mobileNav.hidden = true;
                }, 300);
            };

            mobileMenuToggle.addEventListener('click', openMobileMenu);
            mobileNavClose.addEventListener('click', closeMobileMenu);

            // Close menu when clicking outside
            document.addEventListener('click', (e) => {
                if (!mobileNav.hidden && 
                    !mobileNav.contains(e.target) && 
                    !mobileMenuToggle.contains(e.target)) {
                    closeMobileMenu();
                }
            });

            // Close menu on escape key
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && !mobileNav.hidden) {
                    closeMobileMenu();
                }
            });

            // Setup mobile search functionality
            if (mobileSearchFilter) {
                mobileSearchFilter.addEventListener('input', (e) => {
                    this.currentFilters.search = e.target.value.toLowerCase();
                    this.filterAndDisplayShows();
                });

                mobileSearchFilter.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') {
                        e.preventDefault();
                        this.currentFilters.search = e.target.value.toLowerCase();
                        this.filterAndDisplayShows();
                        closeMobileMenu();
                    }
                });
            }
        } catch (error) {
            console.warn('Mobile menu setup failed:', error);
        }
    }

    setupHeaderQuickActions() {
        try {
            // Header quick action buttons
            const quickActionBtns = document.querySelectorAll('.quick-action-btn');
            const mobileQuickActionBtns = document.querySelectorAll('.mobile-quick-action-btn');

            const handleQuickAction = (action) => {
                // Apply the quick filter
                this.applyQuickFilter(action);
                
                // Close mobile menu if open
                const mobileNav = document.getElementById('mobileNav');
                if (mobileNav && !mobileNav.hidden) {
                    const mobileMenuToggle = document.getElementById('mobileMenuToggle');
                    if (mobileMenuToggle) {
                        mobileMenuToggle.setAttribute('aria-expanded', 'false');
                    }
                    mobileNav.classList.remove('open');
                    document.body.style.overflow = '';
                    setTimeout(() => {
                        mobileNav.hidden = true;
                    }, 300);
                }

                // Scroll to shows section
                const mainContent = document.getElementById('main-content');
                if (mainContent) {
                    mainContent.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }

                // Track the action
                if (this.analytics) {
                    this.analytics.track('quick_action', { action });
                }
            };

            // Desktop quick actions
            quickActionBtns.forEach(btn => {
                btn.addEventListener('click', () => {
                    const action = btn.getAttribute('data-action');
                    handleQuickAction(action);
                });
            });

            // Mobile quick actions
            mobileQuickActionBtns.forEach(btn => {
                btn.addEventListener('click', () => {
                    const action = btn.getAttribute('data-action');
                    handleQuickAction(action);
                });
            });
        } catch (error) {
            console.warn('Header quick actions setup failed:', error);
        }
    }

    setupHeaderSearch() {
        try {
            const headerSearchFilter = document.getElementById('headerSearchFilter');
            if (!headerSearchFilter) return;

            // Initialize auto-complete for header search
            try {
                this.headerAutoComplete = new AutoComplete(headerSearchFilter, (suggestion) => {
                    this.currentFilters.search = suggestion.text.toLowerCase();
                    if (this.analytics) {
                        this.analytics.trackSearch(suggestion.text, this.shows.length);
                    }
                    this.filterAndDisplayShows();
                }, {
                    minLength: 2,
                    maxSuggestions: 8,
                    debounceDelay: 150
                });

                // Update auto-complete with shows data when available
                if (this.shows && this.shows.length > 0) {
                    this.headerAutoComplete.updateShows(this.shows);
                }
            } catch (error) {
                console.warn('Header auto-complete not available:', error);
            }

            headerSearchFilter.addEventListener('input', (e) => {
                this.currentFilters.search = e.target.value.toLowerCase();
                if (this.analytics) {
                    this.analytics.trackSearch(e.target.value, this.shows.length);
                }
                this.filterAndDisplayShows();
            });

            headerSearchFilter.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    this.currentFilters.search = e.target.value.toLowerCase();
                    if (this.analytics) {
                        this.analytics.trackSearch(e.target.value, this.shows.length);
                    }
                    this.filterAndDisplayShows();
                }
            });
        } catch (error) {
            console.warn('Header search setup failed:', error);
        }
    }

    setupLiveStats() {
        try {
            // Update live stats in the masthead
            this.updateLiveStats();
            
            // Set up periodic updates
            setInterval(() => {
                this.updateLiveStats();
            }, 30000); // Update every 30 seconds
        } catch (error) {
            console.warn('Live stats setup failed:', error);
        }
    }

    updateLiveStats() {
        try {
            const today = new Date().toISOString().split('T')[0];
            const todayShows = this.shows.filter(show => 
                (show.displayDate || show.date) === today
            );

            // Update desktop stats
            const liveShowsCount = document.getElementById('liveShowsCount');
            const liveVenuesCount = document.getElementById('liveVenuesCount');
            const liveComediansCount = document.getElementById('liveComediansCount');

            if (liveShowsCount) {
                liveShowsCount.textContent = todayShows.length;
            }

            if (liveVenuesCount) {
                const uniqueLocations = new Set(todayShows.map(show => show.venue || show.location));
                liveVenuesCount.textContent = uniqueLocations.size;
            }

            if (liveComediansCount) {
                const allComedians = new Set();
                todayShows.forEach(show => {
                    if (show.comedians) {
                        show.comedians.forEach(comedian => {
                            const name = typeof comedian === 'string' ? comedian : comedian.name;
                            if (name) allComedians.add(name);
                        });
                    }
                });
                liveComediansCount.textContent = allComedians.size;
            }

            // Update mobile stats
            const mobileShowsCount = document.getElementById('mobileShowsCount');
            const mobileVenuesCount = document.getElementById('mobileVenuesCount');
            const mobileComediansCount = document.getElementById('mobileComediansCount');

            if (mobileShowsCount) {
                mobileShowsCount.textContent = todayShows.length;
            }

            if (mobileVenuesCount) {
                const uniqueLocations = new Set(todayShows.map(show => show.venue || show.location));
                mobileVenuesCount.textContent = uniqueLocations.size;
            }

            if (mobileComediansCount) {
                const allComedians = new Set();
                todayShows.forEach(show => {
                    if (show.comedians) {
                        show.comedians.forEach(comedian => {
                            const name = typeof comedian === 'string' ? comedian : comedian.name;
                            if (name) allComedians.add(name);
                        });
                    }
                });
                mobileComediansCount.textContent = allComedians.size;
            }

            // Update last updated time
            this.updateLastUpdatedTime();
        } catch (error) {
            console.warn('Live stats update failed:', error);
        }
    }

    updateLastUpdatedTime() {
        try {
            const lastUpdatedText = document.getElementById('lastUpdatedText');
            if (lastUpdatedText) {
                const now = new Date();
                const timeString = this.formatTime(now);
                lastUpdatedText.textContent = `Updated ${timeString}`;
            }
        } catch (error) {
            console.warn('Last updated time update failed:', error);
        }
    }

    setupRotatingTaglines() {
        try {
            const taglines = [
                'NYC\'s Premier Comedy Venue Lineup',
                'Real-time Show Schedules & Lineups',
                'Your Gateway to NYC Comedy',
                'Discover Tonight\'s Best Comedy',
                'Live Comedy Shows Across NYC',
                'Where Laughter Takes Center Stage'
            ];

            const rotatingTagline = document.getElementById('rotatingTagline');
            if (!rotatingTagline) return;

            let currentIndex = 0;

            const rotateTagline = () => {
                currentIndex = (currentIndex + 1) % taglines.length;
                
                // Fade out
                rotatingTagline.style.opacity = '0';
                
                setTimeout(() => {
                    rotatingTagline.textContent = taglines[currentIndex];
                    // Fade in
                    rotatingTagline.style.opacity = '1';
                }, 300);
            };

            // Rotate taglines every 5 seconds
            setInterval(rotateTagline, 5000);
        } catch (error) {
            console.warn('Rotating taglines setup failed:', error);
        }
    }
}

// Initialize the enhanced app when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    try {
        window.comedyCellarApp = new EnhancedComedyCellarApp();
    } catch (error) {
        console.error('Failed to initialize enhanced app:', error);
        // Fallback to basic functionality
        console.log('Falling back to basic functionality...');
        
        // Try to load the original script as fallback
        try {
            const script = document.createElement('script');
            script.src = 'script.js';
            script.onerror = () => {
                console.error('Failed to load fallback script');
                // Show a basic error message to the user
                document.body.innerHTML = `
                    <div style="padding: 20px; text-align: center; font-family: Arial, sans-serif;">
                        <h1>Comedy Cellar Lineup</h1>
                        <p>Sorry, there was an error loading the application.</p>
                        <p>Please refresh the page to try again.</p>
                    </div>
                `;
            };
            document.head.appendChild(script);
        } catch (fallbackError) {
            console.error('Fallback script loading failed:', fallbackError);
        }
    }
});
