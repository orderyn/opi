import { joinUrl } from '#/features/environments/model'
import type { Environment } from '#/features/environments/model'
import type { ParsedOperation } from '#/lib/openapi/types'
import { MethodBadge } from './method-badge'

interface ParameterRow {
  name: string
  location: string
  required: boolean
  type: string
  description: string
}

function readParameters(operation: ParsedOperation): ParameterRow[] {
  return operation.parameters.map((raw) => {
    const p = raw as {
      name?: string
      in?: string
      required?: boolean
      description?: string
      schema?: { type?: string; format?: string }
    }
    const type = p.schema?.type ?? 'any'
    return {
      name: p.name ?? '?',
      location: p.in ?? '?',
      required: p.required === true,
      type: p.schema?.format ? `${type} (${p.schema.format})` : type,
      description: p.description ?? '',
    }
  })
}

/** What the spec says about one operation. Sending it comes with the request editor. */
export function OperationView({
  environment,
  serviceId,
  operation,
}: {
  environment: Environment
  serviceId: string
  operation: ParsedOperation
}) {
  const service = environment.services.find((s) => s.id === serviceId)
  const parameters = readParameters(operation)
  const responseCodes = Object.keys(
    (operation.responses as object | null) ?? {},
  )

  return (
    <article className="flex max-w-3xl flex-col gap-5 p-8">
      <header className="flex flex-col gap-2">
        <div className="flex items-center gap-3">
          <MethodBadge method={operation.method} />
          <h1 className="font-mono text-lg font-semibold break-all">
            {operation.path}
          </h1>
        </div>
        {service && (
          <p className="font-mono text-xs text-muted-foreground break-all">
            {joinUrl(service.baseUrl, operation.path)}
          </p>
        )}
        {operation.summary && <p className="text-sm">{operation.summary}</p>}
        <p className="text-xs text-muted-foreground">
          {service?.name}
          {operation.tags.length > 0 && ` · ${operation.tags.join(', ')}`}
          {operation.operationId && ` · ${operation.operationId}`}
          {operation.deprecated && ' · deprecated'}
        </p>
      </header>

      <section>
        <h2 className="mb-2 text-sm font-semibold">Parameters</h2>
        {parameters.length === 0 ? (
          <p className="text-sm text-muted-foreground">None.</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="py-1 pr-4 font-medium">Name</th>
                <th className="py-1 pr-4 font-medium">In</th>
                <th className="py-1 pr-4 font-medium">Type</th>
                <th className="py-1 font-medium">Required</th>
              </tr>
            </thead>
            <tbody>
              {parameters.map((p) => (
                <tr key={`${p.location}:${p.name}`} className="border-t">
                  <td className="py-1.5 pr-4 font-mono text-xs">{p.name}</td>
                  <td className="py-1.5 pr-4">{p.location}</td>
                  <td className="py-1.5 pr-4">{p.type}</td>
                  <td className="py-1.5">{p.required ? 'yes' : 'no'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="flex gap-8 text-sm">
        <div>
          <h2 className="mb-1 font-semibold">Request body</h2>
          <p className="text-muted-foreground">
            {operation.requestBody ? 'Yes' : 'None'}
          </p>
        </div>
        <div>
          <h2 className="mb-1 font-semibold">Responses</h2>
          <p className="font-mono text-xs text-muted-foreground">
            {responseCodes.length > 0
              ? responseCodes.join(', ')
              : 'none declared'}
          </p>
        </div>
      </section>
    </article>
  )
}
