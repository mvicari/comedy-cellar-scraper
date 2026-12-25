// cheerio-select 2 and css-select 5 still expect domutils to re-export isTag.
module.exports = { ...require('domutils-patched'), isTag: require('domhandler').isTag };
