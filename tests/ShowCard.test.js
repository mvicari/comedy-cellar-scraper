/** @jest-environment jsdom */
const React = require('react');
const { render, screen } = require('@testing-library/react');
require('@testing-library/jest-dom');
const ShowCard = require('../lib/components/ShowCard');

describe('ShowCard', () => {
    test('renders show title and time', () => {
        render(
            React.createElement(ShowCard, { title: 'Late Show', time: '11:30 pm' })
        );
        expect(screen.getByText('Late Show')).toBeInTheDocument();
        expect(screen.getByText('11:30 pm')).toBeInTheDocument();
    });
});
