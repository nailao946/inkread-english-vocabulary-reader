#!/usr/bin/env node
/* sync-dict.mjs —— 把网页版的离线词典分片（web/dict/<字母>.json）同步进扩展目录（plugin/data/dict/）
 *
 * 为什么：阅读模式 / 划词点词查释义需要离线词典。墨阶网页版与桌面版把 ECDICT 分片放在
 * web/dict/ 下，由本地服务的 /dict/<letter>.json 提供；扩展自己带一份后，点词查词
 * 不再依赖「墨阶本地服务」，插件彻底独立。
 *
 * 数据量：27 个分片，约 25.7 MB（a–z + other）。source of truth 仍是 web/dict/，
 * 这里只是复制，不单独维护；plugin/data/dict/ 不入库（.gitignore）。
 *   node plugin/tools/sync-dict.mjs
 * build.mjs 打包前会自动调用 syncDict()。
 */
import { readdirSync, statSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = resolve(HERE, '..');
const SRC = resolve(PLUGIN_ROOT, '..', 'web', 'dict');
const OUT = resolve(PLUGIN_ROOT, 'data', 'dict');

/** @returns {{files:number, copied:number, bytes:number, out:string}} */
export function syncDict(opts) {
  const quiet = !!(opts && opts.quiet);
  if (!existsSync(SRC)) throw new Error('找不到网页版的词典目录：' + SRC);
  const files = readdirSync(SRC).filter(f => /^[a-z]+\.json$/.test(f)).sort();
  if (!files.length) throw new Error('web/dict 里没有词典分片（*.json）');
  mkdirSync(OUT, { recursive: true });
  let copied = 0, bytes = 0;
  for (const f of files) {
    const src = join(SRC, f), dst = join(OUT, f);
    const sz = statSync(src).size;
    let same = false;
    try { same = existsSync(dst) && statSync(dst).size === sz; } catch (e) { same = false; }
    if (!same) { copyFileSync(src, dst); copied++; }
    bytes += sz;
  }
  if (!quiet) console.log(`词典分片 → plugin/data/dict/（${files.length} 个，更新 ${copied} 个，${(bytes / 1048576).toFixed(1)} MB）`);
  return { files: files.length, copied, bytes, out: OUT };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) syncDict();