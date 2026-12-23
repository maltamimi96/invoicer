import { test } from "node:test";
import assert from "node:assert/strict";
import { photoMetadata, maxAttachmentBytes } from "./photo.ts";
import { boundedLogo, staticLogo, maxLogoSize } from "./logo.ts";
import { accountBusinesses, publicArtwork } from "./access.ts";

test("picker respects the selected copy's bytes even with a stale HEIC name", () => {
  const jpeg = Uint8Array.of(255, 216, 255, 224).buffer;
  assert.deepEqual(photoMetadata(jpeg, "Site.HEIC"), {
    mime: "image/jpeg",
    name: "Site.jpg",
    bytes: 4,
  });
  assert.equal(
    photoMetadata(
      Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10).buffer,
      "IMG.HEIF",
    ).name,
    "IMG.png",
  );
  assert.throws(() =>
    photoMetadata(new TextEncoder().encode("....ftypheic").buffer, "image.jpg"),
  );
  assert.throws(() =>
    photoMetadata(new ArrayBuffer(maxAttachmentBytes + 1), "large.jpg"),
  );
});
test("legacy vector logos allow path artwork but no linked resources or scripts", () => {
  const xml =
    '<svg viewBox="0 0 12 12"><style>.a{fill:#163854}</style><path class="a" d="M1 1h8v8Z"/></svg>';
  assert.equal(staticLogo('<?xml version="1.0"?>' + xml), xml);
  for (const content of [
    '<image href="https://other.invalid/logo"/>',
    "<script/>",
    '<g onload="alert()"/>',
    "<foreignObject/>",
    "<style>@import url(other);</style>",
    '<path fill="url(https://other.invalid)"/>',
    '<use href="#loop"/>',
    "<g>".repeat(50),
    "x".repeat(maxLogoSize),
  ])
    assert.equal(staticLogo("<svg>" + content + "</svg>"), null);
});
test("business logos for owners and staff are confined to the configured public bucket", async () => {
  const base = "https://example.invalid/storage/v1/object/public/logos/";
  const rows = [
    { id: "a", name: "A", logo_url: base + "a/logo.svg" },
    { id: "b", name: "B", logo_url: base + "b/logo.png" },
    {
      id: "c",
      name: "C",
      logo_url: "https://other.invalid/storage/v1/object/public/logos/file.png",
    },
  ];
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "fixture" } } }) },
    storage: {
      from: () => ({
        getPublicUrl: () => ({ data: { publicUrl: base + "asset" } }),
      }),
    },
    from(table) {
      let staff = false;
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        in() {
          staff = true;
          return this;
        },
        throwOnError: async () => ({
          data:
            table === "business_members"
              ? [{ business_id: "b", role: "worker" }]
              : staff
                ? [rows[1]]
                : [rows[0], rows[2]],
        }),
      };
    },
  };
  const list = await accountBusinesses(client, "fixture");
  assert.deepEqual(
    list.map((b) => b.logo_url),
    [rows[0].logo_url, undefined, rows[1].logo_url],
  );
});

test("unknown and oversized vector bodies are refused before decoding", () => {
  for (const length of [
    null,
    "",
    "0",
    "-8",
    "invalid",
    String(maxLogoSize + 1),
  ])
    assert.equal(boundedLogo(length), false);
  assert.equal(boundedLogo(String(maxLogoSize)), true);
});

test("job and staff images require the exact origin and the relevant public bucket", () => {
  const base = "https://assets.invalid/storage/v1/object/public/";
  const client = {
    storage: {
      from: (bucket) => ({
        getPublicUrl: () => ({ data: { publicUrl: base + bucket + "/asset" } }),
      }),
    },
  };
  for (const bucket of ["logos", "work-order-photos"]) {
    const photo = base + bucket + "/fixture/site.jpg";
    assert.equal(publicArtwork(client, photo, bucket), photo);
    for (const invalid of [
      null,
      photo.replace("assets.invalid", "foreign.invalid"),
      photo.replace("public", "authenticated"),
      photo.replace(bucket, "another"),
      "file:///test.jpg",
    ])
      assert.equal(publicArtwork(client, invalid, bucket), undefined);
  }
});
