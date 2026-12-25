import type { CheckModule } from '../context';
import { runIdorTest } from '../idor';

export const idorModule: CheckModule = {
  id: 'idor',
  name: 'IDOR (two accounts + temp mail)',
  description:
    'Registers two real accounts with temporary email inboxes, signs both in with separate sessions, and checks whether account B can read account A\'s objects.',
  run: async (ctx) => {
    ctx.log('info', 'IDOR: looking for a registration form to create two test accounts…');
    await runIdorTest(ctx);
  },
};
