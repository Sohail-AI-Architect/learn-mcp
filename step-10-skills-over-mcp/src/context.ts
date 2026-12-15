import { AsyncLocalStorage } from "node:async_hooks";
import type { TenantContext } from "./tenant";

export type RequestContext = {
  tenant: TenantContext;
};

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithContext<T>(ctx: RequestContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

export function getContext(): RequestContext {
  const ctx = storage.getStore();
  if (!ctx) {
    throw new Error("No request context. This tool must be called through the authenticated /mcp endpoint.");
  }
  return ctx;
}

export function getTenant(): TenantContext {
  return getContext().tenant;
}