# Fix DigitalOcean Deployment Failure & Test Infrastructure

## Summary
Fix the `BuildJobTerminated` error in DigitalOcean App Platform caused by resource exhaustion during database index rebuilding, and ensure test infrastructure is robust.

## Root Cause Analysis

### What Happened
- **Commit 89676bf** added 6 new compound indexes to `db/schema.js`
- DigitalOcean build (`npm ci`) imports `db/config.js` → opens database → runs migrations
- SQLite attempted to rebuild 7 indexes (3 compound multi-column, 4 single-column)
- **Resource limit**: 512MB RAM + 1 vCPU container exceeded during index optimization
- Build terminated after ~15 seconds

### Why Live Site Still Works
- `.dockerignore` excludes `data/` directory from build
- Database (80KB) is runtime-only, not copied to container
- Previous successful deployment still running
- No auto-scraping on server startup

## Proposed Fixes

### 1. Immediate: Exclude Database from Docker Build

**File**: `.dockerignore`

**Changes**:
```dockerignore
# Add to existing entries
db/
db/migrations/
data/*.db
data/*.db-wal
data/*.db-shm
```

**Impact**: Prevents build-time database operations, eliminates index rebuilding during `npm ci`

---

### 2. Critical: Skip Migrations in Build Environment

**File**: `db/config.js`

**Changes**: Add build detection to prevent migrations during build:

```javascript
// Add near top after other imports
const isBuildTime = process.env.NODE_ENV === 'production' && process.env.DEPLOYMENT_MODE === 'build';

async function initializeDatabase() {
    // Skip migrations during build to prevent resource exhaustion
    if (isBuildTime) {
        console.log('Build detected - skipping database migrations and index operations');
        return true; // Return success immediately
    }

    // ... rest of existing initialization code
    if (fs.existsSync(MIGRATIONS_PATH)) {
        console.log('Running database migrations...');
        migrate(db, { migrationsFolder: MIGRATIONS_PATH });
    }

    // ...
}
```

**Impact**: Prevents migration + index rebuilding during DigitalOcean build, saving 15-30+ seconds and 100+ MB RAM

---

### 3. Recommended: Upgrade DigitalOcean Instance Size

**Current**: `apps-s-1vcpu-0.5gb` (512MB RAM, 1 vCPU)

**Issue**: Too constrained for Node.js + SQLite with indexes

**Recommended**: Upgrade to `apps-s-2vcpu-1gb` (2 vCPU, 1GB RAM)

**How**:
1. Go to DigitalOcean App Platform
2. Select app: `comedy-cellar-scraper` (ID: 597e344b-2527-4c83-ad90-5626d70afe98)
3. Click "Settings" → "Scale" tab
4. Change size to `apps-s-2vcpu-1gb`
5. Redeploy

**Impact**: 2x RAM, 2x CPU - provides comfortable headroom for build-time database operations

---

### 4. Optional: Optimize Index Strategy

**File**: `db/schema.js`

**Issue**: 6 compound indexes (especially multi-column) are expensive to rebuild

**Approach A - Conditional Index Creation** (Recommended):

```javascript
// Add before module.exports
const isBuildTime = process.env.NODE_ENV === 'production' && process.env.DEPLOYMENT_MODE === 'build';

const createIndex = (name, columns, table) => {
    // Skip expensive indexes during build
    if (isBuildTime) {
        console.log(`Skipping index '${name}' during build phase`);
        return null;
    }
    return index(name).on(...columns);
};

// Update table exports
const shows = sqliteTable('shows', {
    // ... existing fields
    }, (table) => ({
        dateLocationIdx: createIndex('idx_shows_date_location', [table.date, table.location]),
        dateLocationIdxBuild: isBuildTime ? null : createIndex('idx_shows_date_location', [table.date, table.location]),
        // ... other indexes
    })
});
```

**Approach B - Remove Redundant Indexes**:

```javascript
// Remove these 3 indexes if they duplicate functionality:
// dateIdx: index('idx_shows_date').on(table.date),
// dateAscIdx: index('idx_shows_date_asc').on(table.date),
// locationIdx: index('idx_shows_location').on(table.location),
// venueIdx: index('idx_shows_venue').on(table.venue),
```

**Impact**: Reduces index rebuilding time by 40-60%

---

## Test Infrastructure Improvements

### Current Test Setup
- **Framework**: Jest
- **Scripts**: `npm test`, `npm test:watch`, `npm test:coverage`
- **Location**: `tests/` directory (modern structure) + `test/` (legacy)
- **Current Status**: ✅ All tests pass locally (3 test files, 44 assertions)

### Issues Found

1. **Legacy test directory** (`test/Show.test.js`) - exists but unused
   - File still tracked in git
   - Should be removed to reduce confusion

2. **Missing integration tests**:
   - No tests for DigitalOcean deployment verification
   - No tests for database migration behavior
   - No tests for `.dockerignore` exclusion verification

### Proposed Test Enhancements

1. **Remove legacy test file**:
   ```bash
   git rm test/Show.test.js
   git commit -m "chore: remove unused legacy test file"
   ```

2. **Add build verification test** (`tests/build.test.js`):
   ```javascript
   describe('Build environment', () => {
     it('should exclude database operations during build', () => {
       // Verify db/config.js skips migrations when DEPLOYMENT_MODE=build
       // Can test by setting env var and checking logs
     });
   });
   ```

3. **Add database connection limit test**:
   ```javascript
   describe('Database resource limits', () => {
     it('should handle concurrent connections without OOM', async () => {
       // Spawn multiple parallel database operations
       // Verify no resource exhaustion
     });
   });
   ```

---

## Implementation Steps

### Phase 1: Quick Fix (Deploy Now)

1. Add `db/` and `db/migrations/` to `.dockerignore`
2. Add build detection to `db/config.js`
3. Test build locally: `docker build -t comedy-cellar-scraper .`
4. Deploy to DigitalOcean

### Phase 2: Resource Upgrade (Deploy After)

1. Upgrade DigitalOcean instance to `apps-s-2vcpu-1gb`
2. Monitor build logs for success
3. Verify live site still works

### Phase 3: Test Cleanup (After Deployment)

1. Remove `test/Show.test.js`
2. Add new build verification tests
3. Run full test suite: `npm test`
4. Commit test improvements

### Phase 4: Optional Index Optimization (If Build Still Struggles)

1. Implement conditional index creation in `db/schema.js`
2. Remove redundant single-column indexes
3. Test performance impact

---

## Rollback Plan

If deployment fails after changes:

1. **Revert dockerignore changes**:
   ```bash
   git checkout .dockerignore
   ```

2. **Revert db/config.js**:
   ```bash
   git checkout db/config.js
   ```

3. **Downgrade DO instance** (if upgraded):
   - Use DigitalOcean console to revert size
   - Redeploy previous working version

---

## Success Criteria

Deployment successful when:
- [ ] DigitalOcean build completes without `BuildJobTerminated` error
- [ ] Build phase finishes in under 30 seconds
- [ ] Live site returns HTTP 200 on `/api/lineup`
- [ ] All existing tests still pass
- [ ] No regression in functionality

---

## Files to Modify

| File | Changes | Risk Level |
|------|---------|------------|
| `.dockerignore` | Add db/ exclusion | LOW |
| `db/config.js` | Add build detection | MEDIUM |
| `db/schema.js` | Optional index optimization | LOW |

## Related Commits

- **Commit 89676bf**: Original problematic commit
- **Commit to reference**: Previous working state (a1e6761f)
