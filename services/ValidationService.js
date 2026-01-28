const Joi = require('joi');
const logger = require('../utils/logger').child('ValidationService');

class ValidationService {
    constructor() {
        this.schemas = this.defineSchemas();
    }

    defineSchemas() {
        return {
            // Show validation schema
            show: Joi.object({
                id: Joi.string().optional(),
                date: Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).required(),
                displayDate: Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).optional(),
                time: Joi.string().required(),
                venue: Joi.string().min(1).max(100).required(),
                location: Joi.string().min(1).max(200).required(),
                city: Joi.string().min(1).max(100).required(),
                cityCode: Joi.string().min(1).max(20).required(),
                showTitle: Joi.string().max(200).optional(),
                title: Joi.string().max(200).optional(),
                showDescription: Joi.string().max(1000).optional(),
                note: Joi.string().max(1000).optional(),
                isSpecialShow: Joi.boolean().optional(),
                soldout: Joi.boolean().optional(),
                almostSoldOut: Joi.boolean().optional(),
                mint: Joi.boolean().optional(),
                cover: Joi.number().min(0).max(1000).optional(),
                coverPrice: Joi.alternatives().try(
                    Joi.number().min(0).max(1000),
                    Joi.string().max(20)
                ).optional(),
                available: Joi.number().min(0).optional(),
                max: Joi.number().min(0).optional(),
                reservationUrl: Joi.string().uri().optional(),
                forwardUrl: Joi.string().uri().optional(),
                website: Joi.string().uri().optional(),
                externalUrl: Joi.string().uri().optional(),
                url: Joi.string().uri().optional(),
                roomId: Joi.number().integer().optional(),
                timestamp: Joi.number().integer().optional(),
                dataSource: Joi.string().valid('api', 'web_scraping', 'merged').optional(),
                comedians: Joi.array().items(
                    Joi.alternatives().try(
                        Joi.string().min(1).max(100),
                        Joi.object({
                            name: Joi.string().min(1).max(100).required(),
                            bio: Joi.string().max(2000).optional()
                        })
                    )
                ).optional()
            }),

            // Comedian validation schema
            comedian: Joi.object({
                name: Joi.string().min(1).max(100).required(),
                bio: Joi.string().max(2000).optional(),
                website: Joi.string().uri().optional(),
                socialMedia: Joi.string().max(1000).optional(), // JSON string
                imageUrl: Joi.string().uri().optional(),
                popularity: Joi.number().integer().min(0).optional(),
                totalShows: Joi.number().integer().min(0).optional()
            }),

            // Venue validation schema
            venue: Joi.object({
                key: Joi.string().min(1).max(50).required(),
                name: Joi.string().min(1).max(200).required(),
                address: Joi.string().max(500).optional(),
                city: Joi.string().min(1).max(100).required(),
                state: Joi.string().max(50).optional(),
                country: Joi.string().max(50).optional(),
                phone: Joi.string().max(20).optional(),
                website: Joi.string().uri().optional(),
                capacity: Joi.number().integer().min(1).optional(),
                description: Joi.string().max(1000).optional(),
                amenities: Joi.string().max(2000).optional(), // JSON string
                isActive: Joi.boolean().optional()
            }),

            // Analytics validation schema
            analytics: Joi.object({
                sessionId: Joi.string().min(1).max(100).required(),
                event: Joi.string().min(1).max(50).required(),
                data: Joi.string().max(5000).optional(), // JSON string
                userAgent: Joi.string().max(500).optional(),
                ipAddress: Joi.string().ip({ version: ['ipv4', 'ipv6'] }).optional(),
                timestamp: Joi.number().integer().required()
            }),

            // API query parameter schemas
            lineupQuery: Joi.object({
                date: Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).optional(),
                location: Joi.string().min(1).max(50).optional(),
                page: Joi.number().integer().min(1).default(1).optional(),
                limit: Joi.number().integer().min(1).max(100).default(50).optional()
            }),

            analyticsQuery: Joi.object({
                sessionId: Joi.string().min(1).max(100).optional(),
                event: Joi.string().min(1).max(50).optional(),
                startTime: Joi.number().integer().optional(),
                endTime: Joi.number().integer().optional(),
                limit: Joi.number().integer().min(1).max(1000).optional()
            }),

            // Settings validation schema
            setting: Joi.object({
                key: Joi.string().min(1).max(100).required(),
                value: Joi.string().max(5000).required(),
                type: Joi.string().valid('string', 'number', 'boolean', 'json').required(),
                description: Joi.string().max(500).optional(),
                isPublic: Joi.boolean().optional()
            })
        };
    }

    /**
   * Validate data against a schema
   * @param {string} schemaName - Name of the schema to use
   * @param {any} data - Data to validate
   * @param {Object} options - Validation options
   * @returns {Object} Validation result
   */
    validate(schemaName, data, options = {}) {
        const schema = this.schemas[schemaName];
        if (!schema) {
            logger.error(`Schema not found: ${schemaName}`);
            return {
                isValid: false,
                error: `Unknown validation schema: ${schemaName}`,
                data: null
            };
        }

        const validationOptions = {
            abortEarly: false,
            allowUnknown: false,
            stripUnknown: true,
            ...options
        };

        const result = schema.validate(data, validationOptions);

        if (result.error) {
            const errorDetails = result.error.details.map(detail => ({
                field: detail.path.join('.'),
                message: detail.message,
                value: detail.context?.value
            }));

            logger.debug(`Validation failed for ${schemaName}:`, errorDetails);

            return {
                isValid: false,
                error: result.error.message,
                details: errorDetails,
                data: null
            };
        }

        return {
            isValid: true,
            error: null,
            details: null,
            data: result.value
        };
    }

    /**
   * Middleware for Express route validation
   * @param {string} schemaName - Schema to validate against
   * @param {string} source - Where to get data from ('body', 'query', 'params')
   * @returns {Function} Express middleware function
   */
    middleware(schemaName, source = 'body') {
        return (req, res, next) => {
            const data = req[source];
            const result = this.validate(schemaName, data);

            if (!result.isValid) {
                return res.status(400).json({
                    error: 'Validation failed',
                    message: result.error,
                    details: result.details
                });
            }

            // Replace the data with validated/sanitized version
            req[source] = result.data;
            next();
        };
    }

    /**
   * Sanitize HTML/XSS in strings by HTML entity encoding
   * Encodes special characters to prevent XSS attacks when data is rendered in HTML context
   * Safe for use in text nodes and attributes; data is sent to frontend for additional
   * client-side sanitization with DOMPurify if rendered as HTML
   * @param {string} input - Input string
   * @returns {string} Sanitized string with HTML entities
   */
    sanitizeHtml(input) {
        if (typeof input !== 'string') return input;

        // HTML entity encoding - prevents script injection in HTML context
        return input
            .replace(/</g, '&lt;')      // Less-than
            .replace(/>/g, '&gt;')      // Greater-than
            .replace(/"/g, '&quot;')    // Double quote
            .replace(/'/g, '&#x27;')    // Single quote
            .replace(/\//g, '&#x2F;');  // Forward slash
    }

    /**
   * Validate and sanitize show data
   * @param {Object} showData - Show data to validate
   * @returns {Object} Validation result with sanitized data
   */
    validateShow(showData) {
        const result = this.validate('show', showData);

        if (result.isValid && result.data) {
            // Sanitize text fields
            const textFields = ['showTitle', 'title', 'showDescription', 'note', 'venue', 'location'];
            textFields.forEach(field => {
                if (result.data[field]) {
                    result.data[field] = this.sanitizeHtml(result.data[field]);
                }
            });

            // Sanitize comedian names and bios
            if (result.data.comedians) {
                result.data.comedians = result.data.comedians.map(comedian => {
                    if (typeof comedian === 'string') {
                        return this.sanitizeHtml(comedian);
                    } else if (comedian && typeof comedian === 'object') {
                        return {
                            name: this.sanitizeHtml(comedian.name),
                            bio: comedian.bio ? this.sanitizeHtml(comedian.bio) : comedian.bio
                        };
                    }
                    return comedian;
                });
            }
        }

        return result;
    }

    /**
   * Validate pagination parameters
   * @param {Object} query - Query parameters
   * @returns {Object} Validated pagination params
   */
    validatePagination(query) {
        const schema = Joi.object({
            page: Joi.number().integer().min(1).default(1),
            limit: Joi.number().integer().min(1).max(100).default(20),
            sort: Joi.string().valid('date', 'time', 'venue', 'popularity').optional(),
            order: Joi.string().valid('asc', 'desc').default('asc')
        });

        const result = schema.validate(query, { allowUnknown: true });
        return result.error ? { page: 1, limit: 20, order: 'asc' } : result.value;
    }

    /**
   * Validate date range
   * @param {string} startDate - Start date (YYYY-MM-DD)
   * @param {string} endDate - End date (YYYY-MM-DD)
   * @returns {Object} Validation result
   */
    validateDateRange(startDate, endDate) {
        const schema = Joi.object({
            startDate: Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).required(),
            endDate: Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).required()
        }).custom((value, helpers) => {
            const start = new Date(value.startDate);
            const end = new Date(value.endDate);

            if (start > end) {
                return helpers.error('any.invalid', { message: 'Start date must be before end date' });
            }

            // Limit range to 1 year
            const daysDiff = (end - start) / (1000 * 60 * 60 * 24);
            if (daysDiff > 365) {
                return helpers.error('any.invalid', { message: 'Date range cannot exceed 365 days' });
            }

            return value;
        });

        return schema.validate({ startDate, endDate });
    }

    /**
   * Rate limiting validation
   * @param {string} clientId - Client identifier
   * @param {number} maxRequests - Maximum requests allowed
   * @param {number} windowMs - Time window in milliseconds
   * @returns {boolean} Whether request is allowed
   */
    checkRateLimit(clientId, maxRequests = 100, windowMs = 60000) {
        if (!this.rateLimitStore) {
            this.rateLimitStore = new Map();
        }

        const now = Date.now();
        const clientData = this.rateLimitStore.get(clientId) || { requests: [], windowStart: now };

        // Remove old requests outside the window
        clientData.requests = clientData.requests.filter(timestamp => now - timestamp < windowMs);

        // Check if limit exceeded
        if (clientData.requests.length >= maxRequests) {
            return false;
        }

        // Add current request
        clientData.requests.push(now);
        this.rateLimitStore.set(clientId, clientData);

        return true;
    }

    /**
   * Validate API response against schema
   * @param {string} schemaName - Name of the schema to validate against
   * @param {any} data - Response data to validate
   * @param {Object} options - Validation options
   * @returns {Object} Validation result
   */
    validateResponse(schemaName, data, options = {}) {
        const result = this.validate(schemaName, data, {
            abortEarly: false,
            allowUnknown: true, // Allow extra fields in responses
            stripUnknown: false, // Don't strip unknown fields
            ...options
        });

        if (!result.isValid) {
            logger.warn(`API response validation failed for ${schemaName}:`, {
                errors: result.details,
                dataPreview: JSON.stringify(data).substring(0, 200)
            });
        }

        return result;
    }

    /**
   * Middleware for validating API responses
   * @param {string} schemaName - Schema to validate against
   * @returns {Function} Express middleware function
   */
    responseValidator(schemaName) {
        return (req, res, next) => {
            // Store original json method
            const originalJson = res.json.bind(res);

            // Override json method to validate response
            res.json = (data) => {
                // Only validate successful responses
                if (res.statusCode >= 200 && res.statusCode < 300) {
                    const result = this.validateResponse(schemaName, data);
                    if (!result.isValid) {
                        // Log validation errors but don't block the response
                        logger.warn(`Response validation failed for ${req.method} ${req.path}`, {
                            schema: schemaName,
                            errors: result.details
                        });
                    }
                }
                return originalJson(data);
            };

            next();
        };
    }
}

module.exports = ValidationService;
