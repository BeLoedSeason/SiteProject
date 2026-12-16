(function () {
  'use strict';
  const API = 'https://api.omegascans.org';
  const SITE = 'https://omegascans.org';
  const PAGE_SIZE = 24;

  function fail(code, message) { throw Park.error(code, message); }
  function safeSlug(value) {
    const slug = String(value || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{0,119}$/.test(slug)) fail('NOT_FOUND', 'Series not found');
    return slug;
  }
  function safeUrl(value, base) {
    if (!value) return '';
    try {
      const url = new URL(String(value), base || SITE);
      if (url.protocol !== 'https:' || url.username || url.password) return '';
      if (!['omegascans.org', 'api.omegascans.org', 'media.omegascans.org'].includes(url.hostname.toLowerCase())) return '';
      return url.href;
    } catch (_) { return ''; }
  }
  function firstString() {
    for (const value of arguments) if (typeof value === 'string' && value.trim()) return value.trim();
    return '';
  }
  function firstNumber() {
    for (const value of arguments) {
      const number = Number(value);
      if (Number.isFinite(number) && number > 0) return number;
    }
    return undefined;
  }
  function listFrom(payload) {
    const candidates = [payload?.data, payload?.data?.items, payload?.data?.results,
      payload?.data?.series, payload?.items, payload?.results, payload?.series];
    for (const value of candidates) if (Array.isArray(value)) return value;
    fail('PARSE', 'OmegaScans returned an unexpected series-list response');
  }
  function seriesItem(raw) {
    const slug = safeSlug(firstString(raw?.slug, raw?.series_slug, raw?.url_slug));
    const title = firstString(raw?.title, raw?.name, raw?.series_name);
    if (!title) return null;
    const cover = safeUrl(firstString(raw?.cover, raw?.cover_image, raw?.thumbnail, raw?.poster, raw?.image));
    const rawTags = Array.isArray(raw?.genres) ? raw.genres : Array.isArray(raw?.tags) ? raw.tags : [];
    const tags = rawTags.map(x => typeof x === 'string' ? x : firstString(x?.name)).filter(Boolean);
    return {
      id: slug, title, subtitle: firstString(raw?.description, raw?.synopsis), cover,
      rating: firstNumber(raw?.rating, raw?.average_rating),
      views: firstNumber(raw?.views, raw?.total_views),
      category: firstString(raw?.type, raw?.content_type, 'Manhwa'),
      tags,
      authors: Array.isArray(raw?.authors) ? raw.authors.map(x => typeof x === 'string' ? x : firstString(x?.name)).filter(Boolean) : [],
      uploaded: firstString(raw?.updated_at, raw?.last_updated, raw?.updatedAt),
    };
  }
  async function seriesList(source, page, keyword, mode) {
    const url = new URL('/query', API);
    url.searchParams.set('type', 'series');
    url.searchParams.set('page', String(page));
    url.searchParams.set('perPage', String(PAGE_SIZE));
    if (keyword) url.searchParams.set('search', keyword);
    if (mode) url.searchParams.set('sort', mode);
    const payload = await source.http.json(url.href);
    const rawItems = listFrom(payload);
    const items = rawItems.map(seriesItem).filter(Boolean);
    const pagination = payload?.pagination || payload?.meta || payload?.data?.pagination || {};
    const totalPages = firstNumber(pagination?.totalPages, pagination?.last_page, payload?.totalPages);
    const hasNext = typeof pagination?.hasNext === 'boolean' ? pagination.hasNext
      : typeof payload?.hasNext === 'boolean' ? payload.hasNext
      : totalPages ? page < totalPages : items.length >= PAGE_SIZE;
    return { items, page, totalPages, hasNext };
  }
  async function seriesDetail(source, id) {
    const slug = safeSlug(id);
    const payload = await source.http.json(API + '/series/' + encodeURIComponent(slug));
    const raw = payload?.data || payload?.series || payload;
    const title = firstString(raw?.title, raw?.name, raw?.series_name);
    if (!title) fail('PARSE', 'OmegaScans returned an unexpected series response');
    const seriesId = firstNumber(raw?.id, raw?.series_id);
    const chapters = [];
    if (seriesId) {
      const url = new URL('/chapter/query', API);
      url.searchParams.set('page', '1');
      url.searchParams.set('perPage', '500');
      url.searchParams.set('series_id', String(seriesId));
      const chapterPayload = await source.http.json(url.href);
      const rows = Array.isArray(chapterPayload?.data) ? chapterPayload.data
        : Array.isArray(chapterPayload?.data?.items) ? chapterPayload.data.items : null;
      if (!rows) fail('PARSE', 'OmegaScans returned an unexpected chapter-list response');
      for (const row of rows) {
        const chapterSlug = firstString(row?.chapter_slug, row?.slug);
        const chapterName = firstString(row?.chapter_title, row?.chapter_name, row?.name);
        if (!chapterSlug || !chapterName) continue;
        chapters.push({ id: chapterSlug, title: chapterName,
          url: SITE + '/series/' + slug + '/' + chapterSlug,
          uploaded: firstString(row?.created_at, row?.updated_at), locked: Number(row?.price) > 0 });
      }
    }
    return {
      id: slug, title, url: SITE + '/series/' + slug,
      cover: safeUrl(firstString(raw?.cover, raw?.cover_image, raw?.thumbnail, raw?.poster, raw?.image)),
      description: firstString(raw?.description, raw?.synopsis),
      authors: Array.isArray(raw?.authors) ? raw.authors.map(x => typeof x === 'string' ? x : firstString(x?.name)).filter(Boolean) : [],
      tags: Array.isArray(raw?.genres) ? raw.genres.map(x => typeof x === 'string' ? x : firstString(x?.name)).filter(Boolean) : [],
      chapters,
    };
  }
  async function chapterPages(source, seriesSlug, chapterSlug) {
    const slug = safeSlug(seriesSlug);
    const chapter = String(chapterSlug || '').trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,159}$/.test(chapter)) fail('NOT_FOUND', 'Chapter not found');
    const payload = await source.http.json(API + '/chapter/' + encodeURIComponent(slug) + '/' + encodeURIComponent(chapter));
    const images = payload?.chapter?.chapter_data?.images || payload?.data?.images || payload?.images;
    if (!Array.isArray(images)) fail('PARSE', 'OmegaScans returned an unexpected chapter response');
    const pages = images.map(value => safeUrl(value, API)).filter(Boolean);
    if (!pages.length) fail('NOT_FOUND', 'No readable pages were returned for this chapter');
    return pages;
  }
  Park.register({
    key: 'omegascans', name: 'OmegaScans', version: '0.1.0', minAppVersion: '0.14.0',
    type: 'comic', category: 'doujin', color: '#8D65C5',
    description: 'Browse and read publicly available OmegaScans comics and manhwa',
    homepage: SITE, domains: ['omegascans.org', 'api.omegascans.org', 'media.omegascans.org'],
    linkPatterns: ['omegascans\\.org/series/([a-z0-9-]+)'],
    idPattern: '^[a-z0-9][a-z0-9-]{0,119}$',
    imageHeaders: { Referer: SITE + '/' }, network: { mode: 'native', vpnHint: true },
    defaultFeed: 'latest',
    feeds: [{ key: 'latest', label: 'Latest updates' }, { key: 'popular', label: 'Popular' }],
    searchHint: 'Search OmegaScans series by title.',
    async feed(key, { page = 1 } = {}) {
      const current = Math.max(1, Math.min(10000, Math.floor(Number(page) || 1)));
      return seriesList(this, current, '', key === 'popular' ? 'views' : 'latest');
    },
    async search({ keyword = '', page = 1 } = {}) {
      const query = String(keyword).trim().slice(0, 120);
      if (!query) return this.feed('latest', { page });
      const current = Math.max(1, Math.min(10000, Math.floor(Number(page) || 1)));
      return seriesList(this, current, query, 'latest');
    },
    async detail(id) { return seriesDetail(this, id); },
    async chapter(id, chapterId) {
      const pages = await chapterPages(this, id, chapterId || id);
      return { pages: pages.map((url, index) => ({ url, token: String(index) })) };
    },
  });
})();
