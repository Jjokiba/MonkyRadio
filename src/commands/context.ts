import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags,
} from 'discord.js';
import type { ChatInputCommandInteraction, GuildMember, Message, MessageEditOptions } from 'discord.js';

/** A problem to show to the user as is. */
export class UserError extends Error {}

/** Hides the difference between `r!` messages and slash commands. */
export interface Context {
  member: GuildMember;
  channelId: string;
  /** The first call answers; later calls edit that answer. */
  reply(content: string, components?: MessageEditOptions['components']): Promise<Message>;
  /** Removes the answer, if any, when the result is shown elsewhere. */
  dismiss(): Promise<unknown>;
}

export function messageContext(message: Message<true>, member: GuildMember): Context {
  let answer: Message | undefined;
  return {
    member,
    channelId: message.channelId,
    dismiss: async () => answer?.delete(),
    async reply(content, components = []) {
      answer = answer
        ? await answer.edit({ content, components })
        : await message.reply({ content, components, flags: MessageFlags.SuppressEmbeds });
      return answer;
    },
  };
}

/** The interaction must be deferred already. */
export function interactionContext(interaction: ChatInputCommandInteraction<'cached'>): Context {
  return {
    member: interaction.member,
    channelId: interaction.channelId,
    dismiss: () => interaction.deleteReply(),
    reply: (content, components = []) =>
      interaction.editReply({ content, components, flags: MessageFlags.SuppressEmbeds }),
  };
}

/** Shows one button per option and returns the chosen position, or null after 20 s. */
export async function choose(ctx: Context, question: string, options: string[]): Promise<number | null> {
  const buttons = options.map((label, i) =>
    new ButtonBuilder().setCustomId(String(i)).setLabel(label.slice(0, 80)).setStyle(ButtonStyle.Secondary),
  );
  const message = await ctx.reply(question, [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)]);
  try {
    const click = await message.awaitMessageComponent({
      componentType: ComponentType.Button,
      time: 20_000,
      filter: (i) => {
        if (i.user.id === ctx.member.id) return true;
        i.reply({ content: 'Só quem usou o comando pode escolher.', flags: MessageFlags.Ephemeral }).catch(() => {});
        return false;
      },
    });
    await click.update({ content: 'Sintonizando...', components: [] });
    return Number(click.customId);
  } catch {
    await ctx.reply('Tempo esgotado. Use o comando de novo.');
    return null;
  }
}
