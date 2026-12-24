/**
 * An in-memory SharePoint behind the Graph v1.0 endpoints the app uses. It is strict where
 * the real service is documented to be: column filters need the fields/ prefix, a batched
 * request with a body needs its own Content-Type, a batch holds at most 20 requests with
 * unique ids, and If-Match is enforced with 412.
 */
export interface Item {
  id: string;
  version: number;
  modified: string;
  by: string;
  fields: Record<string, any>;
}
export interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: any;
  user: string;
}
interface Answer {
  status: number;
  body?: any;
  headers?: Record<string, string>;
}

const LISTS = ['DF_Rows', 'DF_ChangeLog', 'DF_Materials', 'DF_PicOverrides', 'DF_Users', 'DF_Settings'];
const fail = (status: number, message: string): Answer => ({ status, body: { error: { code: String(status), message } } });

export class FakeGraph {
  lists = new Map<string, Item[]>(LISTS.map((n) => [n, []]));
  calls: Call[] = [];
  batches = 0;
  pageSize = 500;
  /** Leave the version tag out of PATCH answers. */
  hideEtag = false;
  /** Return an answer to replace the normal one for a single request. */
  intercept: ((c: Call) => Answer | undefined) | null = null;
  /** Drop the connection: 'before' = nothing processed, 'after' = processed but the answer is lost. */
  drop: ((c: Call) => 'before' | 'after' | undefined) | null = null;
  private nextId = 1;
  private clock = Date.parse('2026-12-24T01:00:00Z');

  items = (list: string) => this.lists.get(list)!;
  row = (rowId: string) => this.items('DF_Rows').find((i) => i.fields.RowId === rowId)!;
  setting = (key: string) => this.items('DF_Settings').find((i) => i.fields.Title === key)?.fields.Value;

  add(list: string, fields: Record<string, any>, by = 'Setup'): Item {
    const item: Item = { id: String(this.nextId++), version: 1, modified: this.tick(), by, fields: { ...fields } };
    this.items(list).push(item);
    return item;
  }
  private tick() {
    this.clock += 1000;
    return new Date(this.clock).toISOString().replace('.000', '');
  }
  private etag = (i: Item) => `"guid-${i.id},${i.version}"`;
  private out = (i: Item) => ({
    id: i.id,
    eTag: this.etag(i),
    lastModifiedDateTime: i.modified,
    lastModifiedBy: { user: { displayName: i.by } },
    fields: { '@odata.etag': this.etag(i), ...structuredClone(i.fields) },
  });

  /** A fetch() for one signed-in user. */
  fetchAs(user: string) {
    return async (input: any, init: any = {}): Promise<Response> => {
      const url = String(input).replace('https://graph.microsoft.com/v1.0', '');
      const call: Call = { method: init.method || 'GET', url, headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : undefined, user };
      const dropped = this.drop?.(call);
      if (dropped === 'before') throw new TypeError('Failed to fetch');
      const a = this.handle(call);
      if (dropped === 'after') throw new TypeError('Failed to fetch');
      return new Response(a.body === undefined ? null : JSON.stringify(a.body), { status: a.status, headers: a.headers });
    };
  }

  private handle(c: Call): Answer {
    if (c.url !== '/$batch') return this.one(c);
    this.batches++;
    const reqs: any[] = c.body.requests;
    if (reqs.length > 20) return fail(400, 'Batch request limit exceeded');
    if (new Set(reqs.map((r) => r.id)).size !== reqs.length) return fail(400, 'Duplicate request ids');
    const responses = reqs.map((r) => {
      const sub: Call = { method: r.method, url: r.url, headers: r.headers || {}, body: r.body, user: c.user };
      const a = r.body && !sub.headers['Content-Type'] ? fail(400, 'Write request must contain the Content-Type header declaration') : this.one(sub);
      return { id: r.id, status: a.status, headers: a.headers || {}, body: a.body };
    });
    return { status: 200, body: { responses: responses.reverse() } }; // answers may come in any order
  }

  private one(c: Call): Answer {
    this.calls.push(structuredClone(c));
    const special = this.intercept?.(c);
    if (special) return special;
    const url = new URL(c.url, 'https://graph.test');
    const path = decodeURIComponent(url.pathname);
    if (path === '/me') return { status: 200, body: { mail: `${c.user}@example.test`, displayName: c.user } };
    if (path === '/sites/thaiunion.sharepoint.com:/sites/Test') return { status: 200, body: { id: 'SITE' } };
    if (path === '/sites/SITE/lists') return { status: 200, body: { value: LISTS.map((n) => ({ id: n, displayName: n })) } };
    const m = /^\/sites\/SITE\/lists\/(\w+)\/items(?:\/(\w+))?(\/fields)?$/.exec(path);
    if (!m) return fail(404, `No such path ${path}`);
    const items = this.items(m[1]);

    // SharePoint renames columns that look like a cell address (M01 becomes _x004d_01).
    const bad = Object.keys(c.body?.fields ?? c.body ?? {}).find((k) => /^[A-Z]{1,3}\d+$/i.test(k));
    if (bad) return fail(400, `Field '${bad}' is not recognized`);

    if (!m[2]) {
      if (c.method === 'POST') return { status: 201, body: this.out(this.add(m[1], c.body.fields, c.user)) };
      const filter = url.searchParams.get('$filter');
      let found = items;
      for (const part of filter ? filter.split(' and ') : []) {
        const f = /^fields\/(\w+) (eq|ge) '((?:[^']|'')*)'$/.exec(part);
        if (!f) return fail(400, `Invalid filter clause: ${part}`);
        const want = f[3].replace(/''/g, "'");
        found = found.filter((i) => {
          const v = f[1] === 'Modified' ? i.modified : String(i.fields[f[1]] ?? '');
          return f[2] === 'eq' ? v === want : v >= want;
        });
      }
      const skip = Number(url.searchParams.get('skip') || 0);
      const next = skip + this.pageSize;
      url.searchParams.set('skip', String(next));
      return {
        status: 200,
        body: {
          value: found.slice(skip, next).map(this.out),
          ...(found.length > next ? { '@odata.nextLink': `https://graph.microsoft.com/v1.0${url.pathname}${url.search}` } : {}),
        },
      };
    }
    const item = items.find((i) => i.id === m[2]);
    if (!item) return fail(404, 'Item not found');
    if (c.method === 'GET') return { status: 200, body: this.out(item) };
    if (c.headers['If-Match'] !== undefined && c.headers['If-Match'] !== this.etag(item)) return fail(412, 'ETag does not match');
    if (c.method === 'DELETE') {
      items.splice(items.indexOf(item), 1);
      return { status: 204 };
    }
    Object.assign(item.fields, c.body);
    item.version++;
    item.modified = this.tick();
    item.by = c.user;
    return { status: 200, body: { ...(this.hideEtag ? {} : { '@odata.etag': this.etag(item) }), ...item.fields } };
  }
}
