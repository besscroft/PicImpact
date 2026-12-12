import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "../worker.mjs";

async function request(path) {
  const origin = process.env.DOCS_TEST_ORIGIN;
  const url = new URL(path, origin ?? "https://docs.example.test");
  return origin ? fetch(url) : worker.fetch(new Request(url));
}

async function search(query, locale) {
  const params = new URLSearchParams({ query });
  if (locale) params.set("locale", locale);
  const response = await request(`/api/search?${params}`);

  assert.equal(response.status, 200);
  return response.json();
}

test("search defaults to the Chinese documentation", async () => {
  const results = await search("PostgreSQL");

  assert.ok(results.some((result) => result.url.split("#")[0] === "/docs/getting-started"));
  assert.ok(results.every((result) => result.url.startsWith("/docs")));
});

test("search finds results for Chinese terms", async () => {
  const results = await search("对象存储", "zh-CN");

  assert.ok(results.some((result) => result.url.split("#")[0] === "/docs/storage"));
});

test("search indexes the 1Panel reverse proxy guide in both languages", async () => {
  for (const [locale, prefix] of [
    ["zh-CN", ""],
    ["en", "/en"],
  ]) {
    const results = await search("OpenResty", locale);

    assert.ok(results.some((result) => result.url.split("#")[0] === `${prefix}/docs/1panel`));
  }
});

test("English search only returns English documentation URLs", async () => {
  const results = await search("PostgreSQL", "en");

  assert.ok(results.some((result) => result.url.split("#")[0] === "/en/docs/getting-started"));
  assert.ok(results.every((result) => result.url.startsWith("/en/docs")));
});

test("search returns no results for an unmatched query", async () => {
  assert.deepEqual(await search("zzzxxyyqq"), []);
});

test("search finds the account security guide in both languages", async () => {
  for (const [locale, path] of [
    ["zh-CN", "/docs/account"],
    ["en", "/en/docs/account"],
  ]) {
    const results = await search("Passkey", locale);

    assert.ok(results.some((result) => result.url.split("#")[0] === path));
  }
});

test("Markdown exports resolve to the requested language", async () => {
  const exports = [
    ["/llms.mdx/docs/storage.md", "对象存储"],
    ["/llms.mdx/en/docs/storage.md", "Object storage"],
  ];

  for (const [path, title] of exports) {
    const response = await request(path);

    assert.equal(response.status, 200);
    assert.match(response.headers.get("Content-Type"), /^text\/markdown/);
    assert.ok((await response.text()).startsWith(`# ${title} (`));
  }
});
