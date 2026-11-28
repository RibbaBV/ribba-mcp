import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { createRibbaClient } from '../src/ribba-api.mjs';
import { createServer } from '../src/server.mjs';

const fakeKey = 'rb_' + 'a'.repeat(18) + '.' + 'b'.repeat(64);
const identity = scopes => Response.json({ environment: 'live', scopes, internal_metadata: fakeKey });
const lessonId = '00000000-0000-4000-8000-000000000001';
const writeArgs = {
  lesson_id: lessonId,
  idempotency_key: 'les-verplaatsen-1',
  body: { local_date: '2026-12-01', start_time: '09:00', end_time: '10:00' },
};

async function connect(t, fetcher, writes) {
  const server = await createServer(createRibbaClient(fakeKey, fetcher), writes);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'ribba-test', version: '0.1.0' });
  t.after(async () => {
    await client.close();
    await server.close();
  });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return client;
}

test('tools volgen de scopes van de sleutel en staan standaard op lezen', async t => {
  const client = await connect(t, async () => identity(['lessons:read', 'lessons:write']));
  const { tools } = await client.listTools();
  const byName = new Map(tools.map(tool => [tool.name, tool]));
  assert.ok(byName.has('listLessons'));
  assert.equal(byName.get('listLessons').annotations.readOnlyHint, true);
  assert.ok(!byName.has('rescheduleLesson'));
  assert.ok(!byName.has('listInvoices'));

  const result = await client.callTool({ name: 'getIdentity', arguments: {} });
  assert.deepEqual(result.structuredContent.data, { environment: 'live', scopes: ['lessons:read', 'lessons:write'] });
  assert.ok(!JSON.stringify(result).includes(fakeKey));
});

test('alleen toegestane schrijftools gebruiken Bearer en Idempotency-Key', async t => {
  const writes = [];
  const client = await connect(t, async (url, init) => {
    if (url.pathname.endsWith('/me')) return identity(['lessons:write']);
    writes.push({ url: url.href, init });
    return Response.json({ id: lessonId });
  }, 'rescheduleLesson,createInvoiceDraft');
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name).sort(), ['getIdentity', 'rescheduleLesson']);
  assert.equal(tools.find(tool => tool.name === 'rescheduleLesson').annotations.destructiveHint, true);

  const result = await client.callTool({ name: 'rescheduleLesson', arguments: writeArgs });
  assert.equal(result.structuredContent.data.id, lessonId);
  assert.equal(writes.length, 1);
  const [{ url, init }] = writes;
  assert.equal(url, 'https://api.ribba.nl/v1/lessons/' + lessonId);
  assert.equal(init.method, 'PATCH');
  assert.equal(init.redirect, 'error');
  assert.equal(init.headers.Authorization, 'Bearer ' + fakeKey);
  assert.equal(init.headers['Idempotency-Key'], writeArgs.idempotency_key);
  assert.deepEqual(JSON.parse(init.body), writeArgs.body);
});

test('onjuiste IDs, extra tenantvelden en ongeldige schrijfinvoer bereiken de API niet', async t => {
  let requests = 0;
  const client = await connect(t, async () => {
    requests++;
    return identity(['lessons:read', 'lessons:write']);
  }, 'rescheduleLesson');
  for (const [name, args] of [
    ['getLesson', { lesson_id: '../students' }],
    ['listLessons', { school_id: lessonId }],
    ['rescheduleLesson', { ...writeArgs, idempotency_key: 'short' }],
    ['rescheduleLesson', { ...writeArgs, body: { ...writeArgs.body, local_date: '2026-02-31' } }],
  ]) {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, true, name);
  }
  assert.equal(requests, 1);
});

test('fouten tonen veilige details en geven de upstream-foutbody niet door', async t => {
  const client = await connect(t, async url => {
    if (url.pathname.endsWith('/me')) return identity(['invoices:read']);
    return Response.json({ debug: fakeKey }, {
      status: 429,
      headers: { 'X-Request-Id': lessonId, 'Retry-After': '30' },
    });
  });
  const result = await client.callTool({ name: 'listInvoices', arguments: {} });
  assert.equal(result.isError, true);
  const detail = JSON.parse(result.content[0].text);
  assert.equal(detail.status, 429);
  assert.equal(detail.request_id, lessonId);
  assert.equal(detail.retry_after_seconds, 30);
  assert.ok(!JSON.stringify(result).includes(fakeKey));
});

test('CLI maakt een stdio-verbinding en levert een gestructureerd API-resultaat', { timeout: 10_000 }, async t => {
  const mockFetch = `
    globalThis.fetch = async (url, options) => {
      if (options.headers.Authorization !== 'Bearer ' + process.env.RIBBA_API_KEY ||
          options.method !== 'GET' || options.redirect !== 'error') throw new Error();
      if (url.href === 'https://api.ribba.nl/v1/me') {
        return Response.json({ environment: 'live', scopes: ['lessons:read'] });
      }
      if (url.href === 'https://api.ribba.nl/v1/lessons?limit=25') {
        return Response.json({ data: [], next_cursor: null });
      }
      throw new Error();
    };
  `;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'data:text/javascript,' + encodeURIComponent(mockFetch), fileURLToPath(new URL('../src/index.mjs', import.meta.url))],
    env: { RIBBA_API_KEY: fakeKey, RIBBA_MCP_WRITE_TOOLS: '' },
  });
  const client = new Client({ name: 'ribba-cli-test', version: '0.1.0' });
  t.after(() => client.close());
  await client.connect(transport, { timeout: 5_000 });
  const result = await client.callTool({ name: 'listLessons', arguments: {} });
  assert.deepEqual(result.structuredContent, { status: 200, data: { data: [], next_cursor: null } });
});
