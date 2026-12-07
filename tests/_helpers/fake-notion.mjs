// Shared in-memory fake of the Notion API used by the mirror tests.
/* ---- fake Notion ---- */
export function fakeNotion({ bookTitle = "Arpith's Learning Galaxy Book" } = {}) {
  const BOOK = 'a'.repeat(32); let n = 0; const id = () => (++n).toString(16).padStart(32, '0');
  const pages = new Map(), blocks = new Map(), dbs = new Map(); const log = [];
  pages.set(BOOK, { id: BOOK, parent: null, properties: { title: { type: 'title', title: [{ plain_text: bookTitle }] } } });
  blocks.set(BOOK, [{ id: 'b1', type: 'paragraph', paragraph: {} }, { id: 'b2', type: 'child_page', child_page: { title: 'My existing page' } }]);
  const bookBefore = JSON.stringify(blocks.get(BOOK));
  const kids = (pid) => blocks.get(pid) || [];
  const fetchImpl = async (url, o) => {
    const path = url.replace('https://api.notion.com/v1', ''); const method = o.method; const body = o.body ? JSON.parse(o.body) : undefined;
    log.push({ method, path, body, auth: o.headers.authorization, ver: o.headers['notion-version'] });
    const ok = (j) => ({ ok: true, status: 200, text: async () => JSON.stringify(j), headers: { get: () => null } });
    const bad = (s, code) => ({ ok: false, status: s, text: async () => JSON.stringify({ code }), headers: { get: () => null } });
    let m;
    if (method === 'POST' && path === '/search') return ok({ results: [...pages.values()].filter((p) => p.properties.title) });
    if (method === 'GET' && (m = path.match(/^\/blocks\/([0-9a-f]+)\/children/))) return ok({ results: kids(m[1]), has_more: false });
    if (method === 'PATCH' && (m = path.match(/^\/blocks\/([0-9a-f]+)\/children$/))) { const arr = blocks.get(m[1]) || []; const add = body.children.map((c) => ({ id: id(), ...c })); const at = body.after ? arr.findIndex((b) => b.id === body.after) + 1 : arr.length; arr.splice(at, 0, ...add); blocks.set(m[1], arr); return ok({}); }
    if (method === 'DELETE' && (m = path.match(/^\/blocks\/(.+)$/))) { for (const [k, arr] of blocks) blocks.set(k, arr.filter((b) => b.id !== m[1])); return ok({}); }
    if (method === 'POST' && path === '/pages') {
      const pid = id();
      if (body.parent.page_id) { pages.set(pid, { id: pid, parent: body.parent, properties: body.properties, icon: body.icon }); blocks.set(pid, (body.children || []).map((c) => ({ id: id(), ...c }))); if (!blocks.has(body.parent.page_id)) blocks.set(body.parent.page_id, []); blocks.get(body.parent.page_id).push({ id: pid, type: 'child_page', child_page: { title: body.properties.title.title[0].text.content } }); return ok({ id: pid }); }
      const props = {}; for (const [k, v] of Object.entries(body.properties)) props[k] = v.title ? { type: 'title', ...v } : v.rich_text ? { type: 'rich_text', rich_text: v.rich_text.map((r) => ({ plain_text: r.text.content })) } : v;
      pages.set(pid, { id: pid, parent: body.parent, properties: props, created_time: new Date(2026, 0, 1, 0, 0, ++n).toISOString() }); blocks.set(pid, (body.children || []).map((c) => ({ id: id(), ...c }))); return ok({ id: pid });
    }
    if (method === 'GET' && (m = path.match(/^\/pages\/([0-9a-f]+)$/))) { const pg = pages.get(m[1]); if (!pg) return bad(404, 'object_not_found'); const t = pg.properties.title; return ok({ id: pg.id, properties: t ? { title: { type: 'title', title: (t.title || []).map((x) => ({ plain_text: x.plain_text || (x.text && x.text.content) || '' })) } } : {} }); }
    if (method === 'PATCH' && (m = path.match(/^\/pages\/([0-9a-f]+)$/))) {
      const pg = pages.get(m[1]); for (const [k, v] of Object.entries(body.properties || {})) pg.properties[k] = v.rich_text ? { type: 'rich_text', rich_text: v.rich_text.map((r) => ({ plain_text: r.text.content })) } : v;
      if (body.icon) pg.icon = body.icon;
      if (body.properties && body.properties.title) { const nt = body.properties.title.title[0].text.content; for (const arr of blocks.values()) for (const b of arr) if (b.id === m[1] && b.type === 'child_page') b.child_page.title = nt; }
      return ok({});
    }
    if (method === 'POST' && path === '/databases') { const did = id(); dbs.set(did, { props: body.properties, parent: body.parent, title: body.title }); const arr = blocks.get(body.parent.page_id) || []; arr.push({ id: did, type: 'child_database', child_database: { title: body.title[0].text.content } }); blocks.set(body.parent.page_id, arr); return ok({ id: did }); }
    if (method === 'GET' && (m = path.match(/^\/databases\/([0-9a-f]+)$/))) return dbs.has(m[1]) ? ok({ id: m[1], properties: dbs.get(m[1]).props, title: (dbs.get(m[1]).title || []).map((x) => ({ plain_text: x.text.content })) }) : bad(404, 'object_not_found');
    if (method === 'PATCH' && (m = path.match(/^\/databases\/([0-9a-f]+)$/))) { const d = dbs.get(m[1]); Object.assign(d.props, body.properties || {}); if (body.title) { d.title = body.title; for (const arr of blocks.values()) for (const b of arr) if (b.id === m[1] && b.type === 'child_database') b.child_database.title = body.title[0].text.content; } return ok({}); }
    if (method === 'POST' && (m = path.match(/^\/databases\/([0-9a-f]+)\/query$/))) return ok({ results: [...pages.values()].filter((p) => p.parent && p.parent.database_id === m[1]), has_more: false });
    return bad(404, 'object_not_found');
  };
  const rows = () => [...pages.values()].filter((p) => p.parent && p.parent.database_id);
  const text = (pg, k) => (pg.properties[k].rich_text || []).map((r) => r.plain_text).join('');
  return { BOOK, fetchImpl, log, pages, blocks, dbs, rows, text, bookUntouched: () => JSON.stringify(blocks.get(BOOK).filter((b) => b.id === 'b1' || b.id === 'b2')) === bookBefore, writes: () => log.filter((l) => l.method !== 'GET' && !(l.method === 'POST' && (l.path === '/search' || /\/query$/.test(l.path)))) };
}
