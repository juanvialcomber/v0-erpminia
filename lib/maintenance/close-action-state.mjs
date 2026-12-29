/**
 * The closure button reflects server-owned actor permission; photos are optional.
 * Evidence can be attached before or after the technical close.
 * @param {{canEdit:boolean,canDeclare:boolean,fluidReady:boolean,evidenceReady:boolean,evidenceCount:number,hasError:boolean}} state
 * @returns {'view_only'|'error'|'loading'|'ready'}
 */
export function classifyCloseAction(state) {
  if (!state.canEdit) return 'view_only';
  if (state.hasError) return 'error';
  if (!state.fluidReady) return 'loading';
  if (!state.canDeclare) return 'view_only';
  return 'ready';
}
