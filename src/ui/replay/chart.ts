/**
 * The chart the exporter draws with. INTEGRATION: once the real renderer is
 * merged, replace the line below with
 *   export { createChartRenderer as createRenderer } from '../map/renderer';
 * and delete `dev/`.
 */
export { createStandInRenderer as createRenderer } from './dev/standIn';
