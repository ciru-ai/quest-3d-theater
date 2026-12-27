// ffmpeg does the converting. On Windows the theater fetches it once by itself; elsewhere it uses the one that is installed.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { HOME } from './settings.mjs';

const run = promisify(execFile), WIN = process.platform === 'win32';
const PACK = { url: 'https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-full_build.zip', size: 264268459, sha256: 'f9a83be8f97b8989a223a15e4af234accd0842bacf7c126af5a3aae759785e48' };
const works = async f => { try { await run(f, ['-version'], { windowsHide: true, timeout: 30000 }); return true; } catch { return false; } };

export async function findTools(progress, log) {
  const bin = path.join(HOME, 'bin'), pair = d => ['ffmpeg', 'ffprobe'].map(n => path.join(d, n + (WIN ? '.exe' : '')));
  for (const [ffmpeg, ffprobe] of [pair(bin), ['ffmpeg', 'ffprobe']]) {
    // Windows users may have a cut-down ffmpeg without disc or HDR support, so there only our own copy counts.
    if (WIN && ffmpeg === 'ffmpeg') continue;
    if (await works(ffmpeg) && await works(ffprobe)) return { ffmpeg, ffprobe };
  }
  if (!WIN) throw Object.assign(new Error('no ffmpeg'), { plain: 'ffmpeg is not installed. Install it, then start the theater again.' });
  fs.mkdirSync(bin, { recursive: true });
  const zip = path.join(bin, 'ffmpeg.zip.part');
  for (let tries = 1; ; tries++) try { await fetchPack(zip, progress); break; } catch (e) {
    log('ffmpeg download', String(e.message || e));
    if (e.wrong) fs.rmSync(zip, { force: true });
    if (tries === 5) throw Object.assign(e, { plain: 'The video converter could not be downloaded. Check the internet connection.' });
    await new Promise(r => setTimeout(r, tries * 2000));
  }
  progress({ got: PACK.size, total: PACK.size, unpacking: true });
  // Windows has shipped its own tar, which reads .zip files, since 2018.
  await run(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', bin, '--strip-components=2', '*/bin/ffmpeg.exe', '*/bin/ffprobe.exe'], { windowsHide: true });
  await run(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', bin, '--strip-components=1', '*/LICENSE'], { windowsHide: true }).catch(() => {});
  fs.rmSync(zip, { force: true });
  const [ffmpeg, ffprobe] = pair(bin);
  if (!await works(ffmpeg) || !await works(ffprobe)) throw Object.assign(new Error('unpacked but does not start'), { plain: 'The video converter was downloaded but does not start on this computer.' });
  return { ffmpeg, ffprobe };
}
// Carries on from where a dropped connection left it, and only accepts exactly the expected file.
async function fetchPack(zip, progress) {
  let got = 0; try { got = fs.statSync(zip).size; } catch {}
  if (got < PACK.size) {
    const res = await fetch(PACK.url, { headers: got ? { Range: `bytes=${got}-` } : {} });
    if (!res.ok) throw new Error(`the download site answered ${res.status}`);
    if (res.status !== 206) got = 0;
    const out = fs.createWriteStream(zip, { flags: got ? 'a' : 'w' }); let told = 0;
    try { for await (const chunk of res.body) { if (!out.write(chunk)) await new Promise((ok, no) => { out.once('drain', ok); out.once('error', no); }); got += chunk.length; if (Date.now() - told > 400) { told = Date.now(); progress({ got, total: PACK.size }); } } }
    finally { await new Promise(ok => out.end(ok)); }
    if (got < PACK.size) throw new Error('the connection dropped');
  }
  progress({ got: PACK.size, total: PACK.size, unpacking: true });
  const hash = crypto.createHash('sha256'); for await (const c of fs.createReadStream(zip, { highWaterMark: 1 << 20 })) hash.update(c);
  if (hash.digest('hex') !== PACK.sha256) throw Object.assign(new Error('the file that arrived is not the expected one'), { wrong: true });
}
