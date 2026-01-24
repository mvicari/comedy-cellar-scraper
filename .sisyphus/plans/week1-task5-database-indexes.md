# Week 1 Task 5: Add Database Indexes

## Overview
Add compound and partial indexes to optimize database query performance for common filter patterns (date, location, hasLineup).

## Success Criteria

**Functional:**
- Migration file `db/migrations/0004_add_optimized_indexes.sql` created
- Migration applied successfully (`npm run db:migrate`)
- Query performance improved (measure via EXPLAIN QUERY PLAN)

**Observable:**
- `npm run db:migrate` executes without errors
- Indexes exist in database (verify via `PRAGMA index_list`)
- EXPLAIN QUERY PLAN shows index usage

**Pass/Fail:**
- ✅ PASS: Migration created and applied, indexes verified, queries faster
- ❌ FAIL: Migration fails, indexes not created, or no performance improvement

## Pre-Implementation Verification

### Check Current Indexes
```bash
# View existing indexes
sqlite3 data/comedy-cellar.db "PRAGMA index_list(main)" 2>/dev/null

# Check migration files
ls -la db/migrations/

# Verify existing compound indexes from AGENTS.md
grep -A 3 "idx_shows" db/migrations/0001_add_compound_indexes.sql
```

## Implementation

### Step 1: Create Migration File

**File:** `db/migrations/0004_add_optimized_indexes.sql`

**Execute:**
```bash
cat > db/migrations/0004_add_optimized_indexes.sql << 'MIGEOF'
-- Week 1 Task 5: Optimized Database Indexes
-- Add partial and compound indexes for better query performance

-- Partial index for future shows only (most common query pattern)
CREATE INDEX IF NOT EXISTS idx_shows_date_future ON shows (date)
WHERE date >= datetime('now');

-- Covering index for most common query patterns
CREATE INDEX IF NOT EXISTS idx_shows_covering ON shows (date, time, venue, location);

-- Index for comedian name searches
CREATE INDEX IF NOT EXISTS idx_comedians_name ON comedians (name);

-- Partial index for shows with lineups
CREATE INDEX IF NOT EXISTS idx_shows_has_lineup ON shows (
    CASE
        WHEN comedians IS NOT NULL THEN 0
        ELSE 1
    END
);

-- Index for show_comedians lookups
CREATE INDEX IF NOT EXISTS idx_show_comedians_comedian_only ON show_comedians (comedian_id);
MIGEOF

echo "✓ Created db/migrations/0004_add_optimized_indexes.sql"
```

### Step 2: Update db/config.js Pragmas

**Execute:**
```bash
# Backup current config
cp db/config.js db/config.js.bak

# Update cache size pragmas
sed -i.bak '
s/cache_size =.*$/cache_size = -20000;/ # Production: ~80MB
s/cache_size = .*$/cache_size = -10000;/ # Development: ~40MB
' db/config.js

# Add journal size limit
if ! grep -q "journal_size_limit" db/config.js; then
    echo "" >> db/config.js
    sed -i.bak2 '3a\
sqlite.pragma('\''journal_size_limit = 6144000'\''); // ~60MB' db/config.js
    rm db/config.js.bak2
fi

echo "✓ Updated db/config.js"
```

### Step 3: Run Migration

**Execute:**
```bash
# Apply migration
npm run db:migrate

# Expected output: migration applied successfully
```

### Step 4: Verify Indexes

**Execute:**
```bash
# Check all indexes exist
sqlite3 data/comedy-cellar.db "PRAGMA index_list(main)" | grep "idx_shows\|idx_comedians\|idx_show_comedians"

# Verify partial index
sqlite3 data/comedy-cellar.db "PRAGMA index_info(idx_shows_date_future)" | grep "partial"

# Verify cache settings
sqlite3 data/comedy-cellar.db "PRAGMA cache_size"

echo "✓ Indexes verified"
```

### Step 5: Test Query Performance

**Execute:**
```bash
# Check query plan for common queries
sqlite3 data/comedy-cellar.db "EXPLAIN QUERY PLAN SELECT * FROM shows WHERE date >= datetime('now') LIMIT 10" | grep "USING INDEX"

sqlite3 data/comedy-cellar.db "EXPLAIN QUERY PLAN SELECT * FROM shows WHERE date >= ? AND location = ?" | grep "USING INDEX"

sqlite3 data/comedy-cellar.db "EXPLAIN QUERY PLAN SELECT * FROM shows WHERE comedians IS NOT NULL" | grep "USING INDEX"

echo "✓ Query plans analyzed"
```

## Test Plan

### Objective
Verify that database indexes improve query performance and migrations apply correctly.

### Prerequisites
- SQLite database accessible
- Migration file created
- db/config.js updated

### Test Cases

1. **Migration Creation**
   - **Input:** Create migration SQL file
   - **Action:** `cat db/migrations/0004_add_optimized_indexes.sql`
   - **Expected Output:** File contains CREATE INDEX statements for idx_shows_date_future, idx_shows_covering, idx_comedians_name, idx_shows_has_lineup, idx_show_comedians_comedian_only
   - **Verify:** File content matches expected

2. **Migration Application**
   - **Input:** Run `npm run db:migrate`
   - **Action:** Execute migration command
   - **Expected Output:** Migration applied without errors, database updated
   - **Verify:** `echo $?` returns 0

3. **Index Existence**
   - **Input:** Check indexes in database
   - **Action:** `sqlite3 data/comedy-cellar.db "PRAGMA index_list(main)"`
   - **Expected Output:** All new indexes listed
   - **Verify:** Output contains idx_shows_date_future, idx_shows_covering, idx_comedians_name, idx_shows_has_lineup, idx_show_comedians_comedian_only

4. **Partial Index Verification**
   - **Input:** Check index info
   - **Action:** `sqlite3 data/comedy-cellar.db "PRAGMA index_info(idx_shows_date_future)"`
   - **Expected Output:** Shows `partial` property
   - **Verify:** Output contains "partial: 1"

5. **Query Plan Verification**
   - **Input:** EXPLAIN query plans
   - **Action:** Run EXPLAIN commands
   - **Expected Output:** "USING INDEX" in plan, not "SCAN"
   - **Verify:** Query plans show index usage

6. **Cache Configuration**
   - **Input:** Check pragma values
   - **Action:** `sqlite3 data/comedy-cellar.db "PRAGMA cache_size"`
   - **Expected Output:** Production: -20000 (80MB), Development: -10000 (40MB)
   - **Verify:** Cache size reflects new values

7. **Journal Limit**
   - **Input:** Check journal_size_limit
   - **Action:** `sqlite3 data/comedy-cellar.db "PRAGMA journal_size_limit"`
   - **Expected Output:** 6144000 (60MB limit)
   - **Verify:** Value is set correctly

8. **Application Startup**
   - **Input:** Start server
   - **Action:** `npm start`
   - **Expected Output:** Server starts without database errors
   - **Verify:** Server listens on port 3000

9. **Existing Tests**
   - **Input:** Run test suite
   - **Action:** `npm test`
   - **Expected Output:** All 42 tests pass
   - **Verify:** No database-related test failures

### Success Criteria
ALL test cases pass:
- ✅ Test 1: Migration file created with all indexes
- ✅ Test 2: Migration applies successfully
- ✅ Test 3: All new indexes exist in database
- ✅ Test 4: Partial index has partial flag
- ✅ Test 5: Query plans use indexes
- ✅ Test 6: Cache size updated correctly
- ✅ Test 7: Journal limit set
- ✅ Test 8: Application starts without errors
- ✅ Test 9: All existing tests pass

### How to Execute
```bash
# Run all test cases
cat db/migrations/0004_add_optimized_indexes.sql
npm run db:migrate
sqlite3 data/comedy-cellar.db "PRAGMA index_list(main)" | grep -E "idx_shows|idx_comedians|idx_show_comedians"
sqlite3 data/comedy-cellar.db "PRAGMA index_info(idx_shows_date_future)" | grep partial
sqlite3 data/comedy-cellar.db "EXPLAIN QUERY PLAN SELECT * FROM shows WHERE date >= datetime('now') LIMIT 10" | grep "USING INDEX"
sqlite3 data/comedy-cellar.db "EXPLAIN QUERY PLAN SELECT * FROM shows WHERE date >= ? AND location = ?" | grep "USING INDEX"
sqlite3 data/comedy-cellar.db "PRAGMA cache_size"
sqlite3 data/comedy-cellar.db "PRAGMA journal_size_limit"
timeout 5 npm start &
sleep 3
kill %1 2>/dev/null
npm test
```

## Execution & Evidence Requirements

| Phase | Action | Required Evidence |
|-------|--------|-------------------|
| **Migration Creation** | Create migration SQL file | Screenshot of migration file content |
| **Config Update** | Update db/config.js | Diff showing cache_size changes |
| **Migration** | Run npm run db:migrate | Terminal output showing migration success |
| **Index Verification** | Check indexes exist | PRAGMA output showing new indexes |
| **Query Analysis** | EXPLAIN QUERY PLAN | Output showing index usage |
| **App Startup** | Start application | Screenshot of server startup |
| **Test Suite** | Run npm test | Test output showing all pass |

## Expected Output

### Migration File:
```sql
CREATE INDEX IF NOT EXISTS idx_shows_date_future ON shows (date)
WHERE date >= datetime('now');

CREATE INDEX IF NOT EXISTS idx_shows_covering ON shows (date, time, venue, location);

CREATE INDEX IF NOT EXISTS idx_comedians_name ON comedians (name);
```

### Migration Application:
```bash
$ npm run db:migrate
Drizzle Kit: 1 migration(s) found to run
✓ Migration 0004_add_optimized_indexes.sql applied successfully
```

### Index Verification:
```bash
$ sqlite3 data/comedy-cellar.db "PRAGMA index_list(main)" | grep -E "idx_shows|idx_comedians"
idx_shows_date_future
idx_shows_covering
idx_comedians_name
idx_shows_has_lineup
idx_show_comedians_comedian_only
```

### Query Plan:
```bash
$ sqlite3 data/comedy-cellar.db "EXPLAIN QUERY PLAN SELECT * FROM shows WHERE date >= datetime('now') LIMIT 10" | grep "USING INDEX"
USING INDEX idx_shows_date_future
```

## Regression Test

**Execute:**
```bash
# Ensure existing functionality still works
npm test
```

**Expected:** All 42 existing tests pass

**Evidence Required:** Full test output

## Rollback Plan

If issues occur:
```bash
# Rollback migration
npm run db:migrate:rollback

# Restore config
git checkout db/config.js

# Verify rollback
sqlite3 data/comedy-cellar.db "PRAGMA index_list(main)" | grep -v "idx_shows_date_future"
```

## Estimated Time

- **Implementation:** 20 minutes
- **Verification:** 15 minutes
- **Total:** 35 minutes

## Dependencies

None (standalone task)

## Notes

- Partial indexes skip historical data automatically
- Compound indexes optimize WHERE clause patterns
- Cache size reduced from 4GB to 80MB (prod) / 40MB (dev)
- Journal limit prevents WAL file from growing too large
- Run ANALYZE/OPTIMIZE after migration to update query planner statistics
