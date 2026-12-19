import type { Environment, ServiceConfig } from './model'
import { DEFAULT_POLL_SECONDS, DEFAULT_SPEC_PATH } from './model'

function service(id: string): ServiceConfig {
  return {
    id,
    name: `${id}-service`,
    baseUrl: `https://orderlyn.${id}.localhost`,
    specPath: DEFAULT_SPEC_PATH,
  }
}

/**
 * The Orderlyn services on a developer machine (Caddy serves them over HTTPS with its own local CA),
 * with the Orderlyn login and the vendor session as auth profiles. A starting point to copy from.
 */
export function orderlynLocal(): Environment {
  return {
    id: 'local',
    name: 'Orderlyn local',
    services: ['auth', 'product', 'inventory', 'notification', 'storage'].map(
      service,
    ),
    auth: [
      {
        kind: 'login',
        id: 'user',
        name: 'User',
        headerName: 'Authorization',
        scheme: 'Bearer',
        serviceId: 'auth',
        login: {
          path: '/api/v1/auth/login',
          body: '{ "email": "{{email}}", "rawPassword": "{{password}}" }',
        },
        tokens: {
          access: 'access_token|accessToken',
          refresh: 'refresh_token|refreshToken',
          expiresIn: 'expires_in|expiresIn',
        },
        refresh: {
          path: '/api/v1/auth/refresh',
          body: '{ "refreshToken": "{{refreshToken}}" }',
        },
        logout: {
          path: '/api/v1/auth/logout',
          body: '{ "refreshToken": "{{refreshToken}}" }',
        },
      },
      {
        kind: 'exchange',
        id: 'vendor',
        name: 'Vendor',
        headerName: 'Authorization',
        scheme: 'Bearer',
        from: 'user',
        serviceId: 'auth',
        call: {
          path: '/api/v1/auth/vendor/session',
          body: '{ "vendorId": "{{vendorId}}" }',
        },
        tokens: {
          access: 'access_token|accessToken',
          expiresIn: 'expires_in|expiresIn',
        },
      },
    ],
    pollIntervalSeconds: DEFAULT_POLL_SECONDS,
  }
}
