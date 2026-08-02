const AutoComplete = require('../../public/AutoComplete');

class FakeNode {
    constructor(tagName, text = '') {
        this.tagName = tagName.toUpperCase();
        this.children = [];
        this.attributes = {};
        this.style = {};
        this._text = text;
    }

    appendChild(child) {
        this.children.push(child);
        return child;
    }

    addEventListener() {}

    setAttribute(name, value) {
        this.attributes[name] = value;
    }

    set textContent(value) {
        this._text = String(value);
        this.children = [];
    }

    get textContent() {
        return this._text + this.children.map(child => child.textContent).join('');
    }
}

describe('AutoComplete suggestion rendering', () => {
    beforeEach(() => {
        global.document = {
            createElement: jest.fn(tagName => new FakeNode(tagName)),
            createTextNode: jest.fn(text => new FakeNode('#text', String(text)))
        };
    });

    afterEach(() => {
        delete global.document;
    });

    test('renders hostile upstream text as inert text nodes with explicit marks', () => {
        const autocomplete = Object.create(AutoComplete.prototype);
        autocomplete.dropdown = new FakeNode('div');
        autocomplete.searchInput = { value: 'img' };
        autocomplete.positionDropdown = jest.fn();
        autocomplete.suggestions = [{
            text: '<img src=x onerror="globalThis.compromised=true">',
            type: 'comedian',
            category: '<script>alert(1)</script>',
            shows: [{ venue: '<svg onload=alert(1)>', date: '2026-08-02' }]
        }];

        autocomplete.renderSuggestions();

        const createdTags = document.createElement.mock.calls.map(call => call[0]);
        expect(createdTags).toEqual(['div', 'div', 'div', 'div', 'mark', 'div']);
        expect(createdTags).not.toContain('img');
        expect(createdTags).not.toContain('script');
        expect(createdTags).not.toContain('svg');
        expect(autocomplete.dropdown.textContent).toContain('<img src=x onerror="globalThis.compromised=true">');
        expect(autocomplete.dropdown.textContent).toContain('<script>alert(1)</script>');
        expect(autocomplete.dropdown.textContent).toContain('<svg onload=alert(1)>');
        expect(globalThis.compromised).toBeUndefined();
    });

    test('treats regular-expression characters in the query literally', () => {
        const autocomplete = Object.create(AutoComplete.prototype);
        const container = new FakeNode('div');

        autocomplete.appendHighlightedText(container, 'Headliner [A-Z]+ tonight', '[A-Z]+');

        expect(container.textContent).toBe('Headliner [A-Z]+ tonight');
        expect(container.children.map(child => child.tagName)).toEqual(['#TEXT', 'MARK', '#TEXT']);
        expect(container.children[1].textContent).toBe('[A-Z]+');
    });
});
