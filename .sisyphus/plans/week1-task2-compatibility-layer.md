# Week 1 Task 2: Remove Unused Compatibility Layer

## Overview
Remove `services/ComedyCellarAPIClient.js` which is a simple re-export that adds unnecessary indirection. Update all imports to reference `lib/ComedyCellarAPIClient` directly.

## Success Criteria

**Functional:**
- File `services/ComedyCellarAPIClient.js` does not exist
- All imports reference `lib/ComedyCellarAPIClient` directly
- No `require('./services/ComedyCellarAPIClient')` patterns exist in codebase

**Observable:**
- `ls services/ComedyCellarAPIClient.js` returns "No such file or directory"
- `grep -r "services/ComedyCellarAPIClient" --include="*.js" .` returns nothing
- Application starts without errors

**Pass/Fail:**
- ✅ PASS: No imports to removed file, app runs, tests pass
- ❌ FAIL: `grep` finds imports to removed file, app throws error

## Pre-Implementation Verification

### Check Current State
```bash
# Check if compatibility layer exists
ls -la services/ComedyCellarAPIClient.js 2>&1

# Search for all imports
grep -rn "services/ComedyCellarAPIClient" --include="*.js" . --include="*.json"

# If exists, check what it contains
if [ -f "services/ComedyCellarAPIClient.js" ]; then
    cat services/ComedyCellarAPIClient.js
fi
```

## Implementation

### Step 1: Remove Compatibility Layer File

**Execute:**
```bash
# Check if file exists before removing
if [ -f "services/ComedyCellarAPIClient.js" ]; then
    echo "Removing unused compatibility layer..."
    rm services/ComedyCellarAPIClient.js
    echo "✓ Removed services/ComedyCellarAPIClient.js"
else
    echo "ℹ File does not exist - nothing to remove"
fi
```

### Step 2: Find and Update All Imports

**Execute:**
```bash
# Find all files importing from services/ComedyCellarAPIClient
grep -rl "services/ComedyCellarAPIClient" . --include="*.js" > /tmp/import_files.txt

# Display files to update
echo "Files to update:"
cat /tmp/import_files.txt

# If no files found, task is complete
if [ ! -s /tmp/import_files.txt ]; then
    echo "✓ No imports found - task complete!"
    rm /tmp/import_files.txt
fi
```

### Step 3: Update Each Import (if any found)

**Pattern:**
```javascript
// OLD (to be replaced):
const ComedyCellarAPIClient = require('./services/ComedyCellarAPIClient');

// NEW:
const ComedyCellarAPIClient = require('./lib/ComedyCellarAPIClient');
```

**Execute for each file found:**
```bash
# For each file with the old import, replace with new import
while IFS= read -r file; do
    if [ "$file" == "services/ComedyCellarAPIClient.js" ]; then
        continue  # Skip the file we're removing
    fi
    
    echo "Updating: $file"
    
    # Replace import pattern
    sed -i.bak "s|require('\\./services/ComedyCellarAPIClient')|require('\\./lib/ComedyCellarAPIClient')|g" "$file"
    
    # Show diff of changes
    diff -u "$file.bak" "$file"
    
    # Remove backup if change looks correct
    rm "$file.bak"
    
    echo "✓ Updated: $file"
done < /tmp/import_files.txt

# Cleanup
rm /tmp/import_files.txt
```

**Alternative: Manual Import List (if sed fails)**
```bash
# If automated replacement fails, manual update list:
echo "Manual updates needed for:"
cat /tmp/import_files.txt
echo ""
echo "Replace require('./services/ComedyCellarAPIClient')"
echo "With:     require('./lib/ComedyCellarAPIClient')"
```

## Test Plan

### Objective
Verify that all imports reference lib/ComedyCellarAPIClient and no broken references exist.

### Prerequisites
- File `services/ComedyCellarAPIClient.js` removed (or verified non-existent)
- All imports updated

### Test Cases

1. **File Removal Verification**
   - **Input:** Check file existence
   - **Action:** `ls services/ComedyCellarAPIClient.js 2>&1`
   - **Expected Output:** "No such file or directory"
   - **Verify:** Command returns exit code 0 with error message

2. **Import Cleanup Verification**
   - **Input:** Search for old import pattern
   - **Action:** `grep -r "services/ComedyCellarAPIClient" --include="*.js" .`
   - **Expected Output:** No results returned
   - **Verify:** `echo $?` returns 1 (no matches)

3. **New Import Verification**
   - **Input:** Search for new import pattern
   - **Action:** `grep -r "lib/ComedyCellarAPIClient" --include="*.js" .`
   - **Expected Output:** List of files using ComedyCellarAPIClient
   - **Verify:** At least test files import ComedyCellarAPIClient

4. **Application Startup Test**
   - **Input:** Start the application
   - **Action:** `node server.js` (or `npm start`)
   - **Expected Output:** Application starts without errors, no "Cannot find module" errors
   - **Verify:** Server starts, listens on port 3000

5. **Existing Tests Pass**
   - **Input:** Run test suite
   - **Action:** `npm test`
   - **Expected Output:** All 42 existing tests pass
   - **Verify:** Test output shows 42 passed, 0 failed

### Success Criteria
ALL test cases pass:
- ✅ Test 1: Compatibility layer file removed
- ✅ Test 2: No old import patterns found
- ✅ Test 3: New import pattern works
- ✅ Test 4: Application starts successfully
- ✅ Test 5: All existing tests pass

### How to Execute
```bash
# Run verification tests
ls services/ComedyCellarAPIClient.js 2>&1
grep -r "services/ComedyCellarAPIClient" --include="*.js" . && echo "FOUND OLD IMPORTS" || echo "NO OLD IMPORTS"
grep -r "lib/ComedyCellarAPIClient" --include="*.js" . | head -5

# Test application startup
timeout 5 npm start &
sleep 3
kill %1 2>/dev/null

# Run existing tests
npm test
```

## Execution & Evidence Requirements

| Phase | Action | Required Evidence |
|-------|--------|-------------------|
| **Pre-Check** | Display compatibility layer content | Screenshot of `cat services/ComedyCellarAPIClient.js` output |
| **Removal** | Delete the file | Screenshot of `rm` command or confirmation message |
| **Import Update** | Show files changed | Screenshot of grep output listing files, diff of each change |
| **Verification** | Run all test cases | Terminal output showing grep results and test execution |
| **App Start** | Verify server starts | Screenshot of `npm start` showing successful startup |
| **Test Suite** | Run npm test | Terminal output showing 42 tests passed |

## Expected Output

### File Removal:
```bash
$ ls services/ComedyCellarAPIClient.js
ls: services/ComedyCellarAPIClient.js: No such file or directory

ℹ File does not exist - nothing to remove
```

**Or if file exists:**
```bash
$ rm services/ComedyCellarAPIClient.js
✓ Removed services/ComedyCellarAPIClient.js

Files to update:
- tests/ComedyCellarAPIClient.test.js
```

### Import Update:
```bash
$ grep -r "lib/ComedyCellarAPIClient" --include="*.js" .
tests/ComedyCellarAPIClient.test.js
comprehensive-scraper.js
```

### Verification:
```bash
$ grep -r "services/ComedyCellarAPIClient" --include="*.js" .
$ echo $?
1  # No matches (exit code 1)

$ npm test
Test Suites: 7 passed, 7 total
Tests:       42 passed, 42 total
```

## Regression Test

**Execute:**
```bash
# Ensure all functionality still works
npm test

# Test API endpoint
curl http://localhost:3000/api/lineup 2>&1 | head -20
```

**Expected:**
- All 42 tests pass
- API returns valid JSON response

**Evidence Required:** Full test output, API response sample

## Rollback Plan

If issues occur:

```bash
# Restore compatibility layer if needed
git checkout HEAD -- services/ComedyCellarAPIClient.js

# Restore old imports if needed
git checkout HEAD -- <updated_files>

# Verify rollback
git status
```

## Estimated Time

- **Implementation:** 10 minutes (depends on number of imports to update)
- **Verification:** 5 minutes
- **Total:** 15 minutes

## Dependencies

None (standalone task)

## Notes

- The compatibility layer was a re-export: `module.exports = require('../lib/ComedyCellarAPIClient');`
- This added unnecessary indirection and violated DRY principle
- Direct imports from `lib/` are more explicit and easier to understand
- If automated sed replacement fails, manual update is straightforward
- This is a safe change with zero functional impact
