# Week 1 Task 1: Update .gitignore

## Overview
Remove temporary and AI-generated files from version control to keep repository clean.

## Success Criteria

**Functional:**
- `.gitignore` contains all AI tool artifact patterns
- `.gitignore` contains all temporary file patterns
- No unexpected files appear in `git status` after cleanup

**Observable:**
- Running `git status` shows no `.mantic/`, `.playwright-mcp/`, `diff-report.txt`, `bun.lock`
- Running `ls -la` shows these patterns are ignored

**Pass/Fail:**
- ✅ PASS: `git status` shows clean working directory (no ignored files listed)
- ❌ FAIL: `git status` shows untracked files that should be ignored

## Pre-Implementation Verification

### Current State Check
```bash
# Check current .gitignore
cat .gitignore

# Check for unwanted files
git status
```

## Implementation

### Step 1: Append New Patterns to .gitignore

**Execute:**
```bash
cat >> .gitignore << 'EOF'

# AI tool artifacts
.mantic/
.playwright-mcp/

# Temporary files
diff-report.txt
bun.lock

# Additional editor artifacts
*.log
*.log.*
EOF
```

### Step 2: Remove Already-Tracked Files (if any)

**Execute:**
```bash
# Remove any AI artifacts already committed
rm -rf .mantic/ .playwright-mcp/

# Remove any temporary files already committed
rm -f diff-report.txt bun.lock

# Stage deletions
git add -u
git commit -m "chore: remove AI tool artifacts and temporary files"
```

### Step 3: Verify .gitignore

**Execute:**
```bash
# View updated .gitignore
cat .gitignore

# Should see:
# - .mantic/
# - .playwright-mcp/
# - diff-report.txt
# - bun.lock
# - *.log patterns
```

## Test Plan

### Objective
Verify that .gitignore properly filters AI artifacts and temporary files.

### Prerequisites
- `.gitignore` file exists and is readable
- Git repository initialized

### Test Cases

1. **AI Artifact Ignoring**
   - **Input:** Create `.mantic/` directory and file
   - **Action:** `mkdir .mantic && touch .mantic/test.txt && git status`
   - **Expected Output:** `.mantic/` not listed in untracked files
   - **Verify:** `git status | grep ".mantic"` returns nothing

2. **Temporary File Ignoring**
   - **Input:** Create `diff-report.txt` file
   - **Action:** `echo "test" > diff-report.txt && git status`
   - **Expected Output:** `diff-report.txt` not listed in untracked files
   - **Verify:** `git status | grep "diff-report.txt"` returns nothing

3. **Log File Pattern Ignoring**
   - **Input:** Create `app.log` and `debug.log` files
   - **Action:** `touch app.log debug.log && git status`
   - **Expected Output:** Log files not listed in untracked files
   - **Verify:** `git status | grep ".log"` returns nothing

4. **Existing Files Cleanup**
   - **Input:** Run git status before fix
   - **Action:** After appending to .gitignore, run `git status`
   - **Expected Output:** Only source code files shown, no artifacts
   - **Verify:** Manual inspection of `git status` output

### Success Criteria
ALL test cases pass:
- ✅ Test 1: `.mantic/` directory ignored
- ✅ Test 2: `diff-report.txt` file ignored
- ✅ Test 3: `*.log` pattern ignores log files
- ✅ Test 4: Existing artifacts cleaned up

### How to Execute
```bash
# Run all test cases
mkdir .mantic && echo "test" > .mantic/test.txt && git status
echo "diff" > diff-report.txt && git status
touch app.log debug.log && git status
git status

# Clean up test files
rm -rf .mantic diff-report.txt app.log debug.log
```

## Execution & Evidence Requirements

| Phase | Action | Required Evidence |
|-------|--------|-------------------|
| **Pre-Check** | Display current .gitignore content | Screenshot of `cat .gitignore` output |
| **Implementation** | Append new patterns | Screenshot of file edit/creation |
| **Verification** | Run test cases | Terminal output showing `git status` with no artifacts |
| **Cleanup** | Remove test files | Screenshot of cleanup commands |

## Expected Output

### After Implementation:
```bash
$ cat .gitignore
# AI tool artifacts
.mantic/
.playwright-mcp/

# Temporary files
diff-report.txt
bun.lock

# Additional editor artifacts
*.log
*.log.*
```

### Verification:
```bash
$ git status
On branch main
Your branch is up to date with 'origin/main'.

nothing to commit, working tree clean
```

## Regression Test

**Execute:**
```bash
# Ensure existing functionality still works
npm test
```

**Expected:** All existing tests pass (42 tests)

**Evidence Required:** Test output showing 42 tests passed, 0 failed

## Rollback Plan

If issues occur:
```bash
# Restore original .gitignore
git checkout .gitignore

# Verify rollback
git diff .gitignore  # Should show no changes
```

## Estimated Time

- **Implementation:** 5 minutes
- **Verification:** 5 minutes
- **Total:** 10 minutes

## Dependencies

None (standalone task)

## Notes

- These patterns match common AI/development tool artifacts
- Already-existing patterns in .gitignore should not be removed
- Verify patterns don't conflict with existing entries
- Test on actual tracked files to ensure they are ignored
