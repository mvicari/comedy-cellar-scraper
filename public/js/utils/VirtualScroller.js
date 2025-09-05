/**
 * VirtualScroller - Efficient rendering of large lists
 */
class VirtualScroller {
    constructor(container, options = {}) {
        this.container = container;
        this.options = {
            itemHeight: 200,
            buffer: 5,
            threshold: 100,
            ...options
        };
        
        this.items = [];
        this.visibleRange = { start: 0, end: 0 };
        this.scrollTop = 0;
        this.containerHeight = 0;
        this.totalHeight = 0;
        
        this.init();
    }

    /**
     * Initialize virtual scroller
     */
    init() {
        this.setupContainer();
        this.setupScrollListener();
        this.setupResizeListener();
        this.updateDimensions();
    }

    /**
     * Setup container styles
     */
    setupContainer() {
        this.container.style.position = 'relative';
        this.container.style.overflow = 'auto';
        this.container.style.height = '100%';
        
        // Create viewport
        this.viewport = document.createElement('div');
        this.viewport.style.position = 'relative';
        this.viewport.style.height = '100%';
        this.container.appendChild(this.viewport);
        
        // Create spacer for total height
        this.spacer = document.createElement('div');
        this.spacer.style.position = 'absolute';
        this.spacer.style.top = '0';
        this.spacer.style.left = '0';
        this.spacer.style.right = '0';
        this.spacer.style.pointerEvents = 'none';
        this.viewport.appendChild(this.spacer);
        
        // Create items container
        this.itemsContainer = document.createElement('div');
        this.itemsContainer.style.position = 'relative';
        this.viewport.appendChild(this.itemsContainer);
    }

    /**
     * Setup scroll listener
     */
    setupScrollListener() {
        this.container.addEventListener('scroll', () => {
            this.handleScroll();
        });
    }

    /**
     * Setup resize listener
     */
    setupResizeListener() {
        const resizeObserver = new ResizeObserver(() => {
            this.updateDimensions();
            this.updateVisibleRange();
            this.render();
        });
        
        resizeObserver.observe(this.container);
    }

    /**
     * Handle scroll events
     */
    handleScroll() {
        this.scrollTop = this.container.scrollTop;
        this.updateVisibleRange();
        this.render();
    }

    /**
     * Update container dimensions
     */
    updateDimensions() {
        this.containerHeight = this.container.clientHeight;
        this.totalHeight = this.items.length * this.options.itemHeight;
        this.spacer.style.height = this.totalHeight + 'px';
    }

    /**
     * Update visible range based on scroll position
     */
    updateVisibleRange() {
        const start = Math.floor(this.scrollTop / this.options.itemHeight);
        const end = Math.min(
            start + Math.ceil(this.containerHeight / this.options.itemHeight) + this.options.buffer,
            this.items.length
        );
        
        this.visibleRange = {
            start: Math.max(0, start - this.options.buffer),
            end: end
        };
    }

    /**
     * Set items to display
     */
    setItems(items) {
        this.items = items;
        this.updateDimensions();
        this.updateVisibleRange();
        this.render();
    }

    /**
     * Add items
     */
    addItems(items) {
        this.items.push(...items);
        this.updateDimensions();
        this.updateVisibleRange();
        this.render();
    }

    /**
     * Remove items
     */
    removeItems(predicate) {
        this.items = this.items.filter(predicate);
        this.updateDimensions();
        this.updateVisibleRange();
        this.render();
    }

    /**
     * Update item
     */
    updateItem(index, item) {
        if (index >= 0 && index < this.items.length) {
            this.items[index] = item;
            this.render();
        }
    }

    /**
     * Render visible items
     */
    render() {
        // Clear existing items
        this.itemsContainer.innerHTML = '';
        
        // Create visible items
        for (let i = this.visibleRange.start; i < this.visibleRange.end; i++) {
            if (i >= this.items.length) break;
            
            const item = this.items[i];
            const element = this.createItemElement(item, i);
            
            // Position element
            element.style.position = 'absolute';
            element.style.top = (i * this.options.itemHeight) + 'px';
            element.style.left = '0';
            element.style.right = '0';
            element.style.height = this.options.itemHeight + 'px';
            
            this.itemsContainer.appendChild(element);
        }
    }

    /**
     * Create item element (to be overridden)
     */
    createItemElement(item, index) {
        const element = document.createElement('div');
        element.className = 'virtual-item';
        element.textContent = `Item ${index}: ${JSON.stringify(item)}`;
        return element;
    }

    /**
     * Scroll to item
     */
    scrollToItem(index) {
        if (index >= 0 && index < this.items.length) {
            const scrollTop = index * this.options.itemHeight;
            this.container.scrollTop = scrollTop;
        }
    }

    /**
     * Scroll to top
     */
    scrollToTop() {
        this.container.scrollTop = 0;
    }

    /**
     * Scroll to bottom
     */
    scrollToBottom() {
        this.container.scrollTop = this.totalHeight;
    }

    /**
     * Get visible items
     */
    getVisibleItems() {
        return this.items.slice(this.visibleRange.start, this.visibleRange.end);
    }

    /**
     * Get item at position
     */
    getItemAt(scrollTop) {
        const index = Math.floor(scrollTop / this.options.itemHeight);
        return index >= 0 && index < this.items.length ? this.items[index] : null;
    }

    /**
     * Get scroll position for item
     */
    getScrollPositionForItem(index) {
        return index * this.options.itemHeight;
    }

    /**
     * Update item height
     */
    updateItemHeight(height) {
        this.options.itemHeight = height;
        this.updateDimensions();
        this.updateVisibleRange();
        this.render();
    }

    /**
     * Get statistics
     */
    getStats() {
        return {
            totalItems: this.items.length,
            visibleItems: this.visibleRange.end - this.visibleRange.start,
            scrollTop: this.scrollTop,
            containerHeight: this.containerHeight,
            totalHeight: this.totalHeight,
            visibleRange: this.visibleRange
        };
    }

    /**
     * Destroy virtual scroller
     */
    destroy() {
        this.container.removeEventListener('scroll', this.handleScroll);
        this.container.innerHTML = '';
    }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = VirtualScroller;
}


