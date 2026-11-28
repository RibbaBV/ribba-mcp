# Ribba MCP

Koppel je eigen AI-agent aan de Ribba API voor jouw rijschool. Laat een agent bijvoorbeeld de lesagenda raadplegen, bezette tijden opzoeken of de status van facturen controleren. Met aparte schrijfrechten kun je ook acties inschakelen, zoals een les verplaatsen of een conceptfactuur aanmaken.

## Installeren

Gebruik Node.js 22 of nieuwer op de computer of server waar je MCP-client draait.

```bash
git clone https://github.com/RibbaBV/ribba-mcp.git
cd ribba-mcp
npm ci --omit=dev
```

Maak als schoolhouder een sleutel aan via **Koppelingen → Ontwikkelaars** in Ribba. Kies de rechten die je agent nodig heeft. Met `lessons:read` kan de agent bijvoorbeeld de agenda lezen en met `invoices:read` kan hij factuurstatussen opvragen.

Bewaar de sleutel in de beveiligde omgevingsconfiguratie van je MCP-client. Gebruik je een lokaal bestand, beperk de toegang dan tot je eigen gebruikersaccount.

```dotenv
RIBBA_API_KEY=hier_komt_je_ribba_api_sleutel
```

Voor een client die `mcpServers` ondersteunt ziet de configuratie voor lokaal gebruik er zo uit. Vervang de paden door de absolute paden op je eigen computer. Je vindt het pad naar Node.js met `command -v node` op macOS en Linux of `where.exe node` op Windows.

```json
{
  "mcpServers": {
    "ribba": {
      "command": "/absoluut/pad/naar/node",
      "args": [
        "--env-file=/absoluut/pad/naar/ribba.env",
        "/absoluut/pad/naar/ribba-mcp/src/index.mjs"
      ]
    }
  }
}
```

Herstart je MCP-client. Laat hem ter controle de Ribba-tool `getIdentity` aanroepen om de omgeving en rechten van de sleutel te tonen. De server draait als lokaal proces via standaardinvoer en standaarduitvoer (stdio). Hij gebruikt de productie-API op `https://api.ribba.nl/v1`.

## Schrijfacties inschakelen

Standaard toont de server alleen leestools waarvoor je sleutel rechten heeft. Vul in de omgeving optioneel de namen van de schrijftools in die je wilt gebruiken. Verleen de bijbehorende scopes aan de API-sleutel en herstart de client.

```dotenv
RIBBA_MCP_WRITE_TOOLS=createLesson,rescheduleLesson,createInvoiceDraft
```

De server vraagt de agent toestemming te vragen voordat die iets wijzigt of verstuurt. Gebruik ook de goedkeuringsinstellingen van je MCP-client voor schrijftools. Gebruik voor elke nieuwe schrijfactie een eigen `idempotency_key`. Hergebruik bij een retry binnen 24 uur dezelfde sleutel en invoer.

De server heeft 25 leestools en 20 optionele schrijftools. De [toollijst](src/tools.json) bevat de namen, scopes en invoervelden. De [Ribba API-documentatie](https://ribba.nl/handleiding/rijschool-api) bevat de endpointreferentie, authenticatie en webhookdocumentatie.

## Ontwikkelen

```bash
npm ci
npm test
npm run sync-tools
```

`sync-tools` werkt de schema’s van de toegestane tools bij aan de hand van de publieke OpenAPI-specificatie. Geef desgewenst het pad naar een lokale specificatie mee.
