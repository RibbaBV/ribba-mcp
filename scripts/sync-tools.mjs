import { readFile, writeFile } from 'node:fs/promises';
import { parse } from 'yaml';

const source = 'https://ribba.nl/ontwikkelaars/openapi.yaml';
const reads = [
  'getIdentity', 'listStudents', 'getStudent', 'listLessons', 'getLesson',
  'listVehicles', 'listLessonTypes', 'getInstructorBusyTimes', 'listInstructors',
  'getInstructor', 'listInstructorInvites', 'listReservations', 'getReservation',
  'listShopItems', 'listShopOrders', 'getShopOrder', 'listOrders', 'getOrder',
  'listInvoices', 'getInvoice', 'listInvoiceItems', 'getInvoicePayment',
  'listSubscriptions', 'getSubscription', 'listDeliveries',
];
const writes = [
  'createStudent', 'updateStudentProfile', 'archiveStudent', 'activateStudent',
  'createLesson', 'rescheduleLesson', 'cancelLesson', 'updateInstructorVehicle',
  'createReservation', 'decideReservation', 'cancelReservation',
  'createShopOrder', 'cancelOrder', 'rejectOrder', 'createOrderInvoice',
  'createInvoiceDraft', 'updateInvoiceDraft', 'deleteInvoiceDraft',
  'scheduleInvoice', 'recordInvoicePayment',
];
const additive = new Set(['createStudent', 'createReservation', 'createInvoiceDraft']);
const allowed = new Map([...reads.map(id => [id, 'read']), ...writes.map(id => [id, 'write'])]);

async function download() {
  const response = await fetch(source, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`Kon de Ribba OpenAPI-specificatie niet laden (HTTP ${response.status}).`);
  return response.text();
}

const specification = parse(process.argv[2] ? await readFile(process.argv[2], 'utf8') : await download());
const operations = [];
for (const [path, item] of Object.entries(specification.paths)) {
  for (const [verb, operation] of Object.entries(item)) {
    const id = operation.operationId;
    if (!allowed.has(id)) continue;
    if (allowed.get(id) === 'read' ? verb !== 'get' : !['post', 'patch', 'delete'].includes(verb)) {
      throw new Error(`Onverwachte HTTP-methode voor ${id}.`);
    }
    if (!/^\/(?:[a-z0-9-]+|\{[a-z_]+\})(?:\/(?:[a-z0-9-]+|\{[a-z_]+\}))*$/.test(path)) {
      throw new Error(`Onverwacht pad voor ${id}.`);
    }

    const scopes = operation.description?.match(/^Vereiste scope: ([\w:]+(?: en [\w:]+)*)\./)?.[1]?.split(' en ') ?? [];
    if (id !== 'getIdentity' && !scopes.length) throw new Error(`Scope ontbreekt voor ${id}.`);
    const input = { type: 'object', additionalProperties: false, properties: {}, required: [] };
    const query = [];
    for (const parameter of [...(item.parameters ?? []), ...(operation.parameters ?? [])]) {
      const { name, schema, description, required } = parameter;
      const idem = parameter.in === 'header' && name === 'Idempotency-Key';
      if (!idem && !['path', 'query'].includes(parameter.in)) throw new Error(`Onverwachte parameter voor ${id}.`);
      const field = idem ? 'idempotency_key' : name;
      if (Object.hasOwn(input.properties, field)) throw new Error(`Dubbele parameter voor ${id}.`);
      input.properties[field] = {
        ...schema,
        description: idem ? 'Unieke sleutel voor deze actie. Gebruik bij een retry binnen 24 uur dezelfde sleutel en invoer.' : description,
        ...(idem ? { pattern: '^[!-~]{8,128}$' } : {}),
        ...(name === 'limit' ? { default: 25 } : {}),
      };
      if (required) input.required.push(field);
      if (parameter.in === 'query') query.push(name);
    }

    const requestBody = operation.requestBody;
    if (requestBody) {
      const body = requestBody.content?.['application/json']?.schema;
      if (body?.type !== 'object' || JSON.stringify(body).includes('"$ref"')) throw new Error(`Onverwacht JSON-schema voor ${id}.`);
      input.properties.body = { ...body, additionalProperties: false };
      if (requestBody.required) input.required.push('body');
    }
    if (verb !== 'get' && !input.required.includes('idempotency_key')) throw new Error(`Idempotency-Key ontbreekt voor ${id}.`);

    operations.push({
      id, method: verb.toUpperCase(), path, query, scopes,
      title: operation.summary, description: operation.description ?? operation['x-overview'] ?? operation.summary,
      destructive: verb !== 'get' && !additive.has(id),
      input,
    });
  }
}
if (operations.length !== allowed.size || new Set(operations.map(operation => operation.id)).size !== allowed.size) {
  throw new Error('De specificatie bevat een ontbrekende of dubbele MCP-operatie.');
}
await writeFile(new URL('../src/tools.json', import.meta.url), JSON.stringify(operations, null, 2) + '\n');
console.log(`${reads.length} leestools en ${writes.length} schrijftools bijgewerkt.`);
