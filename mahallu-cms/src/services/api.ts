import axios from 'axios';
import { useAuthStore } from '@/store/authStore';
import { resolveApiBaseUrl } from '@/config/apiUrl';
import { toast } from '@/store/toastStore';
import { setAuthNotice } from '@/utils/authNotice';

const API_MAX_LIST_LIMIT = 100;

// Throws in a production bundle that has no (or a local) API URL, instead of silently calling localhost.
export const API_BASE_URL = resolveApiBaseUrl({
  VITE_API_URL: import.meta.env.VITE_API_URL,
  VITE_ALLOW_LOCAL_API: import.meta.env.VITE_ALLOW_LOCAL_API,
  PROD: import.meta.env.PROD,
});

export const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor for auth token and tenant ID
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }

    // FormData must not inherit the JSON default — the browser sets multipart/form-data with boundary
    if (config.data instanceof FormData) {
      config.headers.delete?.('Content-Type');
      delete (config.headers as Record<string, unknown>)['Content-Type'];
    }

    // Keep older callers from sending limits the API intentionally rejects.
    // Services that need every row page through the endpoint; this guard keeps
    // a stale dropdown/export call from turning into a 400 for the whole page.
    if (config.params && typeof config.params === 'object' && !(config.params instanceof URLSearchParams)) {
      const requestedLimit = Number((config.params as Record<string, unknown>).limit);
      if (Number.isFinite(requestedLimit) && requestedLimit > API_MAX_LIST_LIMIT) {
        config.params = { ...(config.params as Record<string, unknown>), limit: API_MAX_LIST_LIMIT };
      }
    }

    // Add tenant ID header for tenant-based data filtering
    const { currentTenantId, isSuperAdmin, user, currentInstituteId } = useAuthStore.getState();

    // A caller (e.g. RoleSwitcher's tenant-scoped picker) may already have set
    // an explicit x-tenant-id on this request to query a tenant other than the
    // one currently selected in TenantSwitcher. That explicit choice must win —
    // never let the ambient tenant silently override it.
    const hasExplicitTenantHeader = config.headers['x-tenant-id'] !== undefined;

    if (!hasExplicitTenantHeader) {
      // For super admin: use selected tenant or no tenant (to see all)
      if (isSuperAdmin) {
        if (currentTenantId) {
          config.headers['x-tenant-id'] = currentTenantId;
        }
      } else {
        // For regular users: always use their assigned tenant
        const tenantId = currentTenantId || user?.tenantId;
        if (tenantId) {
          config.headers['x-tenant-id'] = tenantId;
        }
      }
    }

    // Add institute ID header for institute-scoped users
    if (currentInstituteId) {
      config.headers['x-institute-id'] = currentInstituteId;
    }

    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Helper function to transform MongoDB _id to id
const transformId = (data: any): any => {
  if (data === null || data === undefined) return data;

  if (Array.isArray(data)) {
    return data.map(transformId);
  }

  if (typeof data === 'object') {
    const transformed: any = {};
    for (const key in data) {
      if (key === '_id') {
        const rawId = data[key];
        if (rawId == null) {
          // A grouped aggregation can bucket under `_id: null` — calling
          // .toString() on it threw inside the interceptor and failed the whole
          // response, so a chart with one unlabelled bucket broke its page.
          transformed.id = rawId;
        } else if (typeof rawId === 'object') {
          /*
           * `$group` keys are often composite — `{ ledgerId, ledgerName }`,
           * `{ instituteId, month, year }`, `{ name, age }`. Stringifying those
           * produced the literal "[object Object]", so the salary summary, the
           * income & expenditure report and the duplicate finder all lost the
           * very field they were grouped by. A composite key is data, not an id.
           */
          transformed.id = transformId(rawId);
        } else {
          transformed.id = String(rawId);
        }
      } else if (key === 'tenantId' && data[key] && typeof data[key] === 'object' && data[key]._id) {
        transformed[key] = {
          ...data[key],
          id: data[key]._id.toString(),
        };
        delete transformed[key]._id;
      } else if (key === 'familyId' && data[key] && typeof data[key] === 'object' && data[key]._id) {
        const ref = data[key];
        if (ref.houseName !== undefined) {
          transformed[key] = transformId(ref);
        } else {
          transformed[key] = ref._id.toString();
        }
      } else if (key === 'memberId' && data[key] && typeof data[key] === 'object' && data[key]._id) {
        const ref = data[key];
        if (ref.name !== undefined || ref.familyName !== undefined || ref.familyId) {
          transformed[key] = transformId(ref);
        } else {
          transformed[key] = ref._id.toString();
        }
      } else {
        transformed[key] = transformId(data[key]);
      }
    }
    return transformed;
  }

  return data;
};

/*
 * Endpoints where a 401 means "those details are wrong", not "your session ended".
 *
 * The interceptor used to treat every 401 the same way: clear the token and
 * hard-navigate to /login. So a mistyped password reloaded the sign-in page
 * before its own error could be read, and — worse — typing the wrong *current*
 * password in Change password signed the user out of a working session. These
 * four answer 401 as a verdict on the credentials in the request body, and the
 * calling screen shows that verdict itself.
 */
const CREDENTIAL_CHECK_PATHS = [
  '/auth/login',
  '/auth/verify-otp',
  '/auth/select-account',
  '/auth/change-password',
];

const isCredentialCheck = (url?: string): boolean =>
  !!url && CREDENTIAL_CHECK_PATHS.some((p) => url.startsWith(p) || url.includes(p));

/**
 * True when the request went out with a token that is no longer the stored one: a password change or an
 * account switch replaced it while the request was in flight. Its 401 describes the OLD session and must
 * not sign out the new one.
 */
const sentWithReplacedToken = (config?: { headers?: unknown }): boolean => {
  const headers = config?.headers as { Authorization?: unknown } | undefined;
  const sent = String(headers?.Authorization ?? '').replace(/^Bearer\s+/i, '');
  const current = localStorage.getItem('token');
  return !!sent && !!current && sent !== current;
};

const SUSPENDED_FALLBACK = 'This Mahallu is currently suspended. Please contact the platform administrator.';

/** Ends this tab's session and shows the sign-in page (with `notice`, when there is one to show). */
const endSession = (notice?: string) => {
  localStorage.removeItem('token');
  useAuthStore.getState().logout();
  // Already on the sign-in screen: let the page show its own message
  // instead of reloading it out from under the user.
  if (window.location.pathname !== '/login') {
    if (notice) setAuthNotice(notice);
    window.location.href = '/login';
  }
};

// Response interceptor for error handling and data transformation
api.interceptors.response.use(
  (response) => {
    // Transform _id to id in response data
    if (response.data && response.data.data) {
      response.data.data = transformId(response.data.data);
    }
    return response;
  },
  (error) => {
    const status = error.response?.status;
    if (!isCredentialCheck(error.config?.url) && !sentWithReplacedToken(error.config)) {
      if (status === 401) {
        endSession();
      } else if (status === 403 && error.response?.data?.code === 'TENANT_SUSPENDED') {
        // The whole Mahallu was suspended: every call from this session is refused from now on, so it
        // is ended like an expired one, and the sign-in page says why.
        const message = error.response?.data?.message;
        endSession(typeof message === 'string' && message.length <= 200 ? message : SUSPENDED_FALLBACK);
      }
    }
    return Promise.reject(error);
  }
);

export default api;

/**
 * A list endpoint that answers without its array — a 200 whose body omits
 * `data`, a proxy that rewrote the envelope, a controller that changed shape —
 * used to hand `undefined` to a page that immediately called `.map()` on it.
 * React unmounts on that throw, so one odd response blanked the whole screen.
 *
 * Services declare these methods as returning an array. This makes that true:
 * anything that isn't a list becomes an empty one, and the page shows its
 * empty state instead of disappearing.
 */
export const asList = <T,>(value: T[] | null | undefined): T[] => (Array.isArray(value) ? value : []);

/**
 * The largest page the API will serve.
 *
 * Every list route validates `limit` with `isInt({ min: 1, max: 100 })`, so a
 * call that asked for `limit: 10000` (or 200) to mean "everything" was answered
 * with a 400 — which, in a `.catch(() => setX([]))`, showed up as an empty
 * dropdown or an empty export rather than as an error.
 */
export const MAX_PAGE_LIMIT = 100;

/**
 * Every page of a list endpoint, in order.
 *
 * Use where a screen genuinely needs the whole set — a picker, an export, a
 * total. `fetchPage` receives `{ page, limit }` and returns whatever the
 * service returns, so it composes with any extra filters the caller adds.
 *
 * At most `maxPages` pages are read (200 x 100 = 20,000 rows). If that cap is reached while the list
 * still has more, the person is told: an export or picker that is silently cut short looks complete.
 */
export const fetchAllPages = async <T,>(
  fetchPage: (params: { page: number; limit: number }) => Promise<{
    data: T[];
    pagination?: { totalPages?: number; total?: number } | null;
  }>,
  maxPages = 200
): Promise<T[]> => {
  const all: T[] = [];
  let capped = true;
  for (let page = 1; page <= maxPages; page += 1) {
    const result = await fetchPage({ page, limit: MAX_PAGE_LIMIT });
    const rows = asList(result?.data);
    all.push(...rows);
    // A short page is the last page, whether or not the endpoint paginates.
    if (rows.length < MAX_PAGE_LIMIT) {
      capped = false;
      break;
    }
    const totalPages = result?.pagination?.totalPages;
    if (totalPages != null && page >= totalPages) {
      capped = false;
      break;
    }
  }
  if (capped) {
    toast.warning(
      `Only the first ${all.length.toLocaleString()} rows were loaded and there are more. Narrow the filters and try again to get the rest.`
    );
  }
  return all;
};
