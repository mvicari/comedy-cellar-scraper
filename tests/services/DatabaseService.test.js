const DatabaseService = require('../../services/DatabaseService');

describe('DatabaseService', () => {
    let mockDb;
    let mockTx;
    let service;

    beforeEach(() => {
        mockTx = {
            insert: jest.fn().mockReturnThis(),
            values: jest.fn().mockReturnThis(),
            onConflictDoUpdate: jest.fn().mockReturnThis(),
            returning: jest.fn().mockReturnValue([{ id: 'mock-id' }])
        };

        mockDb = {
            transaction: jest.fn((callback) => callback(mockTx))
        };

        service = new DatabaseService(mockDb);
        // Mock generateShowId to avoid dependency on real object structure
        service.generateShowId = jest.fn().mockReturnValue('generated-id');
    });

    test('saveShows should use transaction and insert multiple shows', async () => {
        const shows = [
            { title: 'Show 1', date: '2024-01-01', time: '7:00 pm', venue: 'Cellar' },
            { title: 'Show 2', date: '2024-01-01', time: '9:00 pm', venue: 'Cellar' }
        ];

        const result = await service.saveShows(shows);

        expect(mockDb.transaction).toHaveBeenCalled();
        expect(mockTx.insert).toHaveBeenCalledTimes(2);
        expect(mockTx.values).toHaveBeenCalledTimes(2);
        expect(mockTx.onConflictDoUpdate).toHaveBeenCalledTimes(2);
        expect(result).toHaveLength(2);
    });
});
