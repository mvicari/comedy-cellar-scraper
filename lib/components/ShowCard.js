const React = require('react');

function ShowCard({ title, time }) {
    return React.createElement(
        'div',
        { className: 'show-card' },
        React.createElement('h3', null, title),
        time ? React.createElement('p', null, time) : null
    );
}

module.exports = ShowCard;
