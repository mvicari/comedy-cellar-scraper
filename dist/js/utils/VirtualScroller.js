/**
 * Optimized Virtual Scroller - High-performance virtual scrolling with advanced features
 *
 * Features:
 * - Dynamic item height support
 * - Smooth scrolling with momentum
 * - Memory-efficient item recycling
 * - Intersection Observer API integration
 * - RequestAnimationFrame optimization
 * - Touch/gesture support
 */
class VirtualScroller {
    /**
     * Create a new virtual scroller instance
     *
     * @param {HTMLElement} container - Container element for the virtual scroller
     * @param {Object} options - Configuration options
     * @param {number} options.itemHeight - Default height for items (can be dynamic)
     * @param {number} options.buffer - Number of items to render outside visible area
     * @param {number} options.threshold - Distance from viewport to trigger updates
     * @param {boolean} options.dynamicHeight - Whether items have dynamic heights
     * @param {boolean} options.smoothScroll - Enable smooth scrolling
     */
    constructor(container, options = {}) {
        this.container = container;
        this.options = {
            itemHeight: 200,
            buffer: 5,
            threshold: 100,
            dynamicHeight: false,
            smoothScroll: true,
            ...options
        };

        // Internal state
        this.items = [];
        this.visibleRange = { start: 0, end: 0 };
        this.scrollTop = 0;
        this.containerHeight = 0;
        this.totalHeight = 0;

        // Performance optimization
        this.animationFrame = null;
        this.resizeTimeout = null;
        this.scrollTimeout = null;

        // Item recycling
        this.itemPool = new Map();
        this.activeItems = new Map();

        // Intersection Observer for better performance
        this.intersectionObserver = null;

        // Touch/momentum scrolling
        this.touchStartY = 0;
        this.touchStartTime = 0;
        this.momentum = { velocity: 0, amplitude: 0, timestamp: 0 };

        this.init();
    }

    /**
     * Initialize the virtual scroller
     */
    init() {
        this.setupContainer();
        this.setupEventListeners();
        this.setupIntersectionObserver();
        this.updateDimensions();

        // Initial render
        this.scheduleUpdate();
    }

    /**
     * Setup container and viewport structure
     */
    setupContainer() {
        // Container styles
        Object.assign(this.container.style, {
            position: 'relative',
            overflow: 'auto',
            height: '100%',
            WebkitOverflowScrolling: 'touch', // iOS momentum scrolling
            scrollBehavior: this.options.smoothScroll ? 'smooth' : 'auto'
        });

        // Create viewport
        this.viewport = document.createElement('div');
        Object.assign(this.viewport.style, {
            position: 'relative',
            minHeight: '100%'
        });
        this.container.appendChild(this.viewport);

        // Create spacer for total height
        this.spacer = document.createElement('div');
        Object.assign(this.spacer.style, {
            position: 'relative',
            width: '100%',
            visibility: 'hidden'
        });
        this.viewport.appendChild(this.spacer);
    }

    /**
     * Setup event listeners with debouncing
     */
    setupEventListeners() {
        // Scroll listener with throttling
        this.container.addEventListener('scroll', this.handleScroll.bind(this), { passive: true });

        // Resize listener with debouncing
        window.addEventListener('resize', this.handleResize.bind(this));

        // Touch events for momentum scrolling
        if ('ontouchstart' in window) {
            this.container.addEventListener('touchstart', this.handleTouchStart.bind(this), { passive: true });
            this.container.addEventListener('touchmove', this.handleTouchMove.bind(this), { passive: true });
            this.container.addEventListener('touchend', this.handleTouchEnd.bind(this), { passive: true });
        }
    }

    /**
     * Setup Intersection Observer for performance monitoring
     */
    setupIntersectionObserver() {
        if ('IntersectionObserver' in window) {
            this.intersectionObserver = new IntersectionObserver(
                (entries) => {
                    entries.forEach(entry => {
                        if (entry.isIntersecting) {
                            // Item became visible
                            this.onItemVisible(entry.target);
                        } else {
                            // Item became invisible
                            this.onItemInvisible(entry.target);
                        }
                    });
                },
                {
                    root: this.container,
                    threshold: 0,
                    rootMargin: `${this.options.threshold}px 0px`
                }
            );
        }
    }

    /**
     * Handle scroll events with throttling
     * @param {Event} event - Scroll event
     */
    handleScroll(event) {
        this.scrollTop = this.container.scrollTop;

        // Cancel previous animation frame
        if (this.animationFrame) {
            cancelAnimationFrame(this.animationFrame);
        }

        // Throttle updates
        clearTimeout(this.scrollTimeout);
        this.scrollTimeout = setTimeout(() => {
            this.animationFrame = requestAnimationFrame(() => {
                this.updateVisibleRange();
                this.renderVisibleItems();
            });
        }, 16); // ~60fps
    }

    /**
     * Handle resize events with debouncing
     */
    handleResize() {
        clearTimeout(this.resizeTimeout);
        this.resizeTimeout = setTimeout(() => {
            this.updateDimensions();
            this.updateVisibleRange();
            this.renderVisibleItems();
        }, 250);
    }

    /**
     * Handle touch start for momentum scrolling
     * @param {TouchEvent} event - Touch event
     */
    handleTouchStart(event) {
        this.touchStartY = event.touches[0].clientY;
        this.touchStartTime = Date.now();
        this.momentum.velocity = 0;
    }

    /**
     * Handle touch move for momentum calculation
     * @param {TouchEvent} event - Touch event
     */
    handleTouchMove(event) {
        const touchY = event.touches[0].clientY;
        const deltaY = this.touchStartY - touchY;
        const deltaTime = Date.now() - this.touchStartTime;

        if (deltaTime > 0) {
            this.momentum.velocity = deltaY / deltaTime;
        }
    }

    /**
     * Handle touch end for momentum scrolling
     */
    handleTouchEnd() {
        // Apply momentum
        if (Math.abs(this.momentum.velocity) > 0.1) {
            this.applyMomentum();
        }
    }

    /**
     * Apply momentum scrolling
     */
    applyMomentum() {
        const deceleration = 0.95;
        const minVelocity = 0.01;

        const animate = () => {
            this.momentum.velocity *= deceleration;

            if (Math.abs(this.momentum.velocity) > minVelocity) {
                this.container.scrollTop += this.momentum.velocity * 16; // 16ms per frame
                requestAnimationFrame(animate);
            }
        };

        requestAnimationFrame(animate);
    }

    /**
     * Update container and viewport dimensions
     */
    updateDimensions() {
        this.containerHeight = this.container.clientHeight;
        this.updateTotalHeight();
    }

    /**
     * Update total height of all items
     */
    updateTotalHeight() {
        if (this.options.dynamicHeight) {
            // For dynamic heights, we need to calculate total
            this.totalHeight = this.items.reduce((total, item, index) => {
                return total + this.getItemHeight(index);
            }, 0);
        } else {
            this.totalHeight = this.items.length * this.options.itemHeight;
        }

        this.spacer.style.height = `${this.totalHeight}px`;
    }

    /**
     * Get height for a specific item
     * @param {number} index - Item index
     * @returns {number} Item height
     */
    getItemHeight(index) {
        if (this.options.dynamicHeight && this.items[index]) {
            // Check if we have a cached height
            const cachedHeight = this.items[index]._cachedHeight;
            if (cachedHeight) return cachedHeight;

            // Estimate based on content or use default
            return this.items[index].estimatedHeight || this.options.itemHeight;
        }

        return this.options.itemHeight;
    }

    /**
     * Update the range of visible items
     */
    updateVisibleRange() {
        const itemHeight = this.options.itemHeight;
        const buffer = this.options.buffer;

        // Calculate visible range with buffer
        const start = Math.max(0,
            Math.floor(this.scrollTop / itemHeight) - buffer
        );

        const end = Math.min(this.items.length,
            Math.ceil((this.scrollTop + this.containerHeight) / itemHeight) + buffer
        );

        // Only update if range changed
        if (start !== this.visibleRange.start || end !== this.visibleRange.end) {
            this.visibleRange = { start, end };
        }
    }

    /**
     * Render visible items using item recycling
     */
    renderVisibleItems() {
        const { start, end } = this.visibleRange;
        const itemsToRender = this.items.slice(start, end);

        // Remove items that are no longer visible
        const itemsToRemove = [];
        this.activeItems.forEach((element, index) => {
            if (index < start || index >= end) {
                itemsToRemove.push(index);
            }
        });

        itemsToRemove.forEach(index => {
            const element = this.activeItems.get(index);
            this.recycleItem(element);
            this.activeItems.delete(index);
        });

        // Render visible items
        itemsToRender.forEach((item, index) => {
            const actualIndex = start + index;
            if (!this.activeItems.has(actualIndex)) {
                const element = this.getItemElement(actualIndex);
                this.activeItems.set(actualIndex, element);
                this.viewport.appendChild(element);
            }

            // Update position
            const element = this.activeItems.get(actualIndex);
            const top = this.getItemTop(actualIndex);
            element.style.transform = `translateY(${top}px)`;
        });
    }

    /**
     * Get or create an item element
     * @param {number} index - Item index
     * @returns {HTMLElement} Item element
     */
    getItemElement(index) {
        const item = this.items[index];

        // Try to reuse from pool
        let element = this.itemPool.get(item.type || 'default');
        if (element) {
            this.itemPool.delete(item.type || 'default');
            this.resetItem(element);
        } else {
            element = this.createItemElement(item, index);
        }

        // Mark as active
        element._virtualIndex = index;
        element.style.position = 'absolute';
        element.style.width = '100%';

        return element;
    }

    /**
     * Recycle an item element back to the pool
     * @param {HTMLElement} element - Element to recycle
     */
    recycleItem(element) {
        // Remove from DOM
        if (element.parentNode) {
            element.parentNode.removeChild(element);
        }

        // Reset element
        this.resetItem(element);

        // Add to pool
        const itemType = element._itemType || 'default';
        this.itemPool.set(itemType, element);
    }

    /**
     * Reset an item element for reuse
     * @param {HTMLElement} element - Element to reset
     */
    resetItem(element) {
        element.style.transform = '';
        element._virtualIndex = null;
        // Reset any other item-specific state
    }

    /**
     * Get top position for an item
     * @param {number} index - Item index
     * @returns {number} Top position
     */
    getItemTop(index) {
        let top = 0;
        for (let i = 0; i < index; i++) {
            top += this.getItemHeight(i);
        }
        return top;
    }

    /**
     * Set items data
     * @param {Array} items - Array of items to display
     */
    setItems(items) {
        this.items = items;
        this.updateTotalHeight();
        this.updateVisibleRange();
        this.renderVisibleItems();
    }

    /**
     * Schedule an update using requestAnimationFrame
     */
    scheduleUpdate() {
        if (this.animationFrame) {
            cancelAnimationFrame(this.animationFrame);
        }

        this.animationFrame = requestAnimationFrame(() => {
            this.updateVisibleRange();
            this.renderVisibleItems();
        });
    }

    /**
     * Scroll to a specific item
     * @param {number} index - Item index to scroll to
     * @param {Object} options - Scroll options
     */
    scrollToItem(index, options = {}) {
        const top = this.getItemTop(index);

        this.container.scrollTo({
            top,
            behavior: options.smooth !== false ? 'smooth' : 'auto'
        });
    }

    /**
     * Get item at a specific position
     * @param {number} y - Y position
     * @returns {number} Item index
     */
    getItemAtPosition(y) {
        let cumulativeHeight = 0;
        for (let i = 0; i < this.items.length; i++) {
            cumulativeHeight += this.getItemHeight(i);
            if (y < cumulativeHeight) {
                return i;
            }
        }
        return this.items.length - 1;
    }

    /**
     * Callback when an item becomes visible
     * @param {HTMLElement} element - Visible element
     */
    onItemVisible(element) {
        // Override in subclass for custom behavior
    }

    /**
     * Callback when an item becomes invisible
     * @param {HTMLElement} element - Invisible element
     */
    onItemInvisible(element) {
        // Override in subclass for custom behavior
    }

    /**
     * Create item element (to be overridden by subclass)
     * @param {Object} item - Item data
     * @param {number} index - Item index
     * @returns {HTMLElement} Created element
     */
    createItemElement(item, index) {
        const element = document.createElement('div');
        element.textContent = `Item ${index}`;
        element.style.height = `${this.options.itemHeight}px`;
        element.style.border = '1px solid #ccc';
        element.style.padding = '10px';
        return element;
    }

    /**
     * Destroy the virtual scroller and clean up resources
     */
    destroy() {
        // Cancel animation frames
        if (this.animationFrame) {
            cancelAnimationFrame(this.animationFrame);
        }

        // Clear timeouts
        clearTimeout(this.scrollTimeout);
        clearTimeout(this.resizeTimeout);

        // Disconnect intersection observer
        if (this.intersectionObserver) {
            this.intersectionObserver.disconnect();
        }

        // Clear item pools
        this.itemPool.clear();
        this.activeItems.clear();

        // Remove event listeners
        this.container.removeEventListener('scroll', this.handleScroll);
        window.removeEventListener('resize', this.handleResize);

        // Clear references
        this.container = null;
        this.viewport = null;
        this.spacer = null;
    }
}

module.exports = VirtualScroller;

