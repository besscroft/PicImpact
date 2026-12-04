import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequestHandler } from "react-router";
import * as build from "../build/server/index.js";

const handleRequest = createRequestHandler(build);

async function search(query, locale) {
  const url = new URL("https://docs.example.test/api/search");
  url.searchParams.set("query", query);
  if (locale) url.searchParams.set("locale", locale);
  const response = await handleRequest(new Request(url));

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
    const response = await handleRequest(new Request(`https://docs.example.test${path}`));

    assert.equal(response.status, 200);
    assert.match(response.headers.get("Content-Type"), /^text\/markdown/);
    assert.ok((await response.text()).startsWith(`# ${title} (`));
  }
});
