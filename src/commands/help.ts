import { config } from '../config.js';

// Discord does not render Markdown tables, so this is aligned text in a code block.
// Keep rows short: long lines wrap on phones and break the table.
const ROWS: [command: string, result: string][] = [
  ['p Rússia', 'Toca a capital do país'],
  ['p cidade Roma', 'Toca a cidade'],
  ['p Roma, Itália', 'Cidade de um país'],
  ['p 2', 'Vai para a rádio nº 2'],
  ['n', 'Próxima rádio'],
  ['r', 'Aleatória do mundo'],
  ['list', 'Lista as rádios'],
  ['list 2', 'Página 2 da lista'],
  ['np', 'Mostra a rádio atual'],
  ['fav 1', 'Toca sua favorita nº 1'],
  ['fav list', 'Lista suas favoritas'],
  ['fav remove 1', 'Remove a favorita nº 1'],
  ['s', 'Para e sai do canal'],
  ['h', 'Mostra esta ajuda'],
];

function table(header: [string, string], rows: [string, string][]): string {
  const all = [header, ...rows];
  const left = Math.max(...all.map(([cell]) => cell.length));
  const right = Math.max(...all.map(([, cell]) => cell.length));
  const [head, ...body] = all.map(([a, b]) => `${a.padEnd(left)} │ ${b}`);
  return [head, `${'─'.repeat(left)}─┼─${'─'.repeat(right)}`, ...body].join('\n');
}

/** Added to errors, instead of teaching single commands in each one. */
export const HELP_HINT = `Use \`/radio ajuda\` ou \`${config.prefix}help\`.`;

export const HELP = [
  '**📻 Comandos da rádio**',
  '```',
  table(['Comando', 'Resultado'], ROWS.map(([command, result]) => [config.prefix + command, result])),
  '```',
  'Também funciona com `/radio` e `/favorites`.',
].join('\n');
