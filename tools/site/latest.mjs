#!/usr/bin/env node
// Writes latest.json for the home page: the 5 newest Shorts, the 5 newest full streams,
// and whether Twitch says the channel is live. Runs hourly from .github/workflows/hq-refresh.yml
// with the keys /hq already uses. If a part fails, the last good version of that part stays.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FILE = process.env.LATEST_FILE || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'latest.json');
const MAIN = 'UCMmjDFOAr2v_bBuBjW8SvOA', VODS = '@AlienShenanigansVODs', LOGIN = 'alienshenanigans', COUNT = 5;

async function getJson(url, opts) {
  const r = await fetch(url, opts);
  if (!r.ok) throw new Error(`${r.status} ${url.split('?')[0]}`);
  return r.json();
}

// "i'm sure i'll be okay | fallout: new vegas part 2 (full stream) #vtuber" -> { title, game }
export function split(raw) {
  const clean = raw.replace(/\s*#\S+/g, '').replace(/\s*\(full stream\)/i, '').trim().toLowerCase();
  const at = clean.lastIndexOf(' | ');
  return at < 0 ? { title: clean, game: '' } : { title: clean.slice(0, at).trim(), game: clean.slice(at + 3).trim() };
}

export function length(d) {
  const [, h, m] = d.match(/PT(?:(\d+)H)?(?:(\d+)M)?/) || [];
  return [h && `${h}h`, m && `${m}m`].filter(Boolean).join(' ');
}

async function videos(playlist, withLength) {
  const key = process.env.YT_API_KEY;
  if (!key) throw new Error('no YT_API_KEY');
  const api = (p, q) => getJson(`https://www.googleapis.com/youtube/v3/${p}?${new URLSearchParams({ ...q, key })}`);
  if (playlist.startsWith('@')) {
    const ch = (await api('channels', { part: 'id', forHandle: playlist })).items?.[0];
    if (!ch) throw new Error(`no channel ${playlist}`);
    playlist = 'UU' + ch.id.slice(2);
  }
  const ids = (await api('playlistItems', { part: 'contentDetails', playlistId: playlist, maxResults: 20 })).items.map((i) => i.contentDetails.videoId);
  const found = (await api('videos', { part: 'snippet,contentDetails,status', id: ids.join(',') })).items
    .filter((v) => v.status.privacyStatus === 'public')
    .sort((a, b) => b.snippet.publishedAt.localeCompare(a.snippet.publishedAt)).slice(0, COUNT);
  return found.map((v) => ({ id: v.id, ...split(v.snippet.title), ...(withLength ? { length: length(v.contentDetails.duration) } : {}) }));
}

async function live() {
  const id = process.env.TWITCH_CLIENT_ID, secret = process.env.TWITCH_CLIENT_SECRET;
  if (!id || !secret) throw new Error('no TWITCH keys');
  const tok = await getJson(`https://id.twitch.tv/oauth2/token?${new URLSearchParams({ client_id: id, client_secret: secret, grant_type: 'client_credentials' })}`, { method: 'POST' });
  const s = (await getJson(`https://api.twitch.tv/helix/streams?user_login=${LOGIN}`, { headers: { 'Client-Id': id, Authorization: `Bearer ${tok.access_token}` } })).data[0];
  return s ? { game: (s.game_name || '').toLowerCase(), started: s.started_at } : null;
}

async function main() {
  const out = JSON.parse(await readFile(FILE, 'utf8').catch(() => '{}'));
  const part = async (name, job) => {
    try { out[name] = await job(); return true; } catch (e) { console.log(`${name}: kept the old one (${e.message})`); return false; }
  };
  await part('shorts', () => videos('UUSH' + MAIN.slice(2), false)); // UUSH = Shorts only
  await part('vods', () => videos(VODS, true));
  // "at" is when Twitch was last checked. The page ignores "live" once that is over 100 minutes old.
  if (await part('live', live)) out.at = new Date().toISOString();
  await writeFile(FILE, JSON.stringify(out, null, 1) + '\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
