import assert from "node:assert/strict";
import test from "node:test";

import { chatComponents } from "../src/chat-components.js";

test("chat declares public renderer fields without reading a management bridge", () => {
  let bridgeRead = false;
  const props = [{ name: "id", type: "string", secret: "hidden" }];
  const valid = { name: "StatusPanel", description: "Status", props };
  const instance = {
    microfrontendData() { bridgeRead = true; },
    uiComponents: () => [
      { ...valid, secret: "hidden", action: () => "hidden" },
      { ...valid, name: "bad name" },
      { ...valid, props: [...props, ...props] },
      { ...valid, props: [{ name: "id", type: "anything" }] },
    ],
  };

  const components = chatComponents(instance);
  props[0]!.name = "reassigned";
  assert.deepEqual(components, [{ name: valid.name, description: valid.description, props: [{ name: "id", type: "string" }] }]);
  assert.equal(bridgeRead, false);
  assert.equal(chatComponents({ microfrontendData: () => ({ openui: [valid] }) }), undefined);
  assert.equal(chatComponents({ uiComponents() { throw new Error("unavailable"); } }), undefined);
});
