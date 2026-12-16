// The contents list marks the section being read, checked in a real browser over a built
// post (run `npm run build` first; skipped when dist/ is absent).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, normalize } from "node:path";
import { chromium, type Page } from "playwright";

const post = "dist/posts/halter-agent-loop/index.html";
const skip = !existsSync(post) && "dist/ not built";

// Serves dist/ on a free local port, so the page loads its styles and fonts as on the site.
const types: Record<string, string> = { ".html": "text/html", ".css": "text/css", ".woff2": "font/woff2", ".png": "image/png" };
function serveDist() {
  const server = createServer((req, res) => {
    let path = join("dist", normalize(decodeURIComponent(new URL(req.url!, "http://x").pathname)));
    if (existsSync(path) && statSync(path).isDirectory()) path = join(path, "index.html");
    if (!existsSync(path)) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" }).end(readFileSync(path));
  });
  return new Promise<{ url: string; close: () => void }>((done) =>
    server.listen(0, "127.0.0.1", () =>
      done({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() }),
    ),
  );
}

// The link text of the marked entry and of the top-level entry around it.
const marked = (page: Page) =>
  page.evaluate(() => ({
    entry: document.querySelector('.contents-side a[aria-current="location"]')?.textContent ?? null,
    section: document.querySelector(".contents-side li.current > a")?.textContent ?? null,
    count: document.querySelectorAll('.contents-side a[aria-current="location"]').length,
  }));

// Scroll so the heading sits just under the top of the screen, as after reading down to it.
const scrollTo = (page: Page, id: string) =>
  page.evaluate((id) => {
    const top = document.getElementById(id)!.getBoundingClientRect().top + scrollY;
    window.scrollTo({ top: top - 20, behavior: "instant" });
  }, id);

test("Contents: the section being read is marked as the page scrolls", { skip }, async () => {
  const site = await serveDist();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await page.goto(`${site.url}/posts/halter-agent-loop/`);
    const names = await page.evaluate(() =>
      [...document.querySelectorAll(".contents-side .contents-list > li")].map((li) => ({
        id: decodeURIComponent(li.querySelector("a")!.hash.slice(1)),
        text: li.querySelector("a")!.textContent,
        child: li.querySelector("ol a") && {
          id: decodeURIComponent((li.querySelector("ol a") as HTMLAnchorElement).hash.slice(1)),
          text: li.querySelector("ol a")!.textContent,
        },
      })),
    );

    // At the top, before any heading, the first section is marked.
    assert.deepEqual(await marked(page), { entry: names[0].text, section: names[0].text, count: 1 });

    // A main section in the middle.
    const middle = names[Math.floor(names.length / 2)];
    await scrollTo(page, middle.id);
    await page.waitForFunction((t) => document.querySelector('.contents-side a[aria-current="location"]')?.textContent === t, middle.text);
    assert.deepEqual(await marked(page), { entry: middle.text, section: middle.text, count: 1 });

    // A sub-section is marked, and so is the main section around it.
    const parent = names.find((n) => n.child)!;
    await scrollTo(page, parent.child!.id);
    await page.waitForFunction((t) => document.querySelector('.contents-side a[aria-current="location"]')?.textContent === t, parent.child!.text);
    assert.deepEqual(await marked(page), { entry: parent.child!.text, section: parent.text, count: 1 });

    // At the bottom of the page the last section is marked, even if its heading is low.
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
    const last = names[names.length - 1];
    await page.waitForFunction((t) => document.querySelector('.contents-side a[aria-current="location"]')?.textContent === t, last.text);
    assert.deepEqual(await marked(page), { entry: last.text, section: last.text, count: 1 });

    // Near the end a picked heading can't reach the top of the screen; the picked entry stays marked.
    // A tall screen keeps the second-to-last heading below the line at the bottom of the page.
    const beforeLast = names[names.length - 2];
    await page.setViewportSize({ width: 1400, height: 1600 });
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
    await page.waitForTimeout(300);
    assert.equal((await marked(page)).entry, last.text);
    // Picked from the middle, the page scrolls down to the bottom on its own.
    await scrollTo(page, middle.id);
    await page.click(`.contents-side a[href="#${beforeLast.id}"]`);
    await page.waitForFunction(() => innerHeight + scrollY >= document.documentElement.scrollHeight - 2);
    await page.waitForTimeout(300);
    assert.deepEqual(await marked(page), { entry: beforeLast.text, section: beforeLast.text, count: 1 });

    // The marked entry is inside the visible part of the contents column.
    await page.setViewportSize({ width: 1400, height: 900 });
    const visible = await page.evaluate(() => {
      const box = document.querySelector(".contents-sticky")!.getBoundingClientRect();
      const link = document.querySelector('.contents-side a[aria-current="location"]')!.getBoundingClientRect();
      return link.top >= box.top && link.bottom <= box.bottom;
    });
    assert.ok(visible, "marked entry scrolled into view in the column");
  } finally {
    await browser.close();
    site.close();
  }
});
