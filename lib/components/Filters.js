const React = require('react');

function Filters({ onSearchChange, onLocationChange }) {
    return React.createElement(
        'div',
        { className: 'filters' },
        React.createElement('input', {
            placeholder: 'Search shows',
            onChange: e => onSearchChange && onSearchChange(e.target.value)
        }),
        React.createElement(
            'select',
            {
                onChange: e => onLocationChange && onLocationChange(e.target.value)
            },
            React.createElement('option', { value: '' }, 'All Locations'),
            React.createElement('option', { value: 'Cellar' }, 'Comedy Cellar')
        )
    );
}

module.exports = Filters;
