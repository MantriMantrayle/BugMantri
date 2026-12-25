import type { CheckModule } from '../context';
import { reconModule } from './recon';
import { headersModule, cookiesModule, methodsModule, corsModule } from './web';
import { xssModule, sqliModule, redirectModule, traversalModule } from './injection';
import { exposuresModule } from './exposures';
import { ssrfModule } from './ssrf';
import { csrfModule } from './csrf';
import { idorModule } from './idor';
import { captchaModule } from './captcha';
import { tlsModule } from './tls';
import { nucleiModule } from './nuclei';
import { sstiModule } from './ssti';
import { domxssModule } from './domxss';
import { accessModule } from './access';

// Order matters: recon always runs first and populates the parameter/form surface.
export const MODULES: CheckModule[] = [
  reconModule,
  headersModule,
  cookiesModule,
  methodsModule,
  corsModule,
  tlsModule,
  exposuresModule,
  xssModule,
  sqliModule,
  redirectModule,
  traversalModule,
  ssrfModule,
  sstiModule,
  domxssModule,
  csrfModule,
  accessModule,
  idorModule,
  captchaModule,
  nucleiModule,
];

export const MODULE_MAP: Record<string, CheckModule> = Object.fromEntries(MODULES.map((m) => [m.id, m]));

export const DEFAULT_MODULE_FLAGS: Record<string, boolean> = Object.fromEntries(MODULES.map((m) => [m.id, true]));
