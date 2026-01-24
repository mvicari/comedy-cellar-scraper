# Week 1 Task 3: Create Centralized Logger Utility

## Overview
Consolidate duplicate logger fallback pattern into reusable utility. Multiple scraper modules implement the same try-catch pattern for logger initialization.

## Success Criteria

**Functional:**
- File `utils/logger-fallback.js` created with reusable logger utility
- Logger utility handles missing logger module gracefully
- Multiple modules successfully import and use centralized utility

**Observable:**
- New file exists at `utils/logger-fallback.js`
- Modules using old pattern are identified
- Application logs work with and without logger module

**Pass/Fail:**
- ✅ PASS: Logger utility created, modules updated, no errors
- ❌ FAIL: Logger utility doesn't handle missing logger, or modules broken after update

## Pre-Implementation Verification

### Find All Modules Using Logger Fallback Pattern
```bash
# Search for duplicate logger initialization
grep -rn "let logger;" . --include="*.js" | grep -E "(catch|require)"

# Look for try-catch patterns around logger require
grep -A 5 "require.*logger" . --include="*.js" | grep -E "(try|catch)"
```

## Implementation

### Step 1: Create Centralized Logger Utility

**File:** `utils/logger-fallback.js`

**Execute:**
```bash
# Create new logger utility file
cat > utils/logger-fallback.js << 'FILEEOF'
/**
 * Centralized Logger Fallback Utility
 * 
 * Provides consistent logger initialization with graceful fallback
 * to console when the logger module is not available.
 * 
 * @module utils/logger-fallback
 */

/**
 * Get a logger instance with graceful fallback
 * @param {string} moduleName - Name of the module requesting logger
 * @returns {Object} Logger instance (winston or console-based)
 */
function getLogger(moduleName) {
    try {
        const winston = require('./logger');
        return winston.child(moduleName);
    } catch (error) {
        // Logger module not available, use console fallback
        return {
            debug: console.debug || console.log,
            info: console.info || console.log,
            warn: console.warn,
            error: console.error
        };
    }
}

module.exports = { getLogger };
FILEEOF

echo "✓ Created utils/logger-fallback.js"
```

### Step 2: Identify Modules to Update

**Execute:**
```bash
# Find all files using the old pattern
echo "Searching for modules using old logger pattern..."
grep -rl "require.*utils/logger.*child" . --include="*.js" > /tmp/logger_files.txt

# Display files to update
echo "Files using old logger pattern:"
cat /tmp/logger_files.txt
```

**Expected Files to Update:**
- `comprehensive-scraper.js`
- Any modules in `scraper/` directory
- `lib/ComedyCellarAPIClient.js` (if it has logger)

### Step 3: Update Each Module

**Pattern Replacement:**
```javascript
// OLD (duplicate pattern):
let logger;
try {
    logger = require('../utils/logger').child('ModuleName');
} catch (error) {
    logger = {
        debug: console.debug || console.log,
        info: console.info || console.log,
        warn: console.warn,
        error: console.error
    };
}

// NEW (centralized):
const { getLogger } = require('../utils/logger-fallback');
const logger = getLogger('ModuleName');
```

**Execute for comprehensive-scraper.js:**
```bash
echo "Updating comprehensive-scraper.js..."
sed -i.bak '
1,15d
s/let logger;/const { getLogger } = require('\\''\\.\/utils/logger-fallback'');/
s/logger = require('\\''\\.\/utils/logger'')\\.child(/logger = getLogger(/
' comprehensive-scraper.js

# Show changes
diff -u comprehensive-scraper.js.bak comprehensive-scraper.js | head -50

# Remove backup if correct
rm comprehensive-scraper.js.bak
echo "✓ Updated comprehensive-scraper.js"
```

**Execute for scraper modules (if needed):**
```bash
# Find and update all scraper files
for file in scraper/*.js; do
    if grep -q "let logger;" "$file" 2>/dev/null; then
        echo "Updating $file..."
        
        # Determine import path based on file location
        sed -i.bak '
s/let logger;/const { getLogger } = require('\\''\\.\/utils\/logger-fallback'');/
s/logger = require('\\''\\.\/utils\/logger'')\\.child(/logger = getLogger(/
        ' "$file"
        
        rm "$file.bak"
        echo "✓ Updated $file"
    fi
done
```

### Step 4: Verify All Updates

**Execute:**
```bash
# Verify no old patterns remain
echo "Checking for remaining old patterns..."
if grep -rl "require.*utils/logger.*child" . --include="*.js" | grep -v "logger-fallback"; then
    echo "⚠ WARNING: Old patterns still found:"
    grep -rn "require.*utils/logger.*child" . --include="*.js" | grep -v "logger-fallback"
else
    echo "✓ All old patterns removed"
fi

# Verify new utility is used
echo "Checking for new utility usage..."
if grep -rl "getLogger" . --include="*.js" | grep -v "logger-fallback"; then
    echo "✓ Centralized utility in use"
else
    echo "⚠ WARNING: New utility not imported anywhere"
fi
```

## Test Plan

### Objective
Verify centralized logger utility works and modules use it correctly.

### Prerequisites
- `utils/logger-fallback.js` created
- All target modules updated to use new utility

### Test Cases

1. **Utility File Existence**
   - **Input:** Check if utility file exists
   - **Action:** `ls -la utils/logger-fallback.js`
   - **Expected Output:** File exists with recent modification time
   - **Verify:** `ls -la` output shows file details

2. **Export Verification**
   - **Input:** Check module exports
   - **Action:** `node -e "const m = require('./utils/logger-fallback'); console.log(m)"` in project root
   - **Expected Output:** `{ getLogger: [Function: getLogger] }`
   - **Verify:** Console shows correct export structure

3. **Fallback Behavior Test**
   - **Input:** Temporarily disable logger module
   - **Action:** `mv utils/utils/logger.js utils/utils/logger.js.bak && node -e "const l = require('./utils/logger-fallback').getLogger('test'); l.info('test')" && mv utils/utils/logger.js.bak utils/utils/logger.js`
   - **Expected Output:** Logs to console instead of crashing
   - **Verify:** Console displays "test" without error

4. **Logger Child Functionality**
   - **Input:** Test that child logger still works
   - **Action:** `node -e "const l = require('./utils/logger-fallback').getLogger('parent'); const c = l.child('child'); c.info('test');"`
   - **Expected Output:** Child logger with 'child' name
   - **Verify:** No errors thrown

5. **Module Import Test**
   - **Input:** Import from updated module
   - **Action:** `node -e "const m = require('./comprehensive-scraper'); console.log(typeof m.logger)"`
   - **Expected Output:** `object` (logger instance)
   - **Verify:** Logger is properly initialized

6. **Application Startup Test**
   - **Input:** Start application
   - **Action:** `npm start` (with short timeout)
   - **Expected Output:** Application starts, logs appear with proper module names
   - **Verify:** Server starts on port 3000, no startup errors

### Success Criteria
ALL test cases pass:
- ✅ Test 1: Utility file exists
- ✅ Test 2: Export structure correct
- ✅ Test 3: Fallback to console works
- ✅ Test 4: Child logger functionality works
- ✅ Test 5: Modules import correctly
- ✅ Test 6: Application starts without errors

### How to Execute
```bash
# Run all test cases
ls -la utils/logger-fallback.js
node -e "const m = require('./utils/logger-fallback'); console.log(m)"
mv utils/utils/logger.js utils/utils/logger.js.bak && node -e "const l = require('./utils/logger-fallback').getLogger('test'); l.info('test')" && mv utils/utils/logger.js.bak utils/utils/logger.js
node -e "const l = require('./utils/logger-fallback').getLogger('parent'); const c = l.child('child'); c.info('test');"
node -e "const m = require('./comprehensive-scraper'); console.log(typeof m.logger)"
timeout 5 npm start &
sleep 3
kill %1 2>/dev/null
```

## Execution & Evidence Requirements

| Phase | Action | Required Evidence |
|-------|--------|-------------------|
| **Pre-Check** | List files using old logger pattern | Screenshot of grep output |
| **Creation** | Create utility file | Screenshot of file creation |
| **Updates** | Show module updates | Diff screenshots for each file changed |
| **Verification** | Run all test cases | Terminal output for each test |
| **App Start** | Start application | Screenshot of server startup |
| **Fallback Test** | Test without logger module | Console output showing console logging |

## Expected Output

### Utility Creation:
```bash
$ cat > utils/logger-fallback.js << 'FILEEOF'
...
✓ Created utils/logger-fallback.js
```

### Module Updates:
```bash
$ grep -rl "require.*utils/logger.*child" . --include="*.js"
comprehensive-scraper.js:12:let logger;
comprehensive-scraper.js:13:    logger = require('../utils/logger').child('Scraper');
scraper/time.js:15:let logger;
scraper/time.js:16:    logger = require('../utils/logger').child('Time');
...
```

### After Updates:
```bash
$ grep -rl "getLogger" . --include="*.js" | head -5
comprehensive-scraper.js:12:const { getLogger } = require('../utils/logger-fallback');
comprehensive-scraper.js:13:const logger = getLogger('Scraper');
scraper/time.js:15:const { getLogger } = require('../utils/logger-fallback');
scraper/time.js:16:const logger = getLogger('Time');
```

### Verification:
```bash
$ grep -rl "require.*utils/logger.*child" . --include="*.js" | grep -v "logger-fallback"
$ echo $?  # Exit code 1 (no matches)
✓ All old patterns removed
```

## Regression Test

**Execute:**
```bash
# Ensure existing functionality still works
npm test
```

**Expected:** All 42 existing tests pass

**Evidence Required:** Full test output showing all tests passing

## Rollback Plan

If issues occur:
```bash
# Restore original files from git
git checkout comprehensive-scraper.js
git checkout scraper/*.js

# Remove new utility
rm utils/logger-fallback.js

# Verify rollback
git status
```

## Estimated Time

- **Implementation:** 20 minutes (depends on number of modules to update)
- **Verification:** 10 minutes
- **Total:** 30 minutes

## Dependencies

None (standalone task)

## Notes

- This follows DRY principle by eliminating code duplication
- The fallback pattern was duplicated across multiple scraper modules
- Centralizing makes it easier to change logging behavior globally
- Preserve existing functionality (winston child loggers, console fallback)
- Verify all modules are updated to avoid partial adoption
