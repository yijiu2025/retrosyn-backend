const PROJECT_STATUS = Object.freeze(['draft', 'active', 'completed', 'archived']);
const ROUTE_CREATION_MODES = Object.freeze(['auto_multi', 'auto_step', 'manual_step', 'manual_draw', 'mixed']);
const STEP_ORIGIN = Object.freeze(['model', 'manual', 'drawn', 'imported']);
const STEP_STATUS = Object.freeze(['draft', 'confirmed', 'verified', 'failed']);
const EXPERIMENT_STATUS = Object.freeze(['planned', 'running', 'completed', 'failed']);
const EVENT_TYPES = Object.freeze([
  'photo',
  'tlc',
  'observation',
  'addition',
  'sampling',
  'condition',
  'endpoint',
  'other'
]);
const MESSAGE_TYPES = Object.freeze(['job', 'sync', 'share', 'system', 'quota']);

export {
  PROJECT_STATUS,
  ROUTE_CREATION_MODES,
  STEP_ORIGIN,
  STEP_STATUS,
  EXPERIMENT_STATUS,
  EVENT_TYPES,
  MESSAGE_TYPES
};
