import { createFileRoute } from '@tanstack/react-router'
import { SpecsShell } from '#/features/specs/specs-shell'

export const Route = createFileRoute('/')({ component: SpecsShell })
