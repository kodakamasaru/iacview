// plan を取るときだけ使う、マネージド ID のエンドポイントの代役。
// azurerm は起動時にトークンの中身を読むので、ダミーの JWT を返して Azure AD へ接続せずに済ませる。
//   node model/fixtures/azure/fake-msi.mjs &
//   HTTPS_PROXY=http://127.0.0.1:9 terraform plan -refresh=false -out=plan.out   外への HTTPS は失敗する
import { createServer } from 'node:http';

const ZERO = '00000000-0000-0000-0000-000000000000';
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const expires = Math.floor(Date.now() / 1000) + 3600;
const claims = { aud: 'https://management.azure.com/', iss: 'https://sts.windows.net/', tid: ZERO, oid: ZERO, appid: ZERO, exp: expires };
const token = `${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.`;

createServer((request, response) => {
  process.stderr.write(`${request.method} ${request.url}\n`);
  response.setHeader('Content-Type', 'application/json');
  response.end(JSON.stringify({ access_token: token, expires_in: '3600', expires_on: String(expires), not_before: String(expires - 3600), resource: 'https://management.azure.com/', token_type: 'Bearer' }));
}).listen(8977, '127.0.0.1');
