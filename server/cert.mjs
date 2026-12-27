// The headset's browser only allows VR on a secure page, so each computer makes its own certificate the first time.
// The private key never leaves this computer. Written out by hand because Node can sign certificates but not build them.
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const der = (tag, ...parts) => { const b = Buffer.concat(parts.map(p => Buffer.from(p))), n = b.length; return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 255]), b]); };
const seq = (...p) => der(0x30, ...p), oid = hex => der(6, Buffer.from(hex, 'hex')), utc = d => der(0x18, d.toISOString().replace(/[-:T]|\.\d+/g, ''));
const ECDSA = seq(oid('2a8648ce3d040302')), name = cn => seq(der(0x31, seq(oid('550403'), der(0x0c, cn))));
const extension = (id, critical, body) => seq(oid(id), ...(critical ? [der(1, [255])] : []), der(4, body));
const address = ip => net.isIPv4(ip) ? ip.split('.').map(Number) : null;

export function makeCertificate(hosts = [], days = 3650) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const serial = crypto.randomBytes(16); serial[0] = serial[0] & 0x7f | 0x40;
  const names = ['localhost', '127.0.0.1', ...hosts].map(h => address(h) ? der(0x87, address(h)) : der(0x82, h));
  const body = seq(der(0xa0, der(2, [2])), der(2, serial), ECDSA, name('Quest 3D Theater'), seq(utc(new Date(Date.now() - 864e5)), utc(new Date(Date.now() + days * 864e5))), name('Quest 3D Theater'),
    publicKey.export({ type: 'spki', format: 'der' }),
    der(0xa3, seq(extension('551d13', true, seq()), extension('551d0f', true, der(3, [7, 0x80])), extension('551d25', false, seq(oid('2b06010505070301'))), extension('551d11', false, seq(...names)))));
  const cert = seq(body, ECDSA, der(3, [0], crypto.sign('sha256', body, privateKey)));
  return { key: privateKey.export({ type: 'pkcs8', format: 'pem' }), cert: `-----BEGIN CERTIFICATE-----\n${cert.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n` };
}
// Kept for as long as it is valid: a headset that has accepted it once is not asked again.
export function certificate(home, hosts) {
  const dir = path.join(home, 'certificate'), at = f => path.join(dir, f);
  try {
    const pair = { key: fs.readFileSync(at('key.pem'), 'utf8'), cert: fs.readFileSync(at('cert.pem'), 'utf8') }, c = new crypto.X509Certificate(pair.cert);
    if (new Date(c.validTo) > Date.now() + 30 * 864e5 && c.checkPrivateKey(crypto.createPrivateKey(pair.key))) return pair;
  } catch {}
  const pair = makeCertificate(hosts); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(at('key.pem'), pair.key, { mode: 0o600 }); fs.writeFileSync(at('cert.pem'), pair.cert); return pair;
}
