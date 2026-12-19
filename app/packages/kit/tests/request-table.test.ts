import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { buildReply, noReply, type ClientOf, type RequestTable } from '../request-table';

const sidebarRequests = {
  saveWidth: { arguments: z.tuple([z.string(), z.number()]), reply: buildReply<boolean>() },
  reportScroll: { arguments: z.tuple([z.number()]), reply: noReply },
} satisfies RequestTable;

test('a client from a request table takes the arguments its schemas read and answers what its replies give', async () => {
  const sent: unknown[][] = [];
  const client: ClientOf<typeof sidebarRequests> = {
    saveWidth: async (sidebar, width) => {
      sent.push([sidebar, width]);
      return width > 0;
    },
    reportScroll: offset => {
      sent.push([offset]);
    },
  };
  assert.equal(await client.saveWidth('navigation', 240), true);
  client.reportScroll(12);
  // @ts-expect-error a width is a number, as its schema reads it
  void client.saveWidth('navigation', '240');
  assert.deepEqual(sent, [['navigation', 240], [12], ['navigation', '240']]);
});
