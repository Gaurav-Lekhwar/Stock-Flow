import { readFileSync } from 'node:fs';
import swaggerUi from 'swagger-ui-express';
import { parse } from 'yaml';

const file = new URL('./openapi.yaml', import.meta.url);
const yaml = readFileSync(file, 'utf8');
const spec = parse(yaml);

export function setupDocs(app) {
  app.get('/openapi.json', (req, res) => res.json(spec));
  app.get('/openapi.yaml', (req, res) => res.type('application/yaml').send(yaml));

  const options = {
    customSiteTitle: 'StockFlow API',
    swaggerUrl: '/openapi.json',
    swaggerOptions: { validatorUrl: null, persistAuthorization: false }
  };
  app.use('/docs', swaggerUi.serveFiles(null, options), swaggerUi.setup(null, options));
}
