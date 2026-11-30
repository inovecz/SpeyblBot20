import { test } from "node:test";
import assert from "node:assert/strict";
import { actionCard, DECISION_VERB, signBody } from "./speyblAi";
import { isAllowedCallbackUrl } from "./callbackUrl";

// Reference value from: printf '%s' '1700000000.{"text":"ahoj"}' | openssl dgst -sha256 -hmac secret
test("signBody matches HMAC-SHA256 of '<timestamp>.<body>' (backend must compute the same)", () => {
  assert.equal(
    signBody("1700000000", '{"text":"ahoj"}', "secret"),
    "3e0a6f7ed2c9f5bce8eaba312e760e1b191f0a89d9ab3f2eeebac37e3f91e61b"
  );
});

test("actionCard buttons carry only { actionId, decision } (card stays in Teams history)", () => {
  const card = actionCard({ id: 42, summary: "Zapsat dovolenou", expires_at: "2026-11-28 12:00:00" });
  assert.deepEqual(
    card.actions.map((a) => a.data),
    [{ actionId: 42, decision: "confirm" }, { actionId: 42, decision: "reject" }]
  );
  assert.ok(card.actions.every((a) => a.verb === DECISION_VERB));
});

test("actionCard is localized by Teams locale (Czech for cs/sk, English otherwise)", () => {
  const action = { id: 1, summary: "x", expires_at: "2026-12-01 12:00:00" };
  assert.deepEqual(actionCard(action, "cs-CZ").actions.map((a) => a.title), ["Potvrdit", "Zamítnout"]);
  assert.deepEqual(actionCard(action, "en-US").actions.map((a) => a.title), ["Confirm", "Reject"]);
  assert.deepEqual(actionCard(action).actions.map((a) => a.title), ["Confirm", "Reject"]);
});

test("REQUEST callbacks are limited to HTTPS Speybl hosts and the configured backend (SSRF)", () => {
  const base = "http://api.speybl.lan:8080";
  for (const ok of ["https://api.speybl.com/x", "https://intercars.api.speybl.com/y", "http://api.speybl.lan:8080/z"]) {
    assert.ok(isAllowedCallbackUrl(ok, base), ok);
  }
  for (const bad of [
    "http://api.speybl.com/x",
    "https://evilspeybl.com/x",
    "https://api.speybl.com.evil.io/x",
    "http://169.254.169.254/metadata",
    "http://localhost:3978/api/notification",
    "not a url",
    undefined,
  ]) {
    assert.ok(!isAllowedCallbackUrl(bad, base), String(bad));
  }
});
