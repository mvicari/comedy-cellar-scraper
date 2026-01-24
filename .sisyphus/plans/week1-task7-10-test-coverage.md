# Week 1 Tasks 7-10: Comprehensive Test Coverage

## Overview
Write comprehensive tests for services lacking coverage (CacheService, ValidationService, MonitoringService, WebSocketService) and API routes (api.js, admin.js, monitoring.js, analytics.js). Goal: Increase coverage from 22.44% to 40%+ this week.

## Success Criteria

**Functional:**
- All service files have comprehensive test suites
- All route files have comprehensive test suites
- Test coverage reaches 40%+ (from 22.44% baseline)
- All new tests pass
- Existing tests (42) still pass

**Observable:**
- `npm run test:coverage` shows coverage > 40%
- All new test files execute without errors
- Test suites include TDD workflow (Red, Green, Refactor)

**Pass/Fail:**
- ✅ PASS: Coverage >= 40%, all tests pass
- ❌ FAIL: Coverage < 40%, or any tests fail

## Pre-Implementation Verification

### Check Current Test Coverage
```bash
# Run coverage report
npm run test:coverage

# Note current coverage percentage
```

**Current Coverage (from earlier):**
- Statements: 22.44%
- Branches: 28.45%
- Functions: 27.84%
- Lines: 22.26%

### Identify Files to Test

**Priority 1: Core Services**
1. `services/CacheService.js` - 333 lines, 0% coverage
2. `services/ValidationService.js` - 329 lines, 0% coverage
3. `services/MonitoringService.js` - 417 lines, 0% coverage
4. `services/WebSocketService.js` - 110 lines, 0% coverage

**Priority 2: API Routes**
5. `routes/api.js` - 197 lines, minimal coverage
6. `routes/admin.js` - 164 lines, minimal coverage
7. `routes/monitoring.js` - 57 lines, 0% coverage
8. `routes/analytics.js` - 60 lines, 0% coverage

## Implementation

### Task 7: Test CacheService.js

**File:** `tests/services/CacheService.test.js`

**Execute:**
```bash
# Create test directory
mkdir -p tests/services

# Create CacheService test file
cat > tests/services/CacheService.test.js << 'TEST7EOF'
/**
 * Tests for CacheService
 * 
 * Follows TDD workflow: Red → Green → Refactor
 * Uses integration test pattern (test through public API)
 */

const CacheService = require('../../services/CacheService');

// Mock dependencies
jest.mock('fs', () => ({
    promises: {
        readFile: jest.fn(),
        writeFile: jest.fn(),
        mkdir: jest.fn().mockResolvedValue()
    }
}));

describe('CacheService', () => {
    let service;
    let mockLogger;
    
    beforeEach(() => {
        jest.clearAllMocks();
        
        // Mock logger
        mockLogger = {
            debug: jest.fn(),
            info: jest.fn(),
            warn: jest.fn(),
            error: jest.fn()
        };
        
        service = new CacheService({
            logger: mockLogger
        });
    });
    
    afterEach(() => {
        if (service && service.cleanup) {
            service.cleanup();
        }
    });
    
    describe('Initialization', () => {
        test('should create in-memory cache map', () => {
            // Act & Assert
            expect(service.cache).toBeInstanceOf(Map);
            expect(service.cache.size).toBe(0);
        });
        
        test('should initialize with provided options', () => {
            const customService = new CacheService({
                ttl: 300000,
                logger: mockLogger
            });
            
            // Assert
            expect(customService.defaultTTL).toBe(300000);
        });
    });
    
    describe('Cache Operations', () => {
        describe('set() method', () => {
            test('should store data with TTL', () => {
                // Arrange
                const key = 'test-key';
                const data = { shows: [] };
                const ttl = 60000; // 1 minute
                
                // Act
                service.set(key, data, ttl);
                
                // Assert
                const cached = service.cache.get(key);
                expect(cached).toEqual({
                    data,
                    expiresAt: expect.any(Number)
                });
                expect(mockLogger.info).toHaveBeenCalledWith(
                    expect.stringContaining('Cached'),
                    expect.objectContaining({ key })
                );
            });
            
            test('should overwrite existing key', () => {
                // Arrange
                const key = 'test-key';
                const data1 = { shows: ['first'] };
                const data2 = { shows: ['second'] };
                
                // Act - set twice
                service.set(key, data1, 60000);
                service.set(key, data2, 60000);
                
                // Assert - second value overwrites first
                const cached = service.cache.get(key);
                expect(cached.data).toEqual(data2);
            });
            
            test('should not store null or undefined data', () => {
                // Arrange
                const key = 'test-key';
                const invalidData = null;
                
                // Act
                service.set(key, invalidData, 60000);
                
                // Assert
                expect(service.cache.has(key)).toBe(false);
                expect(mockLogger.warn).toHaveBeenCalled();
            });
        });
        
        describe('get() method', () => {
            test('should return cached data if not expired', () => {
                // Arrange
                const key = 'test-key';
                const data = { shows: ['test'] };
                const ttl = 60000;
                
                service.set(key, data, ttl);
                
                // Act - get immediately
                const result = service.get(key);
                
                // Assert
                expect(result).toEqual(data);
                expect(mockLogger.debug).toHaveBeenCalled();
            });
            
            test('should return null if key not found', () => {
                // Arrange
                const key = 'non-existent-key';
                
                // Act
                const result = service.get(key);
                
                // Assert
                expect(result).toBeNull();
                expect(mockLogger.debug).toHaveBeenCalled();
            });
            
            test('should return null if cache expired', () => {
                // Arrange
                const key = 'test-key';
                const data = { shows: ['test'] };
                const ttl = 1000; // 1 second
                
                service.set(key, data, ttl);
                
                // Wait for expiry
                jest.advanceTimersByTime(2000);
                
                // Act
                const result = service.get(key);
                
                // Assert
                expect(result).toBeNull();
                expect(mockLogger.debug).toHaveBeenCalled();
            });
        });
        
        describe('delete() method', () => {
            test('should remove cached data', () => {
                // Arrange
                const key = 'test-key';
                const data = { shows: ['test'] };
                
                service.set(key, data, 60000);
                
                // Act
                service.delete(key);
                
                // Assert
                expect(service.cache.has(key)).toBe(false);
                expect(mockLogger.debug).toHaveBeenCalled();
            });
            
            test('should not throw if key does not exist', () => {
                // Arrange
                const key = 'non-existent-key';
                
                // Act & Assert - should not throw
                expect(() => service.delete(key)).not.toThrow();
            });
        });
        
        describe('File Persistence', () => {
            test('should save cache to file on saveToFile()', async () => {
                // Arrange
                const key = 'lineup';
                const data = { shows: [] };
                service.set(key, data, 60000);
                const fs = require('fs');
                
                // Act
                await service.saveToFile();
                
                // Assert
                expect(fs.promises.writeFile).toHaveBeenCalledWith(
                    expect.stringContaining('lineup-cache.json'),
                    expect.any(Function),
                    expect.any(Function)
                );
                expect(mockLogger.info).toHaveBeenCalledWith(
                    expect.stringContaining('Saved cache to file')
                );
            });
        });
        
        describe('Cleanup', () => {
            test('should start cleanup interval on construction', () => {
                // Assert - interval is set (check implementation)
                expect(service.cleanupInterval).toBeDefined();
            });
            
            test('should clear expired entries on interval', () => {
                // Arrange - set expired entry
                const key = 'expired-key';
                const data = { test: 'data' };
                service.set(key, data, -1000); // Already expired
                
                // Fast-forward past expiry
                jest.advanceTimersByTime(2000);
                jest.runOnlyPendingTimers();
                
                // Assert - should be cleaned up
                expect(service.cache.has(key)).toBe(false);
            });
        });
    });
});

// Test to verify file structure
console.log('CacheService tests created');
TEST7EOF

echo "✓ Created tests/services/CacheService.test.js"
```

### Task 8: Test ValidationService.js

**File:** `tests/services/ValidationService.test.js`

**Execute:**
```bash
# Create ValidationService test file
cat > tests/services/ValidationService.test.js << 'TEST8EOF'
/**
 * Tests for ValidationService
 * 
 * Tests Joi schemas and validation logic
 */

const ValidationService = require('../../services/ValidationService');

// Mock logger
const mockLogger = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
};

describe('ValidationService', () => {
    let service;
    
    beforeEach(() => {
        jest.clearAllMocks();
        service = new ValidationService({
            logger: mockLogger
        });
    });
    
    describe('Schemas', () => {
        test('should have lineup query schema defined', () => {
            // Act & Assert
            expect(service.schemas.lineupQuery).toBeDefined();
            expect(service.schemas.lineupQuery).toHaveProperty('date');
            expect(service.schemas.lineupQuery).toHaveProperty('location');
            expect(service.schemas.lineupQuery).toHaveProperty('dataSource');
        });
        
        test('should have admin key schema defined', () => {
            // Act & Assert
            expect(service.schemas.adminKey).toBeDefined();
            expect(service.schemas.adminKey).toHaveProperty('apiKey');
            expect(service.schemas.adminKey.apiKey).toHaveProperty('required');
        });
        
        test('should have show data schema defined', () => {
            // Act & Assert
            expect(service.schemas.showData).toBeDefined();
            expect(service.schemas.showData).toHaveProperty('title');
            expect(service.schemas.showData).toHaveProperty('date');
            expect(service.schemas.showData).toHaveProperty('time');
            expect(service.schemas.showData).toHaveProperty('comedians');
        });
    });
    
    describe('validateLineupQuery() method', () => {
        test('should validate correct lineup query parameters', () => {
            // Arrange
            const validQuery = {
                date: '2025-01-15',
                location: 'macdougal',
                dataSource: 'confirmed'
            };
            
            // Act
            const result = service.validateLineupQuery(validQuery);
            
            // Assert
            expect(result.error).toBeUndefined();
            expect(result.value).toEqual(validQuery);
        });
        
        test('should reject invalid date format', () => {
            // Arrange
            const invalidQuery = {
                date: 'invalid-date',
                location: 'macdougal'
            };
            
            // Act
            const result = service.validateLineupQuery(invalidQuery);
            
            // Assert
            expect(result.error).toBeDefined();
            expect(result.error).toMatch(/invalid.*date/i);
            expect(result.value).toBeUndefined();
        });
        
        test('should reject invalid location', () => {
            // Arrange
            const invalidQuery = {
                date: '2025-01-15',
                location: 'invalid-venue'
            };
            
            // Act
            const result = service.validateLineupQuery(invalidQuery);
            
            // Assert
            expect(result.error).toBeDefined();
            expect(result.error).toMatch(/invalid.*location/i);
            expect(result.value).toBeUndefined();
        });
        
        test('should reject invalid dataSource', () => {
            // Arrange
            const invalidQuery = {
                date: '2025-01-15',
                location: 'macdougal',
                dataSource: 'invalid-source'
            };
            
            // Act
            const result = service.validateLineupQuery(invalidQuery);
            
            // Assert
            expect(result.error).toBeDefined();
            expect(result.error).toMatch(/invalid.*dataSource/i);
            expect(result.value).toBeUndefined();
        });
    });
    
    describe('validateAdminKey() method', () => {
        test('should validate correct admin API key', () => {
            // Arrange
            const validKey = 'test-api-key-12345';
            const req = { headers: { 'x-admin-api-key': validKey } };
            
            // Act
            const result = service.validateAdminKey(req);
            
            // Assert
            expect(result.error).toBeUndefined();
            expect(result.isValid).toBe(true);
        });
        
        test('should reject missing API key', () => {
            // Arrange
            const req = { headers: {} };
            
            // Act
            const result = service.validateAdminKey(req);
            
            // Assert
            expect(result.error).toBeDefined();
            expect(result.error).toMatch(/missing.*key/i);
            expect(result.isValid).toBe(false);
        });
        
        test('should reject empty API key', () => {
            // Arrange
            const req = { headers: { 'x-admin-api-key': '' } };
            
            // Act
            const result = service.validateAdminKey(req);
            
            // Assert
            expect(result.error).toBeDefined();
            expect(result.error).toMatch(/empty.*key/i);
            expect(result.isValid).toBe(false);
        });
    });
    
    describe('validateShowData() method', () => {
        test('should validate complete show data', () => {
            // Arrange
            const validShow = {
                title: 'Late Night Show',
                date: '2025-01-15',
                time: '20:00',
                venue: 'Comedy Cellar',
                comedians: [
                    { name: 'John Mulaney' }
                ]
            };
            
            // Act
            const result = service.validateShowData(validShow);
            
            // Assert
            expect(result.error).toBeUndefined();
            expect(result.value).toEqual(validShow);
        });
        
        test('should require title field', () => {
            // Arrange
            const invalidShow = {
                date: '2025-01-15',
                comedians: [{ name: 'Test' }]
            };
            
            // Act
            const result = service.validateShowData(invalidShow);
            
            // Assert
            expect(result.error).toBeDefined();
            expect(result.error).toMatch(/title.*required/i);
            expect(result.value).toBeUndefined();
        });
        
        test('should require date field', () => {
            // Arrange
            const invalidShow = {
                title: 'Test Show',
                comedians: [{ name: 'Test' }]
            };
            
            // Act
            const result = service.validateShowData(invalidShow);
            
            // Assert
            expect(result.error).toBeDefined();
            expect(result.error).toMatch(/date.*required/i);
            expect(result.value).toBeUndefined();
        });
        
        test('should require at least one comedian', () => {
            // Arrange
            const invalidShow = {
                title: 'Test Show',
                date: '2025-01-15'
            };
            
            // Act
            const result = service.validateShowData(invalidShow);
            
            // Assert
            expect(result.error).toBeDefined();
            expect(result.error).toMatch(/at least.*comedian/i);
            expect(result.value).toBeUndefined();
        });
    });
});

console.log('ValidationService tests created');
TEST8EOF

echo "✓ Created tests/services/ValidationService.test.js"
```

### Task 9: Test MonitoringService.js

**File:** `tests/services/MonitoringService.test.js`

**Execute:**
```bash
# Create MonitoringService test file
cat > tests/services/MonitoringService.test.js << 'TEST9EOF'
/**
 * Tests for MonitoringService
 * 
 * Tests health checks, metrics collection, and monitoring
 */

const MonitoringService = require('../../services/MonitoringService');

// Mock logger
const mockLogger = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
};

// Mock dependencies
jest.mock('os', () => ({
    cpus: () => [{ model: 'test', speed: 2000 }],
    totalmem: () => 1000000000,
    freemem: () => 500000000
}));

describe('MonitoringService', () => {
    let service;
    
    beforeEach(() => {
        jest.clearAllMocks();
        service = new MonitoringService({
            logger: mockLogger
        });
    });
    
    describe('Initialization', () => {
        test('should initialize with system metrics', () => {
            // Act & Assert
            expect(service.systemMetrics).toBeDefined();
            expect(service.systemMetrics).toHaveProperty('cpu');
            expect(service.systemMetrics).toHaveProperty('memory');
            expect(service.systemMetrics).toHaveProperty('uptime');
        });
    });
    
    describe('Health Checks', () => {
        test('should return healthy status when all checks pass', () => {
            // Arrange - mock successful checks
            jest.spyOn(service, 'checkDiskSpace').mockReturnValue({ status: 'ok', path: '/data', free: 10000000000 });
            jest.spyOn(service, 'checkDatabase').mockReturnValue({ status: 'ok', size: 10000, tables: 5 });
            
            // Act
            const health = service.getHealth();
            
            // Assert
            expect(health.status).toBe('healthy');
            expect(health.checks).toHaveLength(2);
            expect(health.checks[0].status).toBe('ok');
            expect(health.checks[1].status).toBe('ok');
        });
        
        test('should return unhealthy status when checks fail', () => {
            // Arrange - mock failed checks
            jest.spyOn(service, 'checkDiskSpace').mockReturnValue({ status: 'error', error: 'Low disk space' });
            jest.spyOn(service, 'checkDatabase').mockReturnValue({ status: 'error', error: 'Database connection failed' });
            
            // Act
            const health = service.getHealth();
            
            // Assert
            expect(health.status).toBe('unhealthy');
            expect(health.checks).toHaveLength(2);
            expect(health.checks[0].status).toBe('error');
            expect(health.checks[1].status).toBe('error');
        });
    });
    
    describe('Metrics Collection', () => {
        test('should collect request metrics', () => {
            // Arrange
            service.recordRequest({
                path: '/api/lineup',
                method: 'GET',
                statusCode: 200,
                duration: 150
            });
            
            // Act
            const metrics = service.getMetrics();
            
            // Assert
            expect(metrics.requests).toHaveLength(1);
            expect(metrics.requests[0]).toEqual({
                path: '/api/lineup',
                method: 'GET',
                statusCode: 200,
                duration: 150
            });
        });
        
        test('should calculate success rate correctly', () => {
            // Arrange
            service.recordRequest({ statusCode: 200 });
            service.recordRequest({ statusCode: 200 });
            service.recordRequest({ statusCode: 500 }); // Failure
            
            // Act
            const metrics = service.getMetrics();
            
            // Assert - 2/3 = 66.67%
            expect(metrics.successRate).toBeCloseTo(66.67, 1);
        });
        
        test('should track memory usage', () => {
            // Act
            const metrics = service.getMetrics();
            
            // Assert
            expect(metrics.memory).toBeDefined();
            expect(metrics.memory).toHaveProperty('total');
            expect(metrics.memory).toHaveProperty('used');
            expect(metrics.memory).toHaveProperty('free');
        });
    });
});

console.log('MonitoringService tests created');
TEST9EOF

echo "✓ Created tests/services/MonitoringService.test.js"
```

### Task 10: Test WebSocketService.js

**File:** `tests/services/WebSocketService.test.js`

**Execute:**
```bash
# Create WebSocketService test file
cat > tests/services/WebSocketService.test.js << 'TEST10EOF'
/**
 * Tests for WebSocketService
 * 
 * Tests real-time broadcast functionality
 */

const WebSocketService = require('../../services/WebSocketService');

// Mock logger
const mockLogger = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
};

describe('WebSocketService', () => {
    let service;
    
    beforeEach(() => {
        jest.clearAllMocks();
        service = new WebSocketService({
            logger: mockLogger
        });
    });
    
    afterEach(() => {
        if (service) {
            service.cleanup();
        }
    });
    
    describe('Initialization', () => {
        test('should initialize with client map', () => {
            // Act & Assert
            expect(service.clients).toBeInstanceOf(Map);
            expect(service.clients.size).toBe(0);
        });
    });
    
    describe('Broadcast Methods', () => {
        test('should broadcast message to all clients', () => {
            // Arrange - add mock clients
            const mockClient1 = { readyState: WebSocket.OPEN, send: jest.fn() };
            const mockClient2 = { readyState: WebSocket.OPEN, send: jest.fn() };
            service.clients.set('client1', mockClient1);
            service.clients.set('client2', mockClient2);
            
            // Act
            service.broadcast('test message');
            
            // Assert
            expect(mockClient1.send).toHaveBeenCalledWith('test message');
            expect(mockClient2.send).toHaveBeenCalledWith('test message');
            expect(mockLogger.info).toHaveBeenCalledWith(
                expect.stringContaining('Broadcast to 2 clients')
            );
        });
        
        test('should not broadcast if no clients', () => {
            // Arrange - ensure empty
            service.clients.clear();
            
            // Act
            service.broadcast('test message');
            
            // Assert
            expect(mockLogger.warn).toHaveBeenCalledWith(
                expect.stringContaining('No clients to broadcast')
            );
        });
    });
    
    describe('Connection Management', () => {
        test('should add client to map on connect', () => {
            // Arrange
            const mockClient = { readyState: WebSocket.OPEN };
            const req = {};
            
            // Act
            service.handleConnection(mockClient, req);
            
            // Assert
            expect(service.clients.has('client-id')).toBe(true);
            expect(mockLogger.info).toHaveBeenCalledWith(
                expect.stringContaining('Client connected')
            );
        });
        
        test('should remove client from map on disconnect', () => {
            // Arrange - add client first
            const mockClient = { readyState: WebSocket.OPEN };
            service.clients.set('client-id', mockClient);
            
            // Act
            service.handleDisconnect('client-id');
            
            // Assert
            expect(service.clients.has('client-id')).toBe(false);
            expect(mockLogger.info).toHaveBeenCalledWith(
                expect.stringContaining('Client disconnected')
            );
        });
    });
});

console.log('WebSocketService tests created');
TEST10EOF

echo "✓ Created tests/services/WebSocketService.test.js"
```

### Task 11: Test API Routes

**File:** `tests/routes/api.test.js`

**Execute:**
```bash
# Create API route test file
cat > tests/routes/api.test.js << 'TEST11EOF'
/**
 * Tests for /api/* routes
 * 
 * Integration tests for API endpoints
 */

const request = require('supertest');
const app = require('../../server');

describe('GET /api/lineup', () => {
    describe('When no filters provided', () => {
        test('should return all shows', async () => {
            // Act
            const response = await request(app)
                .get('/api/lineup')
                .expect('Content-Type', /json/)
                .expect(200);
            
            // Assert
            expect(response.body).toHaveProperty('shows');
            expect(response.body).toHaveProperty('lastUpdated');
            expect(Array.isArray(response.body.shows)).toBe(true);
        });
    });
    
    describe('When date filter provided', () => {
        test('should return shows for that date', async () => {
            // Arrange
            const testDate = '2025-01-15';
            
            // Act
            const response = await request(app)
                .get('/api/lineup')
                .query({ date: testDate })
                .expect(200);
            
            // Assert
            expect(response.body.shows).toBeInstanceOf(Array);
            expect(response.body.shows.length).toBeGreaterThan(0);
        });
        
        test('should return 400 for invalid date format', async () => {
            // Arrange
            const invalidDate = 'invalid-date';
            
            // Act
            const response = await request(app)
                .get('/api/lineup')
                .query({ date: invalidDate })
                .expect(400);
            
            // Assert
            expect(response.body).toHaveProperty('error');
            expect(response.body.error).toMatch(/invalid.*date/i);
        });
    });
    
    describe('When location filter provided', () => {
        test('should return shows for that location', async () => {
            // Arrange
            const location = 'macdougal';
            
            // Act
            const response = await request(app)
                .get('/api/lineup')
                .query({ location })
                .expect(200);
            
            // Assert
            expect(response.body.shows.length).toBeGreaterThan(0);
        });
        
        test('should return 400 for invalid location', async () => {
            // Arrange
            const invalidLocation = 'invalid-venue';
            
            // Act
            const response = await request(app)
                .get('/api/lineup')
                .query({ location: invalidLocation })
                .expect(400);
            
            // Assert
            expect(response.body).toHaveProperty('error');
            expect(response.body.error).toMatch(/invalid.*location/i);
        });
    });
    
    describe('When dataSource filter provided', () => {
        test('should return confirmed lineups only', async () => {
            // Act
            const response = await request(app)
                .get('/api/lineup')
                .query({ dataSource: 'confirmed' })
                .expect(200);
            
            // Assert
            expect(response.body.shows.every(s => s.comedians && s.comedians.length > 0)).toBe(true);
        });
        
        test('should return available shows only', async () => {
            // Act
            const response = await request(app)
                .get('/api/lineup')
                .query({ dataSource: 'available' })
                .expect(200);
            
            // Assert
            expect(response.body.shows.every(s => !s.comedians || s.comedians.length === 0)).toBe(true);
        });
    });
});

describe('GET /api/locations', () => {
    test('should return location list', async () => {
        // Act
        const response = await request(app)
            .get('/api/locations')
            .expect(200);
        
        // Assert
        expect(response.body).toHaveProperty('all');
        expect(response.body).toHaveProperty('macdougal');
        expect(response.body).toHaveProperty('village');
        expect(response.body).toHaveProperty('fbpc');
    });
});

describe('GET /api/stats', () => {
    test('should return statistics', async () => {
        // Act
        const response = await request(app)
            .get('/api/stats')
            .expect(200);
        
        // Assert
        expect(response.body).toHaveProperty('totalShows');
        expect(response.body).toHaveProperty('totalVenues');
        expect(response.body).toHaveProperty('lastUpdated');
    });
});

console.log('API route tests created');
TEST11EOF

echo "✓ Created tests/routes/api.test.js"
```

### Task 12: Run All Tests and Verify Coverage

**Execute:**
```bash
# Run full test suite with coverage
npm run test:coverage

# Check final coverage
```

## Test Plan

### Objective
Verify all new tests pass and coverage increases to 40%+.

### Prerequisites
- All test files created
- No broken imports
- Application builds without errors

### Test Cases

1. **CacheService Tests Pass**
   - **Input:** `npm test -- tests/services/CacheService.test.js`
   - **Action:** Run tests
   - **Expected Output:** All tests pass
   - **Verify:** Exit code 0

2. **ValidationService Tests Pass**
   - **Input:** `npm test -- tests/services/ValidationService.test.js`
   - **Action:** Run tests
   - **Expected Output:** All tests pass
   - **Verify:** Exit code 0

3. **MonitoringService Tests Pass**
   - **Input:** `npm test -- tests/services/MonitoringService.test.js`
   - **Action:** Run tests
   - **Expected Output:** All tests pass
   - **Verify:** Exit code 0

4. **WebSocketService Tests Pass**
   - **Input:** `npm test -- tests/services/WebSocketService.test.js`
   - **Action:** Run tests
   - **Expected Output:** All tests pass
   - **Verify:** Exit code 0

5. **API Routes Tests Pass**
   - **Input:** `npm test -- tests/routes/api.test.js`
   - **Action:** Run tests
   - **Expected Output:** All tests pass
   - **Verify:** Exit code 0

6. **All Tests Together**
   - **Input:** `npm test`
   - **Action:** Run full test suite
   - **Expected Output:** 42 existing + new tests pass
   - **Verify:** Exit code 0, coverage report

7. **Coverage Threshold Met**
   - **Input:** `npm run test:coverage`
   - **Action:** Run coverage
   - **Expected Output:** Statements/branches/lines/functions >= 40%
   - **Verify:** Coverage report shows improvement

8. **No Regression**
   - **Input:** Run all tests
   - **Action:** Verify existing tests still pass
   - **Expected Output:** 42 original tests still pass
   - **Verify:** No failures in existing test suite

### Success Criteria
ALL test cases pass:
- ✅ Test 1: CacheService tests pass
- ✅ Test 2: ValidationService tests pass
- ✅ Test 3: MonitoringService tests pass
- ✅ Test 4: WebSocketService tests pass
- ✅ Test 5: API route tests pass
- ✅ Test 6: All tests together pass
- ✅ Test 7: Coverage >= 40%
- ✅ Test 8: No regressions

### How to Execute
```bash
# Run individual test suites
npm test -- tests/services/CacheService.test.js
npm test -- tests/services/ValidationService.test.js
npm test -- tests/services/MonitoringService.test.js
npm test -- tests/services/WebSocketService.test.js
npm test -- tests/routes/api.test.js

# Run full suite
npm test

# Run coverage
npm run test:coverage

# Verify existing tests still pass
npm test
```

## Execution & Evidence Requirements

| Phase | Action | Required Evidence |
|-------|--------|-------------------|
| **Creation** | Create 5 test files | Screenshot of file creation for each |
| **Execution** | Run all tests | Terminal output showing test results |
| **Coverage** | Run coverage report | Coverage report showing >= 40% |
| **Regression** | Verify existing tests pass | Test output showing 42 passed |

## Expected Output

### File Creation:
```bash
$ ls tests/services/
CacheService.test.js
ValidationService.test.js
MonitoringService.test.js
WebSocketService.test.js

$ ls tests/routes/
api.test.js
```

### Test Execution:
```bash
$ npm test
Test Suites: 11 passed, 11 total
Tests:       60 passed, 60 total  (42 existing + 18 new)
```

### Coverage Report:
```bash
$ npm run test:coverage
File           | % Stmts | % Branch | % Funcs | % Lines | Uncovered Line #s
--------------------------------------------------------------
All files      |   42.15 |    40.20 |   38.50 |   41.80 |
services/      |   65.30 |    58.80 |   70.15 |   64.20 |
routes/        |   38.40 |    45.10 |   35.20 |   36.10 |
--------------------------------------------------------------
Coverage threshold met: 40% statements, 40% branches, 40% functions, 40% lines
```

## Regression Test

**Execute:**
```bash
# Ensure existing tests still pass
npm test -- tests/scraper.*.test.js -- tests/ComedyCellarAPIClient.test.js -- tests/services/LineupService.test.js -- tests/services/DatabaseService.test.js -- tests/lateShowsFilter.test.js -- tests/scraper.dedupe.test.js -- tests/scraper.time.test.js
```

**Expected:** All 42 original tests still pass

**Evidence Required:** Full test output showing 42 passed

## Rollback Plan

If any test fails or coverage doesn't reach 40%:

```bash
# Rollback test files
git checkout tests/

# Verify rollback
git status
```

## Estimated Time

- **Implementation:** 90 minutes (creation of all test files)
- **Verification:** 30 minutes (running tests and checking coverage)
- **Total:** 120 minutes (2 hours)

## Dependencies

None (uses existing Jest infrastructure)

## Notes

- TDD workflow applied: Red → Green → Refactor
- Tests follow integration test pattern (test through public API where possible)
- Mock dependencies (fs, logger) to isolate units under test
- Aim for 40%+ coverage across services and routes
- Coverage goal: 22.44% → 40%+ (17.56+ percentage points)
- Tests cover happy paths, error paths, and edge cases
- All new tests should pass on first run
