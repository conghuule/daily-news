import test from "node:test";
import assert from "node:assert/strict";
import { findEntryImage, parsePreviewImage, toSmallImageUrl } from "./article-image.mjs";

test("uses the small variant offered by the publisher", () => {
  assert.equal(
    toSmallImageUrl("https://ichef.bbci.co.uk/ace/standard/240/cpsprodpb/a.jpg"),
    "https://ichef.bbci.co.uk/ace/standard/640/cpsprodpb/a.jpg"
  );
  assert.equal(
    toSmallImageUrl("https://static01.nyt.com/images/2026/a/a-mediumSquareAt3X-v2.png"),
    "https://static01.nyt.com/images/2026/a/a-articleLarge.png"
  );
  assert.equal(
    toSmallImageUrl("https://9to5mac.com/a.jpg?quality=82&#038;strip=all&#038;w=1600"),
    "https://9to5mac.com/a.jpg?quality=82&strip=all&w=720"
  );
});

test("keeps signed VnExpress URLs untouched", () => {
  const url = "https://i1-vnexpress.vnecdn.net/a.jpg?w=1200&h=0&q=100&dpr=1&fit=crop&s=abc";
  assert.equal(toSmallImageUrl(url), url);
});

test("rejects unusable image URLs", () => {
  for (const url of [undefined, "", "not a url", "http://a.com/a.jpg", "javascript:alert(1)", "https://npr.brightspotcdn.com/a.jpg"]) {
    assert.equal(toSmallImageUrl(url), null);
  }
});

test("finds images in media tags, enclosures and description HTML", () => {
  assert.equal(findEntryImage({ mediaContent: [{ $: { url: "https://a.com/1.jpg" } }] }), "https://a.com/1.jpg");
  assert.equal(findEntryImage({ enclosure: { url: "https://a.com/2.jpg", type: "image/jpeg" } }), "https://a.com/2.jpg");
  assert.equal(findEntryImage({ rawDescription: '<a><img src="https://a.com/3.jpg"></a>' }), "https://a.com/3.jpg");
});

test("ignores video enclosures and entries without images", () => {
  assert.equal(findEntryImage({ enclosure: { url: "https://a.com/v.mp4", type: "video/mp4" } }), null);
  assert.equal(findEntryImage({}), null);
});

test("reads og:image regardless of attribute order", () => {
  assert.equal(parsePreviewImage('<meta content="https://a.com/a.jpg?x=1&amp;y=2" property="og:image">'), "https://a.com/a.jpg?x=1&y=2");
  assert.equal(parsePreviewImage("<html></html>"), null);
});
