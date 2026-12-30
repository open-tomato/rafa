/**
 * A quest on `connectQuest`. It shows each event it got on its terminal and
 * ends at `stop` the way its argument names. It calls `process.exit` in the
 * case `exit` alone, so in the others what lets it end is `close`.
 */
import { connectQuest } from '../quest/client.js';

/** Larger than the buffer of a pipe, and under the cap of an event line. */
const LARGE_SUMMARY = 'é'.repeat(30_000);

const client = connectQuest();
if (client === undefined) throw new Error('not in a seat');

const stopHearing = client.onEvent(({ event }) => {
  console.log(`once:${event}`);
  stopHearing();
});
client.onEvent(({ event }) => {
  console.log(`got:${event}`);
  if (event !== 'stop') return;
  client.send({ event: 'result', type: 'fixture.done', typeVersion: 1, outcome: 'stopped', summary: LARGE_SUMMARY, data: {} });
  if (process.argv[2] === 'exit') process.exit(4);
  client.close();
  client.close();
  client.send({ event: 'state', state: 'busy' });
});
client.onEvent(({ event }) => console.log(`last:${event}`));
client.send({ event: 'ready', protocol: 1 });
