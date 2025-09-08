/**
 * Jest test setup
 */

// Mock fetch for browser APIs in Node.js tests
global.fetch = jest.fn();

// Mock WebSocket
global.WebSocket = jest.fn().mockImplementation(() => ({
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    dispatchEvent: jest.fn(),
    send: jest.fn(),
    close: jest.fn(),
    readyState: 1
}));

// Mock localStorage
const localStorageMock = {
    getItem: jest.fn(),
    setItem: jest.fn(),
    removeItem: jest.fn(),
    clear: jest.fn(),
};
global.localStorage = localStorageMock;

// Mock console methods for cleaner test output
const originalConsole = global.console;
global.console = {
    ...originalConsole,
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    debug: jest.fn()
};

// Reset all mocks before each test
beforeEach(() => {
    jest.clearAllMocks();
});

// Restore console after all tests
afterAll(() => {
    global.console = originalConsole;
});

