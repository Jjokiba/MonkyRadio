import { PermissionFlagsBits } from 'discord.js';
import type { VoiceBasedChannel } from 'discord.js';
import { RadioSession } from '../audio/player.js';
import { UserError } from './context.js';
import type { Context } from './context.js';
import { HELP_HINT } from './help.js';

/** The user's voice channel, checked for permissions. */
export function requireVoice(ctx: Context): VoiceBasedChannel {
  const channel = ctx.member.voice.channel;
  if (!channel) throw new UserError('Entre em um canal de voz primeiro.');
  const session = RadioSession.get(channel.guild.id);
  if (session && session.channelId !== channel.id && session.listenerCount() > 0) {
    throw new UserError(`Já estou tocando em <#${session.channelId}>. Entre lá para controlar a rádio.`);
  }
  const me = channel.guild.members.me;
  const permissions = me && channel.permissionsFor(me);
  if (!permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak])) {
    throw new UserError('Preciso das permissões de Conectar e Falar no seu canal de voz.');
  }
  if (channel.full && session?.channelId !== channel.id && !permissions.has(PermissionFlagsBits.MoveMembers)) {
    throw new UserError('Seu canal de voz está cheio.');
  }
  return channel;
}

/** The session and its current station, or an error when nothing is playing. */
export function requireTuned(ctx: Context) {
  const session = RadioSession.get(ctx.member.guild.id);
  if (!session?.current) throw new UserError(`Nenhuma rádio tocando. ${HELP_HINT}`);
  return { session, current: session.current };
}
