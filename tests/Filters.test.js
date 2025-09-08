/** @jest-environment jsdom */
const React = require('react');
const { render, screen, fireEvent } = require('@testing-library/react');
require('@testing-library/jest-dom');
const Filters = require('../lib/components/Filters');

describe('Filters', () => {
    test('calls handlers when inputs change', () => {
        const onSearchChange = jest.fn();
        const onLocationChange = jest.fn();
        render(
            React.createElement(Filters, {
                onSearchChange,
                onLocationChange
            })
        );
        fireEvent.change(screen.getByPlaceholderText('Search shows'), {
            target: { value: 'comedy' }
        });
        expect(onSearchChange).toHaveBeenCalledWith('comedy');
        fireEvent.change(screen.getByRole('combobox'), {
            target: { value: 'Cellar' }
        });
        expect(onLocationChange).toHaveBeenCalledWith('Cellar');
    });
});
