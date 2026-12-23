/* InkRead — 站点排除规则（供 popup / options / 测试使用；内容脚本里有一份同口径的内联副本）
 *
 * 三类「不启用」：
 *   ① 搜索引擎：结果页本身没什么可读文章，而且正文上色会把结果链接里的词包成可点词，
 *      点链接就变成「查词」而不是「打开链接」——直接整站停用。
 *   ② 链接跳转/中转页：搜索结果点进来先经过 google.com/url、bing.com/ck/a、baidu.com/link 等，
 *      这类地址同样停用（落到真实文章页后才会启用）。
 *   ③ 用户手动停用（「此网站不启用」）：存 settings.blockedSites（host 列表，去掉 www.）。
 */

/** 规范化 host：小写、去掉开头的 www. */
export function normalizeHost(host) {
  return String(host == null ? '' : host).trim().toLowerCase().replace(/^www\./, '');
}

/* 搜索引擎域名（含各国 google、bing、yahoo 等） */
const SEARCH_DOMAIN_RE = /(^|\.)(google(\.[a-z]{2,3}){1,3}|bing\.[a-z]{2,3}(\.[a-z]{2})?|baidu\.com|duckduckgo\.com|yahoo(\.[a-z]{2,3}){1,3}|yandex\.[a-z]{2,3}|ya\.ru|sogou\.com|so\.com|haosou\.com|ecosia\.org|startpage\.com|qwant\.com|mojeek\.com|search\.brave\.com|search\.marginalia\.nu|kagi\.com|search\.naver\.com|searx\.[a-z.]+)$/i;

export function isSearchHost(host) {
  const h = String(host || '').trim().toLowerCase();
  return !!h && SEARCH_DOMAIN_RE.test(h);
}

/* 搜索/外链中转地址：[host 正则, path 正则] */
const REDIRECT_RULES = [
  [/(^|\.)google\./i, /^\/url\/?$/i],
  [/(^|\.)bing\./i, /^\/ck\/a\/?$/i],
  [/(^|\.)baidu\.com$/i, /^\/link\/?$/i],
  [/(^|\.)duckduckgo\.com$/i, /^\/l\/?$/i],
  [/(^|\.)sogou\.com$/i, /^\/link\b/i],
  [/(^|\.)so\.com$/i, /^\/link\b/i],
  [/(^|\.)yandex\./i, /^\/clck\b/i],
  [/(^|\.)t\.co$/i, /^\/[A-Za-z0-9]+$/],
  [/(^|\.)(l|lm)\.facebook\.com$/i, /^\/l\.php$/i],
  [/(^|\.)out\.reddit\.com$/i, /^\//i],
  [/(^|\.)link\.zhihu\.com$/i, /^\//i],
  [/(^|\.)link\.juejin\.cn$/i, /^\//i],
  [/(^|\.)href\.li$/i, /^\//i]
];

/** 这个地址是不是搜索/外链的跳转中转页 */
export function isRedirectLinkUrl(href) {
  let u;
  try { u = new URL(String(href || '')); } catch (e) { return false; }
  const h = String(u.hostname || '').toLowerCase();
  for (const [hre, pre] of REDIRECT_RULES) {
    if (hre.test(h) && pre.test(u.pathname || '/')) return true;
  }
  return false;
}

/** 在 blockedSites 里找命中当前 host 的条目（支持父域：存 example.com 也拦 news.example.com） */
export function matchBlockedSite(host, list) {
  const h = normalizeHost(host);
  if (!h || !Array.isArray(list)) return '';
  for (const raw of list) {
    const b = normalizeHost(raw);
    if (b && (h === b || h.endsWith('.' + b))) return raw;
  }
  return '';
}

export function isBlockedSite(host, list) {
  return !!matchBlockedSite(host, list);
}

/** 整页是否应停用：搜索引擎 / 跳转中转页 / 用户手动停用的站点 */
export function isSiteExcluded(href, blockedList) {
  let u;
  try { u = new URL(String(href || '')); } catch (e) { return false; }
  if (!/^https?:$/.test(u.protocol)) return true;
  if (isSearchHost(u.hostname) || isRedirectLinkUrl(u.href)) return true;
  return isBlockedSite(u.hostname, blockedList);
}