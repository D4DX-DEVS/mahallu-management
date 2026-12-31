import { Request, Response, NextFunction } from 'express';
import { ActivityLog } from '../models/Social';
import { AuthRequest } from './authMiddleware';
import mongoose from 'mongoose';

// Helper function to extract entity type from route path
const getEntityTypeFromPath = (path: string): string => {
  // Remove /api prefix and get the first segment
  const segments = path.replace(/^\/api\//, '').split('/');
  const entityType = segments[0] || 'unknown';
  
  // Map common route names to entity types
  const entityTypeMap: Record<string, string> = {
    'auth': 'authentication',
    'users': 'user',
    'families': 'family',
    'members': 'member',
    'institutes': 'institute',
    'programs': 'program',
    'madrasa': 'madrasa',
    'committees': 'committee',
    'meetings': 'meeting',
    'registrations': 'registration',
    'collectibles': 'collectible',
    'social': 'social',
    'reports': 'report',
    'notifications': 'notification',
    'master-accounts': 'masterAccount',
    'tenants': 'tenant',
    'dashboard': 'dashboard',
  };

  return entityTypeMap[entityType] || entityType;
};

// Helper function to extract entity ID from request
const getEntityId = (req: Request): mongoose.Types.ObjectId | undefined => {
  // Try to get from params first (for GET, PUT, DELETE)
  if (req.params.id) {
    try {
      return new mongoose.Types.ObjectId(req.params.id);
    } catch {
      return undefined;
    }
  }

  // Try to get from body (for POST, PUT)
  if (req.body?._id) {
    try {
      return new mongoose.Types.ObjectId(req.body._id);
    } catch {
      return undefined;
    }
  }

  if (req.body?.id) {
    try {
      return new mongoose.Types.ObjectId(req.body.id);
    } catch {
      return undefined;
    }
  }

  return undefined;
};

// Helper function to get action description from HTTP method
const getActionFromMethod = (method: string, entityType: string): string => {
  const methodMap: Record<string, string> = {
    'GET': 'view',
    'POST': 'create',
    'PUT': 'update',
    'PATCH': 'update',
    'DELETE': 'delete',
  };

  const action = methodMap[method] || method.toLowerCase();
  return `${action} ${entityType}`;
};

// Helper function to sanitize sensitive data from request body
// Matches by substring, case-insensitively, at any depth: `currentPassword`, `newPassword`,
// `preAuthToken`, `phoneOtp` and `bankAccount.accountNumber`-style nesting all have to be
// caught, not only a top-level key spelled exactly `password`. The log is readable by admins.
const SENSITIVE_KEY = /pass(word|wd)?|token|secret|api[-_]?key|authorization|otp|pin$/i;

export const sanitizeRequestBody = (body: any, depth = 0): any => {
  if (!body || typeof body !== 'object' || depth > 6) return body;
  if (Array.isArray(body)) return body.map((item) => sanitizeRequestBody(item, depth + 1));

  const sanitized: Record<string, any> = {};
  for (const [key, value] of Object.entries(body)) {
    if (SENSITIVE_KEY.test(key) && value) {
      sanitized[key] = '***REDACTED***';
    } else {
      sanitized[key] = sanitizeRequestBody(value, depth + 1);
    }
  }
  return sanitized;
};

// Helper function to get client IP address
const getClientIp = (req: Request): string => {
  // `req.ip` follows the app's `trust proxy` setting (TRUST_PROXY): the forwarded address is used
  // only when a proxy we trust put it there. Reading X-Forwarded-For / X-Real-IP directly let any
  // client choose the IP written to the audit log.
  return req.ip || req.socket.remoteAddress || 'unknown';
};

// Activity logging middleware
export const activityLogger = async (
  req: AuthRequest | Request,
  res: Response,
  next: NextFunction
) => {
  // Skip logging for health checks and certain endpoints
  // The public election link carries a voter's phone number and date of birth: never stored in the log.
  const skipPaths = ['/api/health', '/api/auth/login', '/api/auth/verify-otp', '/api/election-vote'];
  if (skipPaths.some(path => req.path.startsWith(path))) {
    return next();
  }

  const startTime = Date.now();
  const originalSend = res.send.bind(res);
  const originalJson = res.json.bind(res);

  // Capture request details (available at middleware execution time)
  const requestBody = sanitizeRequestBody(req.body);
  const entityType = getEntityTypeFromPath(req.path);
  const entityId = getEntityId(req);
  const action = getActionFromMethod(req.method, entityType);
  const ipAddress = getClientIp(req);
  const userAgent = req.headers['user-agent'] || 'unknown';

  // Express rewrites `req.path` to the router-relative path once a mounted
  // router takes over, so by the time a response is sent it reads "/" for every
  // request — the audit trail recorded no route at all. Both are read here,
  // before the routers run.
  const endpoint = (req.originalUrl || req.url || '').split('?')[0];
  const query =
    req.query && typeof req.query === 'object' && Object.keys(req.query).length > 0
      ? req.query
      : undefined;
  // Helper function to safely convert tenantId to ObjectId and get user info
  const getUserInfo = (request: Request): { userId?: mongoose.Types.ObjectId; tenantId?: mongoose.Types.ObjectId } => {
    const authReq = request as AuthRequest;
    const userId = authReq.user?._id;
    
    let tenantId: mongoose.Types.ObjectId | undefined;
    if (authReq.tenantId) {
      // tenantId is always a string in AuthRequest, so we need to convert it
      try {
        tenantId = new mongoose.Types.ObjectId(authReq.tenantId);
      } catch {
        // Invalid ObjectId format, skip
      }
    }

    return { userId, tenantId };
  };

  /*
   * One log per request.
   *
   * `res.json` delegates to `res.send` inside Express, so overriding both wrote
   * the same request twice — every JSON response cost two inserts, doubling the
   * write load on the activity collection and duplicating every audit row.
   * Whichever method finishes the response writes; the other is a no-op.
   */
  let logged = false;

  const writeLog = (body?: any) => {
    if (logged) return;
    logged = true;

    const statusCode = res.statusCode;
    const { userId, tenantId } = getUserInfo(req);

    const logData: any = {
      action,
      entityType,
      httpMethod: req.method,
      endpoint,
      ipAddress,
      userAgent,
      statusCode,
      requestBody:
        requestBody && typeof requestBody === 'object' && Object.keys(requestBody).length > 0
          ? requestBody
          : undefined,
      details: {
        responseTime: `${Date.now() - startTime}ms`,
        query,
      },
    };

    if (tenantId) {
      logData.tenantId = tenantId;
    }

    if (userId) {
      logData.userId = userId;
    }

    if (entityId) {
      logData.entityId = entityId;
    }

    // Add error message if status code indicates error
    if (statusCode >= 400) {
      logData.errorMessage = body?.message || `HTTP ${statusCode}`;
      // Don't log full error response for security
      logData.responseData = { success: false, message: body?.message };
    } else if (body && typeof body === 'object') {
      // Only log success response structure, not full data
      logData.responseData = {
        success: body.success !== undefined ? body.success : true,
        dataCount: Array.isArray(body.data) ? body.data.length : body.data ? 1 : 0,
      };
    }

    // Save log asynchronously (don’t block response)
    // Only log if we have at least tenantId or it is a user-level action
    if (logData.tenantId || logData.userId) {
      ActivityLog.create(logData).catch((err) => {
        console.error('Failed to create activity log:', err);
      });
    }
  };

  res.json = function (body: any) {
    writeLog(body);
    return originalJson(body);
  };

  res.send = function (body: any) {
    writeLog(typeof body === 'object' ? body : undefined);
    return originalSend(body);
  };
  next();
};

