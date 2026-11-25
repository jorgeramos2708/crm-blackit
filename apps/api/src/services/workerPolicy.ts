import { isAuthScopeV2Enabled } from "./scope.js";

export function shouldRunLegacyWorkerLoops(): boolean {
  // Graph consume/renew, stalled y cleanup no tienen un actor de ejecución
  // persistente. Con V2 no se les permite actuar como service role global.
  return !isAuthScopeV2Enabled();
}
