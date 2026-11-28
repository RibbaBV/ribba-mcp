import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { createRibbaClient, RibbaApiError } from './ribba-api.mjs';
import { createServer } from './server.mjs';

try {
  const request = createRibbaClient(process.env.RIBBA_API_KEY);
  const server = await createServer(request, process.env.RIBBA_MCP_WRITE_TOOLS);
  serveStdio(() => server);
} catch (error) {
  if (error instanceof RibbaApiError) {
    console.error(`Ribba MCP: ${error.message}`);
  } else if (error instanceof Error && /^(Stel RIBBA_API_KEY|RIBBA_MCP_WRITE_TOOLS|De Ribba API)/.test(error.message)) {
    console.error(`Ribba MCP: ${error.message}`);
  } else {
    console.error('Ribba MCP: de server kon niet starten.');
  }
  process.exitCode = 1;
}
