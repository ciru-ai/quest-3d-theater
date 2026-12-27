// The address people type into their headsets.
import dgram from 'node:dgram';
import os from 'node:os';

const VIRTUAL = /vethernet|virtual|vmware|vbox|docker|br-|veth|wsl|tailscale|zerotier|wireguard|^tun|^tap|^wg|loopback|bluetooth/i;
const all = () => Object.entries(os.networkInterfaces()).flatMap(([name, list]) => (list || []).filter(a => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map(a => ({ name, address: a.address, virtual: VIRTUAL.test(name) })));
// Which of this computer's addresses faces the router. Nothing is sent: the socket is only asked which way it would go.
const facing = () => new Promise(ok => { const s = dgram.createSocket('udp4'), done = a => { try { s.close(); } catch {} ok(a); }; s.on('error', () => done('')); try { s.connect(9, '192.0.2.1', () => done(s.address().address)); } catch { done(''); } });
export async function addresses() { const main = await facing(); return all().sort((a, b) => (b.address === main && !b.virtual) - (a.address === main && !a.virtual) || a.virtual - b.virtual).map(a => a.address); }
