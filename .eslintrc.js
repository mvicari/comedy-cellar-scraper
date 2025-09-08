module.exports = {
    env: {
        browser: true,
        commonjs: true,
        es2021: true,
        node: true,
        jest: true
    },
    extends: [
        'standard',
        'plugin:react/recommended',
        'plugin:react-hooks/recommended'
    ],
    parserOptions: {
        ecmaVersion: 12
    },
    plugins: [
        'react',
        'react-hooks'
    ],
    rules: {
        // Allow async-await
        'generator-star-spacing': 'off',
        // Allow debugger during development
        'no-debugger': process.env.NODE_ENV === 'production' ? 'error' : 'warn',
        // Indent with 4 spaces
        'indent': ['error', 4],
        // Allow semicolons
        'semi': ['error', 'always'],
        // Allow unused vars with underscore prefix
        'no-unused-vars': ['error', { 
            'argsIgnorePattern': '^_',
            'varsIgnorePattern': '^_'
        }],
        // Warn on console.log
        'no-console': ['warn', { 
            allow: ['warn', 'error', 'info', 'debug'] 
        }],
        // Max line length
        'max-len': ['warn', { 
            code: 120,
            ignoreComments: true,
            ignoreStrings: true,
            ignoreTemplateLiterals: true
        }],
        // Require space before function parenthesis
        'space-before-function-paren': ['error', {
            anonymous: 'always',
            named: 'never',
            asyncArrow: 'always'
        }],
        // Allow multiple spaces for alignment
        'no-multi-spaces': ['error', {
            ignoreEOLComments: true,
            exceptions: {
                'Property': true,
                'VariableDeclarator': true
            }
        }],
        // Disable prop-types requirement for React components
        'react/prop-types': 'off'
    },
    settings: {
        react: {
            version: 'detect'
        }
    },
    globals: {
        // Browser globals
        'Show': 'readonly',
        'APIClient': 'readonly',
        'Analytics': 'readonly',
        'LineupCache': 'readonly',
        'ShowSearch': 'readonly',
        'VirtualScroller': 'readonly',
        'WebSocketClient': 'readonly',
        'AutoComplete': 'readonly',
        'Fuse': 'readonly'
    }
};
