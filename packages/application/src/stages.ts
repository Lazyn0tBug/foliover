import { STAGES } from '../../domain/src/research/stages.ts';
import type { UseCaseContext } from './context.ts';

/** 五个环节（立项、日常管理、初验、终验、交付），固定不变，不由业务管理员维护。 */
export async function listStages(_ctx: UseCaseContext) {
  return { stages: [...STAGES] };
}
