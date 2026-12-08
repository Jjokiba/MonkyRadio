import { RadioSession } from '../audio/player.js';
import { UserError } from './context.js';
import type { Context } from './context.js';
import { requireVoice } from './voice.js';

export async function stop(ctx: Context): Promise<void> {
  const session = RadioSession.get(ctx.member.guild.id);
  if (!session) throw new UserError('Não estou em nenhum canal de voz.');
  requireVoice(ctx);
  session.leave();
  await ctx.dismiss();
}
