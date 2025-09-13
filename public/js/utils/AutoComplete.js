/**
 * Normalize a venue/location string to a stable key
 */
const venueKey = (s) => String(s || '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');

/**
 * Map known venue/location keys to friendly labels
 */
const friendlyVenueLabel = (key, fallback = '') => {
    const map = {
        // MacDougal Street aliases
        macdougal: 'MacDougal Street',
        macdougalst: 'MacDougal Street',
        macdougalstreet: 'MacDougal Street',
        comedycellar: 'MacDougal Street',
        thecomedycellar: 'MacDougal Street',
        cellarmacdougal: 'MacDougal Street',
        ccmacdougal: 'MacDougal Street',
        comedycellarmacdougal: 'MacDougal Street',

        // Village Underground aliases
        villageunderground: 'Village Underground',
        thevillageunderground: 'Village Underground',
        vu: 'Village Underground',
        villageu: 'Village Underground',
        cellarvu: 'Village Underground',
        cellarvillageunderground: 'Village Underground',
        comedycellarvillageunderground: 'Village Underground',

        // Fat Black Pussy Cat aliases
        fatblackpussycat: 'Fat Black Pussy Cat',
        fatblackpussy: 'Fat Black Pussy Cat',
        fbpc: 'Fat Black Pussy Cat',
        thefatblackpussycat: 'Fat Black Pussy Cat',
        fatblackpussycatlounge: 'Fat Black Pussy Cat',
        fbpclounge: 'Fat Black Pussy Cat',

        // Las Vegas (Rio) aliases
        lasvegas: 'Comedy Cellar Las Vegas (Rio)',
        vegas: 'Comedy Cellar Las Vegas (Rio)',
        rio: 'Comedy Cellar Las Vegas (Rio)',
        riolasvegas: 'Comedy Cellar Las Vegas (Rio)',
        comedycellarlasvegas: 'Comedy Cellar Las Vegas (Rio)',
        ccvegas: 'Comedy Cellar Las Vegas (Rio)'
    };
    return map[key] || fallback || key;
};

/**
 * AutoComplete - Provides intelligent search suggestions based on show data
 */
class AutoComplete {
    constructor(searchInput, onSelect, options = {}) {
        this.searchInput = searchInput;
        this.onSelect = onSelect;
        this.options = {
            minLength: 2,
            maxSuggestions: 8,
            debounceDelay: 150,
            showClearButton: false,
            ...options
        };
        
        this.suggestions = [];
        this.selectedIndex = -1;
        this.isVisible = false;
        this.debounceTimer = null;
        this.suppressNext = false; // prevent showing dropdown after programmatic selection
        
        this.createDropdown();
        if (this.options.showClearButton) {
            this.createClearButton();
        }
        this.bindEvents();
    }

    /**
     * Create the dropdown container
     */
    createDropdown() {
        this.dropdown = document.createElement('div');
        this.dropdown.className = 'autocomplete-dropdown';
        this.dropdown.style.display = 'none';
        this.dropdown.style.position = 'fixed';
        this.dropdown.style.zIndex = '10000';
        this.dropdown.style.maxWidth = '100vw';
        this.dropdown.style.right = 'auto';
        // Start offscreen to prevent blocking
        this.dropdown.style.top = '-9999px';
        this.dropdown.style.left = '-9999px';
        this.dropdown.style.pointerEvents = 'none';

        // Render dropdown at the document level to avoid clipping under headers/overflow
        document.body.appendChild(this.dropdown);
    }

    /**
     * Create clear (×) button for the search input
     */
    createClearButton() {
        if (!this.searchInput) return;

        // Ensure the input is wrapped in a positioned container
        let container = this.searchInput.parentElement;
        if (!container || getComputedStyle(container).position === 'static') {
            const wrapper = document.createElement('div');
            wrapper.style.position = 'relative';
            wrapper.style.display = 'inline-block';
            wrapper.style.width = '100%';
            this.searchInput.parentNode.insertBefore(wrapper, this.searchInput);
            wrapper.appendChild(this.searchInput);
            container = wrapper;
        }

        // Create the clear button
        this.clearButton = document.createElement('button');
        this.clearButton.type = 'button';
        this.clearButton.className = 'search-clear-btn';
        this.clearButton.setAttribute('aria-label', 'Clear search');
        this.clearButton.textContent = '×';
        this.clearButton.style.display = 'none';
        try {
            const pr = parseFloat(getComputedStyle(this.searchInput).paddingRight) || 0;
            this.searchInput.style.paddingRight = `${pr + 20}px`;
        } catch (_) {}
        this.clearButton.addEventListener('click', () => {
            this.searchInput.value = '';
            this.clear();
            this.clearButton.style.display = 'none';
            this.searchInput.focus();
            // Trigger input event so external listeners update
            this.searchInput.dispatchEvent(new Event('input', { bubbles: true }));
        });

        container.appendChild(this.clearButton);
    }

    /**
     * Bind event listeners
     */
    bindEvents() {
        // Input events
        this.searchInput.addEventListener('input', (e) => {
            this.handleInput(e.target.value);
            if (this.clearButton) {
                this.clearButton.style.display = e.target.value ? 'block' : 'none';
            }
        });

        this.searchInput.addEventListener('keydown', (e) => {
            this.handleKeydown(e);
        });

        this.searchInput.addEventListener('focus', () => {
            if (this.suggestions.length > 0) {
                this.show();
            }
        });

        // Click outside to close
        document.addEventListener('click', (e) => {
            if (!this.searchInput.contains(e.target) && !this.dropdown.contains(e.target)) {
                this.hide();
            }
        });

        // Prevent dropdown from closing when clicking inside it
        this.dropdown.addEventListener('click', (e) => {
            e.stopPropagation();
        });

        // Keep dropdown aligned on scroll/resize/viewport changes
        this._reposition = () => this.positionDropdown();
        window.addEventListener('scroll', this._reposition, true);
        window.addEventListener('resize', this._reposition, true);
        if (window.visualViewport) {
            window.visualViewport.addEventListener('resize', this._reposition);
            window.visualViewport.addEventListener('scroll', this._reposition);
        }
    }

    /**
     * Handle input changes with debouncing
     */
    handleInput(value) {
        // If we just selected a suggestion, suppress the next input-triggered suggestions
        if (this.suppressNext) {
            this.suppressNext = false;
            this.hide();
            return;
        }
        clearTimeout(this.debounceTimer);
        
        this.debounceTimer = setTimeout(() => {
            if (value.length >= this.options.minLength) {
                this.generateSuggestions(value);
            } else {
                this.hide();
            }
        }, this.options.debounceDelay);
    }

    /**
     * Handle keyboard navigation
     */
    handleKeydown(e) {
        if (!this.isVisible) return;

        switch (e.key) {
            case 'ArrowDown':
                e.preventDefault();
                this.navigateDown();
                break;
            case 'ArrowUp':
                e.preventDefault();
                this.navigateUp();
                break;
            case 'Enter':
                e.preventDefault();
                if (this.selectedIndex >= 0) {
                    this.selectSuggestion(this.suggestions[this.selectedIndex]);
                }
                break;
            case 'Escape':
                this.hide();
                break;
        }
    }

    /**
     * Navigate down in suggestions
     */
    navigateDown() {
        if (this.selectedIndex < this.suggestions.length - 1) {
            this.selectedIndex++;
            this.updateSelection();
        }
    }

    /**
     * Navigate up in suggestions
     */
    navigateUp() {
        if (this.selectedIndex > 0) {
            this.selectedIndex--;
            this.updateSelection();
        }
    }

    /**
     * Update visual selection
     */
    updateSelection() {
        const items = this.dropdown.querySelectorAll('.autocomplete-item');
        items.forEach((item, index) => {
            item.classList.toggle('selected', index === this.selectedIndex);
        });
    }

    /**
     * Compute the display venue exactly as the lineup list does (minimal page parity)
     */
    displayVenueForShow(show) {
        try {
            // Prefer explicit location if provided
            let displayVenue = (show.location && String(show.location).trim())
                ? show.location
                : friendlyVenueLabel(venueKey(show.venue), show.venue || '');
            // If API indicates Mint or roomId 2, standardize to Village Underground
            if (show.mint === true || show.roomId === 2 || /village underground/i.test(String(displayVenue))) {
                displayVenue = 'Village Underground';
            }
            return displayVenue;
        } catch (_) {
            return show && (show.venue || show.location) || '';
        }
    }

    /**
     * Generate suggestions based on input
     */
    generateSuggestions(query) {
        if (!this.shows || this.shows.length === 0) {
            this.hide();
            return;
        }

        const suggestions = new Set();
        const queryLower = query.toLowerCase();

        // Search through comedians
        this.shows.forEach(show => {
            if (show.comedians) {
                show.comedians.forEach(comedian => {
                    const name = comedian.name || comedian;
                    if (name.toLowerCase().includes(queryLower)) {
                        suggestions.add({
                            text: name,
                            type: 'comedian',
                            category: 'Comedian',
                            show: show
                        });
                    }
                });
            }

            // Search through venues using lineup-parity display label
            const venueLabel = this.displayVenueForShow(show);
            if (venueLabel && venueLabel.toLowerCase().includes(queryLower)) {
                suggestions.add({
                    text: venueLabel,
                    type: 'venue',
                    category: 'Venue',
                    show: show
                });
            }

            // Search through locations (normalize label, though venue suggestion above may cover most)
            const locationLabel = friendlyVenueLabel(show.cityCode || venueKey(show.location), show.location);
            if (locationLabel && locationLabel.toLowerCase().includes(queryLower)) {
                suggestions.add({
                    text: locationLabel,
                    type: 'location',
                    category: 'Location',
                    show: show
                });
            }

            // Search through show titles
            if (show.showTitle && show.showTitle.toLowerCase().includes(queryLower)) {
                suggestions.add({
                    text: show.showTitle,
                    type: 'show',
                    category: 'Show',
                    show: show
                });
            }
        });

        // Convert to array and sort by relevance
        this.suggestions = Array.from(suggestions)
            .sort((a, b) => {
                // Prioritize exact matches
                const aExact = a.text.toLowerCase().startsWith(queryLower);
                const bExact = b.text.toLowerCase().startsWith(queryLower);
                if (aExact && !bExact) return -1;
                if (!aExact && bExact) return 1;
                
                // Then by length (shorter matches first)
                return a.text.length - b.text.length;
            })
            .slice(0, this.options.maxSuggestions);

        if (this.suggestions.length > 0) {
            this.renderSuggestions();
            this.show();
        } else {
            this.hide();
        }
    }

    /**
     * Render suggestions in dropdown
     */
    renderSuggestions() {
        this.dropdown.innerHTML = '';

        // Group suggestions by category
        const grouped = this.suggestions.reduce((acc, suggestion) => {
            if (!acc[suggestion.category]) {
                acc[suggestion.category] = [];
            }
            acc[suggestion.category].push(suggestion);
            return acc;
        }, {});

        // Render each category
        Object.entries(grouped).forEach(([category, items]) => {
            const categoryDiv = document.createElement('div');
            categoryDiv.className = 'autocomplete-category';
            categoryDiv.innerHTML = `<div class="category-header">${category}</div>`;

            items.forEach((suggestion, index) => {
                const item = document.createElement('div');
                item.className = 'autocomplete-item';
                item.innerHTML = `
                    <div class="suggestion-text">${this.highlightMatch(suggestion.text, this.searchInput.value)}</div>
                    <div class="suggestion-meta">${this.getSuggestionMeta(suggestion)}</div>
                `;
                
                item.addEventListener('click', () => {
                    this.selectSuggestion(suggestion);
                });

                categoryDiv.appendChild(item);
            });

            this.dropdown.appendChild(categoryDiv);
        });

        this.selectedIndex = -1;

        // After rendering, position the dropdown under the input and fit it to viewport
        this.positionDropdown(true);
    }

    /**
     * Position dropdown relative to the input and within the visual viewport
     */
    positionDropdown(forceShowMeasure = false) {
        if (!this.dropdown || !this.searchInput) return;
        const rect = this.searchInput.getBoundingClientRect();
        const vv = window.visualViewport;
        const viewportHeight = vv ? vv.height : window.innerHeight;
        const viewportWidth = vv ? vv.width : window.innerWidth;

        // Width and horizontal position
        const left = Math.max(0, rect.left);
        const width = Math.min(viewportWidth - Math.max(0, rect.left), rect.width, viewportWidth);
        this.dropdown.style.left = `${left}px`;
        this.dropdown.style.width = `${Math.max(0, width)}px`;

        // Available space below input; cap height to fit
        const belowSpace = Math.max(0, viewportHeight - rect.bottom - 6);
        const maxH = Math.max(120, Math.min(300, Math.floor(belowSpace)));

        // If measuring for the first time and currently hidden, make it invisible but measurable
        const wasHidden = this.dropdown.style.display === 'none';
        if (forceShowMeasure && wasHidden) {
            this.dropdown.style.visibility = 'hidden';
            this.dropdown.style.display = 'block';
        }

        // If not enough space below and more space above, flip above the input
        const aboveSpace = Math.max(0, rect.top - 6);
        let placeAbove = false;
        try {
            const desired = this.dropdown.offsetHeight || 200;
            if (belowSpace < 140 && aboveSpace > belowSpace) placeAbove = true;
        } catch (_) {}

        if (placeAbove) {
            const top = Math.max(0, rect.top - Math.min(aboveSpace, 300) - 4);
            this.dropdown.style.top = `${top}px`;
            this.dropdown.style.maxHeight = `${Math.max(120, Math.min(300, aboveSpace))}px`;
        } else {
            const top = Math.max(0, rect.bottom + 4);
            this.dropdown.style.top = `${top}px`;
            this.dropdown.style.maxHeight = `${maxH}px`;
        }

        if (forceShowMeasure && wasHidden) {
            this.dropdown.style.visibility = '';
            this.dropdown.style.display = 'block';
        }
    }

    /**
     * Highlight matching text
     */
    highlightMatch(text, query) {
        if (!query) return text;
        
        const regex = new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
        return text.replace(regex, '<mark>$1</mark>');
    }

    /**
     * Get suggestion metadata
     */
    getSuggestionMeta(suggestion) {
        const show = suggestion && suggestion.show ? suggestion.show : {};
        const venueLabel = this.displayVenueForShow(show);
        switch (suggestion.type) {
            case 'comedian':
                return `${venueLabel} • ${show.date}`;
            case 'venue':
            case 'location':
                return `${show.date || ''} • ${show.time || ''}`.trim();
            case 'show':
                return `${venueLabel} • ${show.date}`;
            default:
                return '';
        }
    }

    /**
     * Select a suggestion
     */
    selectSuggestion(suggestion) {
        this.searchInput.value = suggestion.text;
        // Hide immediately and suppress the next input cycle from reopening dropdown
        this.hide();
        this.suppressNext = true;
        
        if (this.onSelect) {
            this.onSelect(suggestion);
        }

        // Trigger input event to update search
        this.searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    }

    /**
     * Show dropdown
     */
    show() {
        this.positionDropdown(true);
        this.dropdown.style.display = 'block';
        this.dropdown.style.pointerEvents = 'auto';
        this.isVisible = true;
    }

    /**
     * Hide dropdown
     */
    hide() {
        this.dropdown.style.display = 'none';
        // Reset position to prevent invisible blocking
        this.dropdown.style.top = '-9999px';
        this.dropdown.style.left = '-9999px';
        this.isVisible = false;
        this.selectedIndex = -1;
    }

    /**
     * Update shows data
     */
    updateShows(shows) {
        this.shows = shows;
    }

    /**
     * Clear suggestions
     */
    clear() {
        this.suggestions = [];
        this.hide();
    }

    /**
     * Destroy the autocomplete instance
     */
    destroy() {
        if (this.dropdown && this.dropdown.parentNode) {
            this.dropdown.parentNode.removeChild(this.dropdown);
        }
        clearTimeout(this.debounceTimer);
        if (this._reposition) {
            window.removeEventListener('scroll', this._reposition, true);
            window.removeEventListener('resize', this._reposition, true);
            if (window.visualViewport) {
                window.visualViewport.removeEventListener('resize', this._reposition);
                window.visualViewport.removeEventListener('scroll', this._reposition);
            }
        }
    }
}
