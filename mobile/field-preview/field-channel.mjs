// Read-only preflight in the staged store directory. Feed EAS channel:list --json to stdin.
import assert from "node:assert/strict";
import fs from "node:fs";
const json = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const { expo } = json("app.json");
const eas = json("eas.json");
const project = "3b4cb8dc-1952-4a78-89e4-e8d987868f86";
const target = "field-testflight";
assert.equal(expo.extra.eas.projectId, project);
assert.equal(expo.ios.bundleIdentifier, "com.kireihq.app");
assert.equal(expo.runtimeVersion, "kirei-field-messaging-r2");
assert.equal(expo.updates.enabled, true);
assert.equal(expo.updates.url, "https://u.expo.dev/" + project);
assert.equal(eas.build.fieldtest.channel, target);
assert.equal(eas.build.fieldtest.environment, "preview");
assert.deepEqual(Object.keys(eas.build), ["fieldtest"]);
const channels = json(0).currentPage;
const ids = {
  "field-testflight": "01a29f0e-289b-78c5-adfe-5e87a63d7303",
  production: "019e5fae-6274-7702-b5dc-02cae77505e9",
};
for (const [name, id] of Object.entries(ids)) {
  const matching = channels.filter((c) => c.name === name);
  assert.equal(matching.length, 1);
  const channel = matching[0];
  assert.deepEqual(
    channel.updateBranches.map((b) => [b.name, b.id]),
    [[name, id]],
  );
  assert.deepEqual(JSON.parse(channel.branchMapping).data, [
    { branchId: id, branchMappingLogic: "true" },
  ]);
}
for (const channel of channels.filter((c) => c.name !== target)) {
  assert(!channel.updateBranches.some((b) => b.id === ids[target]));
}
console.log(
  "Verified separate field-testflight and production branches. No update published.",
);
