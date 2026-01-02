# ESLint 9 Migration Plan

## Current Status
- **Current Version**: ESLint 8.57.1
- **Target Version**: ESLint 9.x
- **Config Format**: Legacy (.eslintrc.js)
- **Target Format**: Flat Config (eslint.config.js)

## Breaking Changes in ESLint 9

### 1. Flat Config is Now Default
- `.eslintrc.js` format is deprecated
- New `eslint.config.js` format is required
- All config must be migrated to flat config

### 2. Plugin Import Changes
- Plugins must be explicitly imported
- `extends` is replaced with spread operator
- `eslint-plugin-promise` may need updating to v7.2.1

### 3. Removed/Deprecated Rules
- Some formatting rules removed (use Prettier instead)
- `eslint-config-standard` may need updates

## Migration Steps

### Step 1: Update ESLint and Plugins
```bash
npm install --save-dev eslint@9 \
  eslint-plugin-promise@7 \
  @eslint/js \
  eslint-config-standard@latest
```

### Step 2: Create New Flat Config
Create `eslint.config.js` with equivalent configuration:

```javascript
const js = require('@eslint/js');
const globals = require('globals');

module.exports = [
    // Base ESLint recommended rules
    js.configs.recommended,

    // Global configuration
    {
        languageOptions: {
            ecmaVersion: 12,
            sourceType: 'commonjs',
            globals: {
                ...globals.browser,
                ...globals.node,
                ...globals.es2021,
                ...globals.jest,
                // Custom browser globals
                Show: 'readonly',
                APIClient: 'readonly',
                Analytics: 'readonly',
                LineupCache: 'readonly',
                ShowSearch: 'readonly',
                VirtualScroller: 'readonly',
                WebSocketClient: 'readonly',
                AutoComplete: 'readonly',
                Fuse: 'readonly'
            }
        },

        rules: {
            // Generator functions
            'generator-star-spacing': 'off',

            // Debugger
            'no-debugger': process.env.NODE_ENV === 'production' ? 'error' : 'warn',

            // Indentation - 4 spaces
            indent: ['error', 4],

            // Semicolons required
            semi: ['error', 'always'],

            // Unused vars with underscore prefix
            'no-unused-vars': ['error', {
                argsIgnorePattern: '^_',
                varsIgnorePattern: '^_'
            }],

            // Console usage
            'no-console': ['warn', {
                allow: ['warn', 'error', 'info', 'debug', 'log']
            }],

            // Max line length
            'max-len': ['warn', {
                code: 120,
                ignoreComments: true,
                ignoreStrings: true,
                ignoreTemplateLiterals: true
            }],

            // Function parenthesis spacing
            'space-before-function-paren': ['error', {
                anonymous: 'always',
                named: 'never',
                asyncArrow: 'always'
            }],

            // Multi-spaces for alignment
            'no-multi-spaces': ['error', {
                ignoreEOLComments: true,
                exceptions: {
                    Property: true,
                    VariableDeclarator: true
                }
            }]
        }
    },

    // Ignore patterns
    {
        ignores: [
            'node_modules/**',
            'dist/**',
            'coverage/**',
            'logs/**',
            'data/**',
            '*.min.js'
        ]
    }
];
```

### Step 3: Update .eslintignore
ESLint 9 uses `ignores` in the config instead of `.eslintignore`.
The ignore patterns above replace `.eslintignore`.

### Step 4: Test Configuration
```bash
# Test linting
npm run lint

# Fix auto-fixable issues
npm run lint:fix

# Check for any breaking changes
npx eslint . --debug
```

### Step 5: Remove Old Files
```bash
rm .eslintrc.js
rm .eslintignore  # If exists
```

## Potential Issues

### Issue 1: eslint-config-standard Compatibility
- **Problem**: Standard config may not be fully compatible with ESLint 9 flat config
- **Solution**: May need to manually replicate standard rules or wait for official flat config support

### Issue 2: Plugin Import Errors
- **Problem**: Plugins need explicit imports in flat config
- **Solution**: Install and import required plugins directly

### Issue 3: Rule Changes
- **Problem**: Some rules may have been removed or renamed
- **Solution**: Check ESLint 9 migration guide for rule mappings

## Testing Checklist

- [ ] Install ESLint 9 and dependencies
- [ ] Create flat config file
- [ ] Run `npm run lint` - verify no errors
- [ ] Run `npm run lint:fix` - verify auto-fixes work
- [ ] Test on sample files
- [ ] Verify CI/CD pipeline compatibility
- [ ] Update CLAUDE.md documentation if needed

## Rollback Plan

If migration causes issues:
```bash
# Reinstall ESLint 8
npm install --save-dev eslint@8.57.1

# Restore .eslintrc.js from git
git checkout .eslintrc.js
```

## Timeline

**Recommendation**: Defer migration until critical
- ESLint 8 is still supported
- Flat config support in ecosystem is maturing
- Current setup works well

**When to Migrate**:
- When ESLint 8 reaches EOL
- When needed for new plugin features
- When team has bandwidth for testing

## Resources

- [ESLint 9 Migration Guide](https://eslint.org/docs/latest/use/migrate-to-9.0.0)
- [Flat Config Documentation](https://eslint.org/docs/latest/use/configure/configuration-files-new)
- [ESLint Configuration Migrator](https://eslint.org/docs/latest/use/configure/migration-guide)

## Decision

**Status**: ⏸️ DEFERRED

**Reason**:
- Current ESLint 8 setup is working correctly
- No urgent need for ESLint 9 features
- Migration requires testing time
- Ecosystem support for flat config is still evolving

**Next Review**: When ESLint 8 support ends or when a blocking issue arises
