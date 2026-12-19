import { Outlet, createRootRoute } from '@tanstack/react-router'
import { AppBar } from '#/components/app-bar'

export const Route = createRootRoute({
  component: () => (
    <div className="flex h-screen flex-col">
      <AppBar />
      <div className="min-h-0 flex-1">
        <Outlet />
      </div>
    </div>
  ),
})
