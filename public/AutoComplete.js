// No-op for browser compatibility

/**
 * Normalize a venue/location string to a stable key
 */
const venueKey = (s) => String(s || '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');

// Re-export getFriendlyVenueLabel for backward compatibility
// Fallback to local definition or identity
const friendlyVenueLabel = (k, f) => f || k;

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
        this.dropdown.id = 'autocomplete-listbox';
        this.dropdown.setAttribute('role', 'listbox');
        this.dropdown.setAttribute('aria-label', 'Search suggestions');
        this.dropdown.style.display = 'none';
        this.dropdown.style.position = 'fixed';
        this.dropdown.style.zIndex = '10000';
        this.dropdown.style.maxWidth = '100vw';
        this.dropdown.style.right = 'auto';
        this.dropdown.style.top = '-9999px';
        this.dropdown.style.left = '-9999px';
        this.dropdown.style.pointerEvents = 'none';

        this.searchInput.setAttribute('role', 'combobox');
        this.searchInput.setAttribute('aria-autocomplete', 'list');
        this.searchInput.setAttribute('aria-expanded', 'false');
        this.searchInput.setAttribute('aria-controls', 'autocomplete-listbox');
        this.searchInput.setAttribute('aria-haspopup', 'listbox');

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
        } catch (_) { }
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

        // Keep dropdown aligned on scroll/resize/viewport changes. Skip while
        // hidden: positioning reads layout, and this runs on every scroll event.
        this._reposition = () => {
            if (this.isVisible) this.positionDropdown();
        };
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
            const isSelected = index === this.selectedIndex;
            item.classList.toggle('selected', isSelected);
            item.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        });

        if (this.selectedIndex >= 0) {
            const selectedId = `autocomplete-option-${this.selectedIndex}`;
            this.searchInput.setAttribute('aria-activedescendant', selectedId);
        } else {
            this.searchInput.removeAttribute('aria-activedescendant');
        }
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

        const suggestions = new Map();
        const queryLower = query.toLowerCase();

        // Search through comedians only
        this.shows.forEach(show => {
            if (show.comedians) {
                show.comedians.forEach(comedian => {
                    const name = typeof comedian === 'string' ? comedian : (comedian && comedian.name) || '';
                    if (name && name.toLowerCase().includes(queryLower)) {
                        // Use comedian name as key to deduplicate
                        if (!suggestions.has(name)) {
                            suggestions.set(name, {
                                text: name,
                                type: 'comedian',
                                category: 'Comedians',
                                shows: [show]
                            });
                        } else {
                            // Add this show to the existing comedian's shows
                            suggestions.get(name).shows.push(show);
                        }
                    }
                });
            }
        });

        // Venue suggestions
        const venueMap = new Map();
        this.shows.forEach(show => {
            const venue = this.displayVenueForShow(show);
            if (venue && venue.toLowerCase().includes(queryLower)) {
                if (!venueMap.has(venue)) {
                    venueMap.set(venue, { text: venue, type: 'venue', category: 'Venues', shows: [show] });
                } else {
                    venueMap.get(venue).shows.push(show);
                }
            }
        });

        // Show title suggestions (special/titled shows)
        const titleMap = new Map();
        this.shows.forEach(show => {
            const title = show.showTitle;
            if (title && String(title).toLowerCase().includes(queryLower)) {
                if (!titleMap.has(title)) {
                    titleMap.set(title, { text: title, type: 'title', category: 'Shows', shows: [show] });
                } else {
                    titleMap.get(title).shows.push(show);
                }
            }
        });

        // Sort comedians by relevance
        const comedianSuggestions = Array.from(suggestions.values())
            .sort((a, b) => {
                // Prioritize exact matches
                const aExact = a.text.toLowerCase().startsWith(queryLower);
                const bExact = b.text.toLowerCase().startsWith(queryLower);
                if (aExact && !bExact) return -1;
                if (!aExact && bExact) return 1;

                // Then by number of shows (more shows first)
                const showDiff = b.shows.length - a.shows.length;
                if (showDiff !== 0) return showDiff;

                // Finally by name length (shorter matches first)
                return a.text.length - b.text.length;
            });

        // Reserve a couple of slots for venues/titles, comedians fill the rest
        const venueSuggestions = Array.from(venueMap.values()).slice(0, 2);
        const titleSuggestions = Array.from(titleMap.values()).slice(0, 2);
        const reserved = venueSuggestions.length + titleSuggestions.length;
        this.suggestions = comedianSuggestions
            .slice(0, Math.max(1, this.options.maxSuggestions - reserved))
            .concat(venueSuggestions, titleSuggestions)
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
        this.dropdown.textContent = '';

        // Group suggestions by category
        const grouped = this.suggestions.reduce((acc, suggestion) => {
            if (!acc[suggestion.category]) {
                acc[suggestion.category] = [];
            }
            acc[suggestion.category].push(suggestion);
            return acc;
        }, {});

        // Track global index for ARIA IDs across all categories
        let globalIndex = 0;

        // Render each category
        Object.entries(grouped).forEach(([category, items]) => {
            const categoryDiv = document.createElement('div');
            categoryDiv.className = 'autocomplete-category';
            const categoryHeader = document.createElement('div');
            categoryHeader.className = 'category-header';
            categoryHeader.textContent = category;
            categoryDiv.appendChild(categoryHeader);

            items.forEach((suggestion) => {
                const item = document.createElement('div');
                item.className = 'autocomplete-item';
                item.id = `autocomplete-option-${globalIndex}`;
                item.setAttribute('role', 'option');
                item.setAttribute('aria-selected', 'false');

                const suggestionText = document.createElement('div');
                suggestionText.className = 'suggestion-text';
                this.appendHighlightedText(suggestionText, suggestion.text, this.searchInput.value);

                const suggestionMeta = document.createElement('div');
                suggestionMeta.className = 'suggestion-meta';
                suggestionMeta.textContent = this.getSuggestionMeta(suggestion);

                item.appendChild(suggestionText);
                item.appendChild(suggestionMeta);

                item.addEventListener('click', () => {
                    this.selectSuggestion(suggestion);
                });

                categoryDiv.appendChild(item);
                globalIndex++;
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
        } catch (_) { }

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
    appendHighlightedText(container, text, query) {
        const safeText = String(text || '');
        const safeQuery = String(query || '');
        if (!safeQuery) {
            container.appendChild(document.createTextNode(safeText));
            return;
        }

        const regex = new RegExp(safeQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
        let cursor = 0;
        let match;

        while ((match = regex.exec(safeText)) !== null) {
            if (match.index > cursor) {
                container.appendChild(document.createTextNode(safeText.slice(cursor, match.index)));
            }
            const mark = document.createElement('mark');
            mark.textContent = match[0];
            container.appendChild(mark);
            cursor = match.index + match[0].length;
        }

        if (cursor < safeText.length) {
            container.appendChild(document.createTextNode(safeText.slice(cursor)));
        }
    }

    /**
     * Get suggestion metadata
     */
    getSuggestionMeta(suggestion) {
        const showCount = suggestion.shows ? suggestion.shows.length : 0;

        // For comedians, show the venues and dates they're performing
        if (suggestion.type === 'comedian' && suggestion.shows) {
            if (showCount === 1) {
                const show = suggestion.shows[0];
                const venueLabel = this.displayVenueForShow(show);
                return `${venueLabel} • ${show.displayDate || show.date || ''}`;
            } else {
                // Multiple shows - show count and first venue
                const firstShow = suggestion.shows[0];
                const venueLabel = this.displayVenueForShow(firstShow);
                return `${showCount} shows • ${venueLabel} and others`;
            }
        }
        if (suggestion.type === 'venue') {
            return `${showCount} upcoming show${showCount === 1 ? '' : 's'}`;
        }
        if (suggestion.type === 'title' && suggestion.shows) {
            const venueLabel = this.displayVenueForShow(suggestion.shows[0]);
            return `${showCount} show${showCount === 1 ? '' : 's'} • ${venueLabel}`;
        }
        return '';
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
            // Pass the first show for now to maintain compatibility
            // Could be enhanced to show all shows for the comedian
            const modifiedSuggestion = {
                ...suggestion,
                show: suggestion.shows && suggestion.shows[0]
            };
            this.onSelect(modifiedSuggestion);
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
        this.searchInput.setAttribute('aria-expanded', 'true');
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
        this.searchInput.setAttribute('aria-expanded', 'false');
        this.searchInput.removeAttribute('aria-activedescendant');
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

// Expose the class to the Node test suite without changing browser globals.
if (typeof module !== 'undefined' && module.exports) {
    module.exports = AutoComplete;
}
