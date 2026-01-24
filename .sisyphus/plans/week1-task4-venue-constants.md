# Week 1 Task 4: Create Shared Venue Constants

## Overview
Consolidate duplicate venue code mapping between `scraper/parsing.js` (getVenueCode) and `public/AutoComplete.js` (friendlyVenueLabel) into shared constants file.

## Success Criteria

**Functional:**
- File `constants/venues.js` created with venue codes and friendly names
- Duplicate code removed from `scraper/parsing.js` and `public/AutoComplete.js`
- Both files import and use shared constants

**Observable:**
- New constants file exists with VENUE_CODES and VENUE_FRIENDLY_NAMES
- grep shows no duplicate venue code mapping in scraper or frontend
- Application runs correctly

**Pass/Fail:**
- ✅ PASS: Venue constants created, duplicates removed, app works
- ❌ FAIL: Venue constants not used, or app broken after changes

## Pre-Implementation Verification

### Examine Existing Venue Code Patterns
```bash
# Check venue code function in parsing.js
grep -A 20 "function getVenueCode" scraper/parsing.js

# Check venue label function in AutoComplete.js
grep -A 20 "function friendlyVenueLabel" public/AutoComplete.js

# Look for any other venue code usages
grep -rn "macdougal\|village\|fbpc\|fat.*pussycat" . --include="*.js" | grep -v "node_modules" | head -20
```

## Implementation

### Step 1: Create Shared Venue Constants

**File:** `constants/venues.js`

**Execute:**
```bash
cat > constants/venues.js << 'FILEEOF'
/**
 * Shared Venue Constants
 * 
 * Centralizes venue code mappings to eliminate duplication
 * between scraper (parsing.js) and frontend (AutoComplete.js)
 * 
 * @module constants/venues
 */

/**
 * Venue codes used internally
 */
const VENUE_CODES = {
    MACDOUGAL: 'macdougal',
    VILLAGE: 'village',
    FAT_BLACK_PUSSYCAT: 'fbpc',
    COMEDY_CELLAR_MACDOUGAL: 'macdougal',
    COMEDY_CELLAR_VILLAGE: 'village',
    COMEDY_CELLAR_FBPC: 'fbpc'
};

/**
 * Friendly venue names for display
 */
const VENUE_FRIENDLY_NAMES = {
    [VENUE_CODES.MACDOUGAL]: 'Comedy Cellar (MacDougal St)',
    [VENUE_CODES.VILLAGE]: 'Village Underground',
    [VENUE_CODES.FAT_BLACK_PUSSYCAT]: 'Fat Black Pussycat',
    [VENUE_CODES.COMEDY_CELLAR_MACDOUGAL]: 'Comedy Cellar (MacDougal St)',
    [VENUE_CODES.COMEDY_CELLAR_VILLAGE]: 'Village Underground',
    [VENUE_CODES.COMEDY_CELLAR_FBPC]: 'Fat Black Pussycat'
};

/**
 * Convert venue name to code
 * @param {string} venueName - Friendly venue name
 * @returns {string} Venue code
 */
function getVenueCode(venueName) {
    if (!venueName) return null;
    
    const lowerName = venueName.toLowerCase();
    
    if (lowerName.includes('macdougal')) return VENUE_CODES.MACDOUGAL;
    if (lowerName.includes('village')) return VENUE_CODES.VILLAGE;
    if (lowerName.includes('pussycat') || lowerName.includes('fat')) return VENUE_CODES.FAT_BLACK_PUSSYCAT;
    
    return VENUE_CODES.MACDOUGAL; // Default
}

/**
 * Get friendly name for venue code
 * @param {string} venueCode - Internal venue code
 * @returns {string} Friendly venue name
 */
function getVenueFriendlyName(venueCode) {
    if (!venueCode) return 'Unknown';
    
    const lowerCode = venueCode.toLowerCase();
    
    for (const [code, name] of Object.entries(VENUE_FRIENDLY_NAMES)) {
        if (code === lowerCode) return name;
    }
    
    return 'Unknown Venue';
}

module.exports = {
    VENUE_CODES,
    VENUE_FRIENDLY_NAMES,
    getVenueCode,
    getVenueFriendlyName
};
FILEEOF

echo "✓ Created constants/venues.js"
```

### Step 2: Update scraper/parsing.js

**Execute:**
```bash
# Remove duplicate getVenueCode function and import shared constants
sed -i.bak '
/\/\/ Venue code helpers/,c
const { VENUE_CODES, getVenueCode } = require('\''\\.\/constants\/venues'');
' scraper/parsing.js

# Verify changes
diff -u scraper/parsing.js.bak scraper/parsing.js | head -80

# Clean up backup if correct
rm scraper/parsing.js.bak
echo "✓ Updated scraper/parsing.js"
```

### Step 3: Update public/AutoComplete.js

**Execute:**
```bash
# Remove duplicate friendlyVenueLabel function and import shared constants
sed -i.bak '
/\/\/ Venue name mapping/,c
const { VENUE_FRIENDLY_NAMES, getVenueFriendlyName } = require('\''\\.\/constants\/venues'');
' public/AutoComplete.js

# Verify changes
diff -u public/AutoComplete.js.bak public/AutoComplete.js | head -80

# Clean up backup if correct
rm public/AutoComplete.js.bak
echo "✓ Updated public/AutoComplete.js"
```

### Step 4: Verify No Other Duplicates

**Execute:**
```bash
# Search for remaining venue code mappings
echo "Checking for remaining venue code duplications..."
if grep -rn "function.*venue.*code\|function.*friendly.*venue" . --include="*.js" | grep -v "node_modules\|constants/venues" | grep -v "test"; then
    echo "⚠ WARNING: Found remaining venue code duplications:"
    grep -rn "function.*venue.*code\|function.*friendly.*venue" . --include="*.js" | grep -v "node_modules\|constants/venues" | grep -v "test"
else
    echo "✓ No remaining duplications found"
fi
```

## Test Plan

### Objective
Verify venue constants work correctly and duplicates are removed.

### Prerequisites
- `constants/venues.js` created
- `scraper/parsing.js` updated to import constants
- `public/AutoComplete.js` updated to import constants

### Test Cases

1. **Constants File Existence**
   - **Input:** Check if file exists
   - **Action:** `cat constants/venues.js`
   - **Expected Output:** File contains VENUE_CODES, VENUE_FRIENDLY_NAMES, getVenueCode, getVenueFriendlyName
   - **Verify:** File content matches expectations

2. **getVenueCode Function**
   - **Input:** `node -e "const { getVenueCode } = require('./constants/venues'); console.log(getVenueCode('Comedy Cellar (MacDougal St)'));"`
   - **Expected Output:** `'macdougal'`
   - **Verify:** Console shows 'macdougal'
   
3. **getVenueCode Edge Cases**
   - **Input:** `node -e "const { getVenueCode } = require('./constants/venues'); console.log(getVenueCode('Village Underground')); console.log(getVenueCode('unknown')); console.log(getVenueCode(null));"`
   - **Expected Output:** `'village'`, `'macdougal'` (default), `null`
   - **Verify:** All edge cases handled correctly

4. **getVenueFriendlyName Function**
   - **Input:** `node -e "const { getVenueFriendlyName } = require('./constants/venues'); console.log(getVenueFriendlyName('macdougal')); console.log(getVenueFriendlyName('village')); console.log(getVenueFriendlyName('fbpc'));"`
   - **Expected Output:** 'Comedy Cellar (MacDougal St)', 'Village Underground', 'Fat Black Pussycat'
   - **Verify:** All friendly names return correctly

5. **Scraper Import Test**
   - **Input:** `node -e "const p = require('./scraper/parsing'); console.log(typeof p.getVenueCode === 'function');"`
   - **Expected Output:** `'function'`
   - **Verify:** Function exists and is callable

6. **Frontend Import Test**
   - **Input:** `node -e "const a = require('./public/AutoComplete'); console.log(typeof a.friendlyVenueLabel === 'function');"`
   - **Expected Output:** `'function'`
   - **Verify:** Function exists and is callable

7. **No Duplicate Code**
   - **Input:** Search for remaining duplicates
   - **Action:** `grep -rn "getVenueCode\|friendlyVenueLabel" scraper/parsing.js public/AutoComplete.js`
   - **Expected Output:** No results (only constants file)
   - **Verify:** `echo $?` returns 1 (no matches)

8. **Application Integration Test**
   - **Input:** Start scraper with venue data
   - **Action:** `node comprehensive-scraper.js` (with test output)
   - **Expected Output:** No errors related to venue codes
   - **Verify:** Scraper runs successfully

### Success Criteria
ALL test cases pass:
- ✅ Test 1: Constants file exists with all exports
- ✅ Test 2: getVenueCode returns correct codes
- ✅ Test 3: getVenueCode handles edge cases
- ✅ Test 4: getVenueFriendlyName returns correct names
- ✅ Test 5: Scraper imports and uses new constants
- ✅ Test 6: Frontend imports and uses new constants
- ✅ Test 7: No duplicate code remains in scraper/frontend
- ✅ Test 8: Application runs without venue code errors

### How to Execute
```bash
# Run all test cases
cat constants/venues.js
node -e "const { getVenueCode } = require('./constants/venues'); console.log(getVenueCode('Comedy Cellar (MacDougal St)')); console.log(getVenueCode('Village Underground')); console.log(getVenueCode(null));"
node -e "const { getVenueFriendlyName } = require('./constants/venues'); console.log(getVenueFriendlyName('macdougal')); console.log(getVenueFriendlyName('village')); console.log(getVenueFriendlyName('fbpc'));"
node -e "const p = require('./scraper/parsing'); console.log(typeof p.getVenueCode === 'function');"
node -e "const a = require('./public/AutoComplete'); console.log(typeof a.friendlyVenueLabel === 'function');"
grep -rn "getVenueCode\|friendlyVenueLabel" scraper/parsing.js public/AutoComplete.js
```

## Execution & Evidence Requirements

| Phase | Action | Required Evidence |
|-------|--------|-------------------|
| **Pre-Check** | Display existing venue code | Screenshot of grep showing duplicate patterns |
| **Creation** | Create constants file | Screenshot of file creation |
| **Scraper Update** | Update parsing.js | Diff screenshot showing function removal and import addition |
| **Frontend Update** | Update AutoComplete.js | Diff screenshot showing function removal and import addition |
| **Verification** | Run test cases | Terminal output for each test |
| **App Test** | Run scraper | Screenshot of successful scraper execution |

## Expected Output

### Constants File:
```javascript
const VENUE_CODES = {
    MACDOUGAL: 'macdougal',
    VILLAGE: 'village',
    FAT_BLACK_PUSSYCAT: 'fbpc',
    ...
};

module.exports = {
    VENUE_CODES,
    VENUE_FRIENDLY_NAMES,
    getVenueCode,
    getVenueFriendlyName
};
```

### Scraper Update:
```bash
$ git diff scraper/parsing.js | head -30
-// Venue code helpers
-function getVenueCode(venueName) { ... }
+const { VENUE_CODES, getVenueCode } = require('../constants/venues');
```

### Verification:
```bash
$ node -e "const { getVenueCode } = require('./constants/venues'); console.log(getVenueCode('Comedy Cellar (MacDougal St)'));"
macdougal

$ grep -rn "getVenueCode\|friendlyVenueLabel" scraper/parsing.js public/AutoComplete.js
constants/venues.js:12:function getVenueCode(venueName) {
constants/venues.js:26:function getVenueFriendlyName(venueCode) {
```

## Regression Test

**Execute:**
```bash
# Ensure existing functionality still works
npm test

# Test actual venue code mapping
node -e "const { getVenueCode } = require('./constants/venues'); console.log(getVenueCode('Village Underground'));"
```

**Expected:**
- All 42 existing tests pass
- Venue code functions return correct values

**Evidence Required:** Full test output, venue function test results

## Rollback Plan

If issues occur:
```bash
# Restore original files
git checkout scraper/parsing.js
git checkout public/AutoComplete.js

# Remove constants file
rm constants/venues.js

# Verify rollback
git status
```

## Estimated Time

- **Implementation:** 25 minutes
- **Verification:** 15 minutes
- **Total:** 40 minutes

## Dependencies

None (standalone task)

## Notes

- This eliminates duplication of venue code mapping logic
- Centralizes venue data for easier maintenance
- Makes it easier to add new venues in the future
- Single source of truth for venue codes
- Consider adding venue metadata (address, capacity, website) in future
