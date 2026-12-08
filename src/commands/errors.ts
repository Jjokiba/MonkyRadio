import { AllStationsFailedError, NotOwnerError, SupersededError } from '../audio/player.js';
import { RadioGardenError } from '../radiogarden/client.js';
import { UserError } from './context.js';
import { HELP_HINT } from './help.js';

export const NOT_OWNER = 'Outra pessoa está controlando a rádio. Espere essa pessoa sair do canal.';

/** The message shown to the user. Unexpected errors are also logged. */
export function describe(error: unknown): string {
  if (error instanceof UserError) return error.message;
  if (error instanceof SupersededError) return 'Cancelado.';
  if (error instanceof NotOwnerError) return NOT_OWNER;
  if (error instanceof AllStationsFailedError) return `Nenhuma das rádios que tentei respondeu. ${HELP_HINT}`;
  console.error('[command]', error);
  if (error instanceof RadioGardenError) return 'Serviço do Radio Garden indisponível.';
  return 'Algo deu errado. Tente de novo.';
}
