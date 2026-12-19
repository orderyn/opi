export interface ServiceConfig {
  id: string
  name: string
  baseUrl: string
  specPath: string
}

export interface Environment {
  id: string
  name: string
  services: ServiceConfig[]
  /** The service that owns login, refresh and the vendor session. */
  authServiceId: string
  pollIntervalSeconds: number
}

const SPEC_PATH = '/v3/api-docs'

function localService(id: string): ServiceConfig {
  return {
    id,
    name: `${id}-service`,
    baseUrl: `https://orderlyn.${id}.localhost`,
    specPath: SPEC_PATH,
  }
}

/** Caddy serves these over HTTPS with its own local CA (see DESIGN.md 2.1). */
export const LOCAL_ENVIRONMENT: Environment = {
  id: 'local',
  name: 'Local',
  services: ['auth', 'product', 'inventory', 'notification', 'storage'].map(
    localService,
  ),
  authServiceId: 'auth',
  pollIntervalSeconds: 5,
}

export function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
}

export function specUrl(service: ServiceConfig): string {
  return joinUrl(service.baseUrl, service.specPath)
}

export function authService(env: Environment): ServiceConfig {
  const service = env.services.find((s) => s.id === env.authServiceId)
  if (!service) {
    throw new Error(
      `Environment '${env.id}' has no service '${env.authServiceId}'`,
    )
  }
  return service
}
