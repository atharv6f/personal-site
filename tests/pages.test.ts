// Structure checks over a built dist/ (run `npm run build` first; skipped when dist/ is absent).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { site, isTodo } from "../src/site.config.ts";
import { projects, tabPath, projectOfTags } from "../src/projects.ts";

const skip = !existsSync("dist/index.html") && "dist/ not built";
const read = (p: string) => readFileSync(`dist/${p}`, "utf8");
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const postDirs = (): string[] =>
  existsSync("dist/posts")
    ? readdirSync("dist/posts").filter((d) => statSync(join("dist/posts", d)).isDirectory())
    : [];
// A post's tags, read from its source front matter.
const postTags = (slug: string): string[] =>
  JSON.parse(/^tags: (\[.*\])$/m.exec(readFileSync(`src/content/posts/${slug}/index.md`, "utf8"))?.[1] ?? "[]");
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
const decode = (s: string) =>
  s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

test("Home: structure, order, social row, no old sections", { skip }, () => {
  const html = read("index.html");
  const i = (s: string) => html.indexOf(s);
  assert.ok(i("<h1") > 0, "h1");
  assert.ok(i("<h1") < i('class="social"'), "h1 before social");
  assert.ok(i('class="social"') < i('class="prose"'), "social before prose");
  assert.doesNotMatch(html, /class="email"|>atharv@getbrink\.io</, "no written-out address");
  const prose = html.match(/<div class="prose">([\s\S]*?)<\/div>/)![1];
  assert.doesNotMatch(prose, /<h2/);
  const n = (prose.match(/<p[ >]/g) ?? []).length;
  assert.ok(n >= 2 && n <= 3, `prose has ${n} paragraphs`);
  const row = html.match(/class="social"[\s\S]*?<\/ul>/)![0];
  assert.deepEqual(row.match(/aria-label="[^"]+"/g), ['aria-label="X"', 'aria-label="LinkedIn"', 'aria-label="GitHub"', 'aria-label="Email"']);
  assert.match(row, /href="mailto:atharv@getbrink\.io" aria-label="Email"/);
  assert.doesNotMatch(html, /class="skip"/);
  assert.ok(html.indexOf("<main") > 0);
  assert.match(html, /"@type":"Person"/);
  assert.match(html, /"image":"https:\/\/atharv\.getbrink\.io\//);
  assert.doesNotMatch(html, /Updated|class="featured"|Working on the same problem|Where I am right now/);
  const img = html.match(/<img\b[^>]*>/)![0];
  // Astro serialises an empty alt as a bare `alt` attribute.
  assert.match(img, /\balt(?:=""|(?=[\s>]))/);
});

test("Booking button renders only when site.booking is set", { skip }, () => {
  if (isTodo(site.booking)) {
    for (const f of walk("dist").filter((f) => f.endsWith(".html"))) {
      assert.doesNotMatch(readFileSync(f, "utf8"), /class="button"/, f);
    }
  } else {
    assert.ok(site.booking.startsWith("https://"));
    const re = new RegExp(`href="${escapeRe(site.booking)}"[^>]*>say hi<`, "g");
    assert.equal((read("index.html").match(re) ?? []).length, 1);
  }
});

test("Writing on Home: posts listed only when there are any, with a link to the full page", { skip }, () => {
  const html = read("index.html");
  if (postDirs().length === 0) {
    assert.doesNotMatch(html, /<h2>Writing/);
    assert.match(html, /<p class="meta soon">posts soon\.\. probably<\/p>/);
  } else {
    assert.doesNotMatch(html, /posts soon/);
    assert.match(html, /<h2>Writing<\/h2>/);
    assert.match(html, /class="post-list"/);
    assert.match(html, /href="\/posts\//);
    assert.match(html, /<a href="\/writing\/">All writing<\/a>/);
  }
});

test("Header: every page has the site name, the Building menu and Writing", { skip }, () => {
  for (const f of walk("dist").filter((f) => f.endsWith(".html"))) {
    const header = readFileSync(f, "utf8").match(/<header>[\s\S]*?<\/header>/)?.[0] ?? "";
    // Home opens on the name already, so its header does not repeat it.
    if (f === join("dist", "index.html")) assert.doesNotMatch(header, /class="site-name"/, f);
    else assert.match(header, /class="site-name" href="\/"/, f);
    const menu = header.match(/<details class="menu"[\s\S]*?<\/details>/)?.[0] ?? "";
    assert.match(menu, /<summary>Building<\/summary>/, f);
    assert.deepEqual(
      menu.match(/href="[^"]+"/g),
      projects.map((p) => `href="/${p.slug}/"`),
      f,
    );
    assert.match(header, /<\/details>\s*<a href="\/writing\/"[^>]*>Writing<\/a>/, f);
  }
});

test("Projects: each has its tabs, and a tab with no content says only wip", { skip }, () => {
  for (const project of projects) {
    for (const tab of project.tabs) {
      const html = read(`${tabPath(project, tab).slice(1)}index.html`);
      const tabs = html.match(/<nav class="tabs"[\s\S]*?<\/nav>/)![0];
      assert.deepEqual(
        [...tabs.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]),
        project.tabs.map((t) => tabPath(project, t)),
      );
      assert.match(tabs, new RegExp(`href="${escapeRe(tabPath(project, tab))}" aria-current="page"`));
      const main = html.match(/<main[\s\S]*?<\/main>/)![0];
      const body = main.slice(main.indexOf("</nav>")).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      const tagged = postDirs().filter((d) => postTags(d).includes(project.name));
      if (!tab.slug) assert.ok(decode(body).startsWith(project.about.join(" ")), `${project.slug} overview text`);
      else if (tab.slug === project.postsTab.slug && tagged.length > 0) {
        for (const d of tagged) assert.match(main, new RegExp(`href="/posts/${escapeRe(d)}/"`));
      } else assert.equal(body, "wip", `${project.slug}/${tab.slug}`);
    }
  }
});

test("Projects: the Overview shows each titled point with its source, the closing line and the code link", { skip }, () => {
  for (const project of projects) {
    const html = read(`${project.slug}/index.html`);
    const main = decode(html.match(/<main[\s\S]*?<\/main>/)![0]);
    for (const point of project.points ?? []) {
      const item = main.match(new RegExp(`<li><strong>${escapeRe(point.title)}</strong>([\\s\\S]*?)</li>`));
      assert.ok(item, `${project.slug}: ${point.title}`);
      const body = item[1].replace(/\s+/g, " ");
      for (const sentence of point.sentences) {
        // Each sentence is followed by its own source links, in order, or by none.
        const links = (sentence.sources ?? []).map((url) => `<a href="${url}">source</a>`).join(", ");
        const want = sentence.sources ? `${sentence.text} (${links})` : sentence.text;
        assert.ok(body.includes(want), `${point.title}: ${sentence.text}`);
      }
      const linkCount = point.sentences.reduce((n, x) => n + (x.sources?.length ?? 0), 0);
      assert.equal((item[1].match(/<a /g) ?? []).length, linkCount, `${point.title} link count`);
    }
    if (project.closing) assert.ok(main.includes(`<p>${project.closing}</p>`), `${project.slug} closing`);
    if (project.code) {
      const link = main.match(/<p class="code-link">[\s\S]*?<\/p>/)![0];
      assert.match(link, new RegExp(`href="${escapeRe(project.code)}"`));
      assert.match(link, /<svg[^>]*aria-hidden="true"[\s\S]*<path d="M12 \.297/, "GitHub mark");
    }
  }
});

test("Projects: the posts tab is one of the project's tabs", () => {
  for (const project of projects) assert.ok(project.tabs.includes(project.postsTab), project.slug);
});

test("Posts: a project's post links back to the tab that lists it", { skip }, () => {
  for (const d of postDirs()) {
    const project = projectOfTags(postTags(d));
    const html = read(`posts/${d}/index.html`);
    if (!project) {
      assert.doesNotMatch(html, /class="meta crumbs"|class="back"/, d);
      continue;
    }
    const back = tabPath(project, project.postsTab);
    const header = html.match(/<header class="post-header">[\s\S]*?<\/header>/)![0];
    const crumbs = header.match(/<p class="meta crumbs">[\s\S]*?<\/p>/)![0];
    assert.deepEqual(
      [...crumbs.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)].map((m) => [m[1], m[2]]),
      [
        [`/${project.slug}/`, project.name],
        [back, project.postsTab.label],
      ],
      d,
    );
    const end = html.slice(html.indexOf('class="post-end"'));
    assert.match(end, new RegExp(`<p class="back"><a href="${escapeRe(back)}">More on ${escapeRe(project.name)}</a>`), d);
    // The header's Building menu shows which project the post belongs to.
    const menu = html.match(/<div class="menu-list">[\s\S]*?<\/div>/)![0];
    assert.match(menu, new RegExp(`href="/${escapeRe(project.slug)}/" aria-current="true"`), d);
  }
});

test("Writing page: lists every post with its tags, and offers those tags to the search box", { skip }, () => {
  const html = read("writing/index.html");
  const offered: string[] = JSON.parse(decode(html.match(/class="search" data-tags="([^"]*)"/)![1]));
  for (const d of postDirs()) {
    const row = html.match(new RegExp(`<li data-tags="([^"]*)">(?:(?!</li>)[\\s\\S])*href="/posts/${escapeRe(d)}/"`));
    assert.ok(row, `${d} is listed`);
    const tags: string[] = JSON.parse(decode(row[1]));
    assert.deepEqual(tags, postTags(d), d);
    for (const t of tags) assert.ok(offered.includes(t), `${t} offered`);
  }
  // The box starts hidden, so with scripts off a reader sees the whole list and no dead control.
  assert.match(html, /class="search"[^>]*\shidden/);
});

test("Posts: header name link, end block, voice fixture", { skip }, () => {
  for (const d of postDirs()) {
    const html = read(`posts/${d}/index.html`);
    assert.match(html, /class="site-name" href="\/"/, d);
    const p = html.indexOf('class="prose"');
    const end = html.indexOf('class="post-end"');
    const home = html.indexOf('href="/"', end);
    const social = html.indexOf('class="social"', end);
    assert.ok(p > 0 && p < end && end < home && home < social, `${d}: order prose < post-end < name link < icons`);
    assert.doesNotMatch(html, /class="email"|>atharv@getbrink\.io</, `${d}: no written-out address`);
    const header = html.match(/<header class="post-header">[\s\S]*?<\/header>/)![0];
    const meta = header.match(/<p class="meta">[\s\S]*?<\/p>/)![0];
    assert.doesNotMatch(meta, />Atharv Yeolekar<\/a>/, d);
    if (d === "_kitchen-sink") {
      const want = 'voice fixture: not sure.. we start tomorrow... lets go -- ok "done" it\'s 3-4 hours atleast';
      assert.ok(decode(html).includes(want), "voice fixture kept verbatim");
      const para = decode(html).match(/<p>voice fixture:[\s\S]*?<\/p>/)![0];
      assert.doesNotMatch(para, /…|—/);
    }
  }
});

test("404: heading and link only", { skip }, () => {
  const html = read("404.html");
  assert.match(html, /<h1>Page not found<\/h1>/);
  assert.match(html, /href="\/">Go home<\/a>/);
  const main = html.match(/<main[\s\S]*?<\/main>/)![0];
  assert.equal(main.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(), "Page not found Go home");
});

test("Footer: one paragraph, no links; feed still discoverable", { skip }, () => {
  const html = read("index.html");
  const footer = html.match(/<footer[\s\S]*?<\/footer>/)![0];
  assert.equal((footer.match(/<p[ >]/g) ?? []).length, 1);
  assert.match(footer, /Text and data CC BY 4\.0 · Code MIT/);
  // The font's makers ask for a clear credit wherever it is used.
  assert.match(footer, /Set in iA Writer Quattro/);
  assert.doesNotMatch(footer, /rss\.xml|mailto:|github\.com|x\.com|linkedin|<a /);
  assert.match(html, /<link[^>]+rel="alternate"[^>]+rss/);
  assert.ok(existsSync("dist/rss.xml"));
});
